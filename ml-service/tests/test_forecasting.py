"""Model tests on synthetic series with a known shape (test fixtures only, never shown to users)."""

from datetime import date

import numpy as np
import pytest

from app.forecasting import Series, backtest, forecast_series, insufficient_reason
from app.metrics import mape, summarize, wape


def weekly_series(days: int, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    t = np.arange(days)
    weekly = np.array([0.8, 0.9, 1.0, 1.0, 1.1, 1.4, 1.3])[t % 7]
    trend = 20 + 0.05 * t
    return np.round(trend * weekly + rng.normal(0, 1.5, days)).clip(0)


def test_metrics_handle_zero_days():
    actual = np.array([0, 0, 10, 10.0])
    pred = np.array([1, 0, 8, 12.0])
    m = summarize(actual, pred)
    assert m["mae"] == pytest.approx(1.25)
    assert m["wape"] == pytest.approx(25.0)
    assert mape(actual, pred) is None  # half the days have no sales: MAPE is not meaningful
    assert wape(np.zeros(3), np.ones(3)) is None


def test_insufficient_history_is_reported_not_forecast():
    assert "56 days" in insufficient_reason(np.ones(30))
    sparse = np.zeros(120)
    sparse[::20] = 5
    assert "days with sales" in insufficient_reason(sparse)
    s = Series("SKU1", "product", "Rice", date(2026, 1, 1), np.ones(20))
    out = forecast_series(s)
    assert out["status"] == "insufficient" and "forecasts" not in out


def test_backtest_is_chronological_and_scores_models():
    y = weekly_series(140)
    s = Series("SKU1", "product", "Rice", date(2026, 1, 1), y)
    bt = backtest(s, ("arima",))
    assert bt["folds"] >= 1 and bt["foldDays"] >= 7
    assert "arima" in bt["metrics"] and "seasonal_naive" in bt["metrics"]
    assert bt["metrics"]["arima"]["wape"] < 40


@pytest.mark.slow
def test_full_forecast_with_both_models():
    y = weekly_series(200)
    s = Series("STORE", "store", "Store", date(2026, 1, 5), y)  # a Monday, so index 5-6 = Sat-Sun
    out = forecast_series(s, models=("arima", "prophet"), horizon=30)
    assert out["status"] == "ready"
    assert out["bestModel"] in ("arima", "prophet")
    for m in ("arima", "prophet"):
        f = out["forecasts"][m]
        assert len(f["mean"]) == 30
        assert all(lo <= mu + 1e-6 and mu <= hi + 1e-6 for lo, mu, hi in zip(f["lower"], f["mean"], f["upper"]))
        assert min(f["mean"]) >= 0
    assert out["seasonality"]["weekly"]["strong"] is True
    assert out["seasonality"]["weekly"]["peakDay"] in (5, 6)  # Saturday/Sunday peak in the fixture
    assert out["growthPct"] is not None
