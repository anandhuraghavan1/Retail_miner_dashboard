"""Daily demand forecasting with AutoARIMA (StatsForecast) and Prophet.

For each series (a product, a category or the whole store):
  1. Check there is enough history; otherwise return status "insufficient" with the reason.
  2. Rolling-origin backtests: train on the past up to a cut-off, forecast the next days, compare
     with what actually sold. Folds move forward in time; data is never shuffled.
  3. Report MAE, RMSE, WAPE and (where meaningful) MAPE per model, plus a seasonal-naive baseline.
  4. Refit every model on all history and forecast up to 90 days with an 80% prediction interval.
  5. "auto" picks the model with the lowest backtest WAPE.
Nothing is simulated: every number comes from the series that was sent.
"""

from __future__ import annotations

import logging
import warnings
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from .metrics import summarize

logging.getLogger("cmdstanpy").setLevel(logging.WARNING)
logging.getLogger("prophet").setLevel(logging.WARNING)
warnings.filterwarnings("ignore", category=FutureWarning)

MAX_HORIZON = 90
MIN_DAYS = 56  # 8 weeks
MIN_SALE_DAYS = 14
INTERVAL = 80
HISTORY_TAIL = 180  # days of actuals returned with each result
MODELS = ("arima", "prophet")

MODEL_INFO = {
    "arima": {
        "label": "ARIMA",
        "library": "statsforecast AutoARIMA",
        "description": "Statistical model that picks its ARIMA order automatically, with a weekly season.",
    },
    "prophet": {
        "label": "Prophet",
        "library": "prophet",
        "description": "Trend + weekly and yearly seasonality + Indian public holidays (when a year of history exists).",
    },
    "auto": {
        "label": "Automatic best model",
        "library": "-",
        "description": "Uses whichever model had the lowest WAPE in rolling backtests for that series.",
    },
}


@dataclass
class Series:
    key: str
    level: str  # "product" | "category" | "store"
    name: str
    start: date
    values: np.ndarray  # one value per day from `start`, zero-filled

    @property
    def dates(self) -> pd.DatetimeIndex:
        return pd.date_range(self.start, periods=len(self.values), freq="D")


# ---------------------------------------------------------------- models


def _arima(y: np.ndarray, h: int) -> dict:
    from statsforecast.models import AutoARIMA

    season = 7 if len(y) >= 28 else 1
    model = AutoARIMA(season_length=season)
    model.fit(y.astype(float))
    out = model.predict(h=h, level=[INTERVAL])
    return {
        "mean": np.clip(np.asarray(out["mean"], dtype=float), 0, None),
        "lower": np.clip(np.asarray(out[f"lo-{INTERVAL}"], dtype=float), 0, None),
        "upper": np.clip(np.asarray(out[f"hi-{INTERVAL}"], dtype=float), 0, None),
    }


def _quiet_stan_logs() -> None:
    # Importing prophet re-enables cmdstanpy's DEBUG output; keep it at WARNING.
    for name in ("cmdstanpy", "prophet"):
        lg = logging.getLogger(name)
        lg.setLevel(logging.WARNING)
        for h in lg.handlers:
            h.setLevel(logging.WARNING)


def _prophet_model(n_days: int):
    from prophet import Prophet

    _quiet_stan_logs()

    yearly = n_days >= 365
    model = Prophet(
        interval_width=INTERVAL / 100,
        weekly_seasonality=n_days >= 28,
        yearly_seasonality=yearly,
        daily_seasonality=False,
        uncertainty_samples=200,
    )
    if yearly:
        # Festival and holiday effects need at least one occurrence of each holiday in the history.
        model.add_country_holidays(country_name="IN")
    return model


def _prophet(y: np.ndarray, dates: pd.DatetimeIndex, h: int, components: bool = False) -> dict:
    model = _prophet_model(len(y))
    model.fit(pd.DataFrame({"ds": dates, "y": y.astype(float)}))
    future = model.make_future_dataframe(periods=h, freq="D", include_history=components)
    fc = model.predict(future)
    tail = fc.tail(h)
    out = {
        "mean": np.clip(tail["yhat"].to_numpy(), 0, None),
        "lower": np.clip(tail["yhat_lower"].to_numpy(), 0, None),
        "upper": np.clip(tail["yhat_upper"].to_numpy(), 0, None),
    }
    if components:
        out["components"] = _seasonality(model, fc, len(y))
    return out


def _seasonal_naive(y: np.ndarray, h: int) -> np.ndarray:
    season = y[-7:] if len(y) >= 7 else y
    reps = int(np.ceil(h / len(season)))
    return np.tile(season, reps)[:h]


def _predict(model: str, y: np.ndarray, dates: pd.DatetimeIndex, h: int) -> dict:
    if model == "arima":
        return _arima(y, h)
    if model == "prophet":
        return _prophet(y, dates, h)
    raise ValueError(f"Unknown model {model}")


# ---------------------------------------------------------------- seasonality from Prophet


def _seasonality(model, fc: pd.DataFrame, n_days: int) -> dict:
    hist = fc.iloc[:n_days]
    level = float(np.mean(np.abs(hist["trend"]))) or 1.0
    result: dict = {"weekly": None, "yearly": None, "holidays": []}

    if "weekly" in hist:
        by_dow = hist.assign(dow=hist["ds"].dt.dayofweek).groupby("dow")["weekly"].mean()
        effects = [round(float(by_dow.get(d, 0.0)) / level * 100, 1) for d in range(7)]
        spread = max(effects) - min(effects)
        result["weekly"] = {
            "effectPct": effects,  # Monday..Sunday, % above/below the trend level
            "strong": spread >= 20,
            "peakDay": int(np.argmax(effects)),
        }

    if "yearly" in hist:
        by_month = hist.assign(m=hist["ds"].dt.month).groupby("m")["yearly"].mean()
        effects = [round(float(by_month.get(m, 0.0)) / level * 100, 1) for m in range(1, 13)]
        result["yearly"] = {
            "effectPct": effects,  # Jan..Dec
            "strong": (max(effects) - min(effects)) >= 20,
            "peakMonth": int(np.argmax(effects)) + 1,
        }

    if "holidays" in fc and getattr(model, "train_holiday_names", None) is not None:
        rows = []
        for name in model.train_holiday_names:
            if name in fc:
                vals = fc.loc[fc[name] != 0, name]
                if len(vals):
                    rows.append((name, float(vals.mean()) / level * 100))
        rows.sort(key=lambda r: abs(r[1]), reverse=True)
        result["holidays"] = [{"name": n, "effectPct": round(v, 1)} for n, v in rows[:6] if abs(v) >= 5]
    return result


# ---------------------------------------------------------------- backtesting


def _folds(n: int) -> tuple[int, int]:
    """Days per fold and number of folds for a series of length n."""
    fold_h = int(min(28, max(7, n // 8)))
    folds = int(min(3, max(1, (n - 42) // fold_h)))
    return fold_h, folds


def backtest(series: Series, models: tuple[str, ...]) -> dict:
    y = series.values
    dates = series.dates
    n = len(y)
    fold_h, folds = _folds(n)
    actual_all: list[np.ndarray] = []
    preds: dict[str, list[np.ndarray]] = {m: [] for m in (*models, "seasonal_naive")}
    errors: dict[str, str] = {}

    for k in range(folds, 0, -1):
        cut = n - k * fold_h
        train, test = y[:cut], y[cut : cut + fold_h]
        actual_all.append(test)
        preds["seasonal_naive"].append(_seasonal_naive(train, len(test)))
        for m in models:
            if m in errors:
                continue
            try:
                preds[m].append(_predict(m, train, dates[:cut], len(test))["mean"])
            except Exception as exc:  # a model failing on one series must not stop the others
                errors[m] = str(exc)[:300]

    actual = np.concatenate(actual_all)
    metrics = {}
    for m, p in preds.items():
        if m in errors or len(p) != len(actual_all):
            continue
        metrics[m] = summarize(actual, np.concatenate(p))
    return {"foldDays": fold_h, "folds": folds, "metrics": metrics, "errors": errors}


def _best(metrics: dict, models: tuple[str, ...]) -> str | None:
    scored = [(m, metrics[m]) for m in models if m in metrics]
    if not scored:
        return None
    return min(scored, key=lambda x: (x[1]["wape"] if x[1]["wape"] is not None else float("inf"), x[1]["mae"] or 0))[0]


# ---------------------------------------------------------------- one series


def insufficient_reason(values: np.ndarray) -> str | None:
    n = len(values)
    sale_days = int(np.count_nonzero(values))
    if n < MIN_DAYS:
        return f"Only {n} days of sales history; at least {MIN_DAYS} days (8 weeks) are needed."
    if sale_days < MIN_SALE_DAYS:
        return f"Sales on only {sale_days} days; at least {MIN_SALE_DAYS} days with sales are needed."
    return None


def forecast_series(series: Series, models: tuple[str, ...] = MODELS, horizon: int = MAX_HORIZON) -> dict:
    y = series.values
    base = {
        "key": series.key,
        "level": series.level,
        "name": series.name,
        "historyDays": int(len(y)),
        "saleDays": int(np.count_nonzero(y)),
        "dataThrough": (series.start + timedelta(days=len(y) - 1)).isoformat() if len(y) else None,
        # Recent actuals, returned so the dashboard can draw history next to the forecast.
        "historyTail": {
            "start": (series.start + timedelta(days=max(0, len(y) - HISTORY_TAIL))).isoformat(),
            "values": [round(float(v), 3) for v in y[-HISTORY_TAIL:]],
        },
    }
    reason = insufficient_reason(y)
    if reason:
        return {**base, "status": "insufficient", "reason": reason}

    bt = backtest(series, models)
    best = _best(bt["metrics"], models)
    if best is None:
        return {**base, "status": "failed", "reason": "No model could be fitted.", "errors": bt["errors"]}

    start = series.start + timedelta(days=len(y))
    future_dates = [(start + timedelta(days=i)).isoformat() for i in range(horizon)]
    forecasts: dict[str, dict] = {}
    seasonality = None
    for m in models:
        if m not in bt["metrics"]:
            continue
        try:
            if m == "prophet":
                out = _prophet(y, series.dates, horizon, components=True)
                seasonality = out.pop("components")
            else:
                out = _predict(m, y, series.dates, horizon)
        except Exception as exc:
            bt["errors"][m] = str(exc)[:300]
            continue
        forecasts[m] = {
            "mean": [round(float(v), 3) for v in out["mean"]],
            "lower": [round(float(v), 3) for v in out["lower"]],
            "upper": [round(float(v), 3) for v in out["upper"]],
        }
    if best not in forecasts:
        best = next(iter(forecasts), None)
    if best is None:
        return {**base, "status": "failed", "reason": "No model could be fitted.", "errors": bt["errors"]}

    last30 = float(np.sum(y[-30:]))
    next30 = float(np.sum(forecasts[best]["mean"][:30]))
    growth = round((next30 - last30) / last30 * 100, 1) if last30 > 0 else None

    return {
        **base,
        "status": "ready",
        "bestModel": best,
        "backtest": {"foldDays": bt["foldDays"], "folds": bt["folds"], "metrics": bt["metrics"]},
        "errors": bt["errors"],
        "forecastStart": future_dates[0],
        "forecasts": forecasts,
        "seasonality": seasonality,
        "last30Actual": round(last30, 3),
        "next30Forecast": round(next30, 3),
        "growthPct": growth,
        "interval": INTERVAL,
    }


def parse_series(raw: dict) -> Series:
    values = np.asarray(raw["values"], dtype=float)
    values = np.nan_to_num(values, nan=0.0)
    values[values < 0] = 0  # returns are excluded upstream; negative demand is not meaningful
    return Series(
        key=str(raw["key"]),
        level=str(raw.get("level", "product")),
        name=str(raw.get("name", raw["key"])),
        start=date.fromisoformat(raw["start"]),
        values=values,
    )
