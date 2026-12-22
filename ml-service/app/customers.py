"""Customer segmentation (RFM + K-Means) and customer lifetime value (PyMC-Marketing).

Input: one row per customer, prepared by the backend from that business's own invoices, with
purchases counted per day (several invoices on one day are one purchase occasion):

  id            internal customer id (no names, phones or emails are sent here)
  recencyDays   days from the last purchase to the analysis date
  orders        purchase days
  revenue       total spent
  frequency     repeat purchase days (orders - 1)              -- BG/NBD
  recency       days from first to last purchase                -- BG/NBD
  T             days from first purchase to the analysis date   -- BG/NBD
  monetary      mean spend per repeat purchase day (0 if none)  -- Gamma-Gamma

Segmentation: log-scaled, standardised recency / frequency / monetary features; K-Means for
k = 2..8 and the k with the best silhouette score is kept. Clusters are named from how their
median customer compares with the median of all customers. Classic RFM quintile scores (1-5)
are returned too.

CLV: BG/NBD (purchase frequency and churn) and Gamma-Gamma (spend per purchase), fitted with
PyMC-Marketing (maximum a posteriori). Expected value over the next 3, 6 and 12 months =
expected purchases x expected spend per purchase. When a calibration set is sent, the BG/NBD
model is also re-fitted on data up to a cut-off date and checked against the purchases that
really happened afterwards.
"""

from __future__ import annotations

import logging
import math
import os
import platform
import warnings

# PyTensor (under PyMC) compiles C code with the system g++. The Docker image ships one; on Windows
# development machines a missing or 32-bit MinGW breaks compilation, so default to Python mode there.
if platform.system() == "Windows":
    os.environ.setdefault("PYTENSOR_FLAGS", "cxx=")

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler

log = logging.getLogger("ml.customers")

MIN_SEGMENT_CUSTOMERS = 20
MIN_CLV_CUSTOMERS = 50
MIN_REPEAT_CUSTOMERS = 20
K_RANGE = range(2, 9)
HORIZON_DAYS = {"3m": 91, "6m": 182, "12m": 365}


# ---------------------------------------------------------------- segmentation


def _rfm_scores(df: pd.DataFrame) -> pd.DataFrame:
    """1-5 quintile scores; ranks first so ties do not break qcut."""

    def score(values: pd.Series, higher_is_better: bool) -> pd.Series:
        ranks = values.rank(method="first", ascending=higher_is_better)
        return pd.qcut(ranks, 5, labels=[1, 2, 3, 4, 5]).astype(int)

    return pd.DataFrame(
        {
            "r": score(df["recencyDays"], higher_is_better=False),
            "f": score(df["orders"], True),
            "m": score(df["revenue"], True),
        },
        index=df.index,
    )


def rfm_segment(r: int, f: int, m: int) -> str:
    if r >= 4 and f >= 4 and m >= 4:
        return "Champions"
    if r >= 3 and f >= 4:
        return "Loyal"
    if r >= 4 and f <= 2:
        return "New / Promising"
    if r >= 3 and f >= 2:
        return "Potential Loyalist"
    if r <= 2 and f >= 4:
        return "At Risk"
    if r <= 2 and f >= 2:
        return "Needs Attention"
    if r <= 1:
        return "Lost"
    return "Hibernating"


def _name_cluster(c: dict, overall: dict) -> tuple[str, str]:
    """Plain-language name and advice from the cluster's medians vs all customers."""
    recent = c["recencyDays"] <= overall["recencyDays"]
    frequent = c["orders"] > overall["orders"]
    valuable = c["revenue"] > overall["revenue"]
    if recent and frequent and valuable:
        return "Best customers", "Recent, frequent and high spending. Reward and retain them."
    if recent and (frequent or valuable):
        return "Loyal regulars", "Buy often and recently. Encourage larger baskets."
    if recent:
        return "New or occasional", "Bought recently but rarely so far. Encourage a second and third visit."
    if frequent or valuable:
        return "At risk", "Used to buy often or spend well but have not been back for a while. Win them back."
    return "Lapsed", "Infrequent, low spend and not seen recently."


def segment(df: pd.DataFrame, seed: int = 42) -> dict:
    n = len(df)
    if n < MIN_SEGMENT_CUSTOMERS:
        return {"status": "insufficient", "reason": f"Needs at least {MIN_SEGMENT_CUSTOMERS} customers with purchases (found {n})."}

    feats = np.column_stack([np.log1p(df["recencyDays"]), np.log1p(df["orders"]), np.log1p(df["revenue"].clip(lower=0))])
    X = StandardScaler().fit_transform(feats)
    if np.allclose(X.std(axis=0), 0):
        return {"status": "insufficient", "reason": "All customers behave identically, so there is nothing to segment."}

    sample = min(n, 5000)
    scores = {}
    fits = {}
    for k in K_RANGE:
        if k >= n or n / k < 5:  # at least ~5 customers per cluster on average
            break
        km = KMeans(n_clusters=k, n_init=10, random_state=seed).fit(X)
        if len(set(km.labels_)) < 2:
            continue
        scores[k] = float(silhouette_score(X, km.labels_, sample_size=sample, random_state=seed))
        fits[k] = km
    if not scores:
        return {"status": "insufficient", "reason": "Customers could not be split into distinct groups."}
    best_k = max(scores, key=scores.get)
    labels = fits[best_k].labels_

    overall = {"recencyDays": float(df["recencyDays"].median()), "orders": float(df["orders"].median()), "revenue": float(df["revenue"].median())}
    clusters = []
    for c in range(best_k):
        members = df[labels == c]
        med = {"recencyDays": float(members["recencyDays"].median()), "orders": float(members["orders"].median()), "revenue": float(members["revenue"].median())}
        clusters.append({"cluster": c, "customers": int(len(members)), "medians": med, "means": {
            "recencyDays": round(float(members["recencyDays"].mean()), 1),
            "orders": round(float(members["orders"].mean()), 2),
            "revenue": round(float(members["revenue"].mean()), 2),
        }, "revenueShare": round(float(members["revenue"].sum() / max(df["revenue"].sum(), 1e-9)) * 100, 1)})

    # Name clusters; when two get the same name, rank them by revenue so names stay unique.
    for c in clusters:
        c["name"], c["advice"] = _name_cluster(c["medians"], overall)
    by_name: dict[str, list] = {}
    for c in clusters:
        by_name.setdefault(c["name"], []).append(c)
    for name, group in by_name.items():
        if len(group) > 1:
            group.sort(key=lambda c: -c["medians"]["revenue"])
            for i, c in enumerate(group):
                c["name"] = f"{name} ({'higher' if i == 0 else 'lower' if i == len(group) - 1 else 'mid'} spend)"

    rfm = _rfm_scores(df)
    names = {c["cluster"]: c["name"] for c in clusters}
    customers = [
        {
            "id": cid,
            "cluster": int(labels[i]),
            "clusterName": names[int(labels[i])],
            "r": int(rfm.iloc[i]["r"]),
            "f": int(rfm.iloc[i]["f"]),
            "m": int(rfm.iloc[i]["m"]),
            "rfmSegment": rfm_segment(int(rfm.iloc[i]["r"]), int(rfm.iloc[i]["f"]), int(rfm.iloc[i]["m"])),
        }
        for i, cid in enumerate(df["id"])
    ]
    clusters.sort(key=lambda c: -c["medians"]["revenue"])
    return {
        "status": "ready",
        "k": best_k,
        "silhouette": round(scores[best_k], 3),
        "silhouetteByK": {str(k): round(v, 3) for k, v in scores.items()},
        "features": ["recency (days, log)", "purchase days (log)", "total spent (log)"],
        "overallMedians": overall,
        "clusters": clusters,
        "customers": customers,
    }


# ---------------------------------------------------------------- CLV


def _flat(values) -> np.ndarray:
    """PyMC-Marketing returns (chain, draw, customer) arrays; average over the posterior."""
    arr = np.asarray(values)
    while arr.ndim > 1:
        arr = arr.mean(axis=0)
    return arr


def _fit_bgnbd(data: pd.DataFrame):
    from pymc_marketing.clv import BetaGeoModel

    model = BetaGeoModel()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        model.fit(data[["customer_id", "frequency", "recency", "T"]], method="map", progressbar=False, random_seed=42)
    return model


def clv(df: pd.DataFrame, calibration: pd.DataFrame | None = None, holdout_days: int | None = None) -> dict:
    n = len(df)
    repeat = df[df["frequency"] > 0]
    if n < MIN_CLV_CUSTOMERS:
        return {"status": "insufficient", "reason": f"Needs at least {MIN_CLV_CUSTOMERS} customers with purchases (found {n})."}
    if len(repeat) < MIN_REPEAT_CUSTOMERS:
        return {"status": "insufficient", "reason": f"Needs at least {MIN_REPEAT_CUSTOMERS} customers who came back on another day (found {len(repeat)})."}

    from pymc_marketing.clv import GammaGammaModel

    data = pd.DataFrame(
        {
            "customer_id": np.arange(n),
            "frequency": df["frequency"].astype(float).values,
            "recency": df["recency"].astype(float).values,
            "T": df["T"].astype(float).values,
            "monetary_value": df["monetary"].astype(float).values,
        }
    )
    bg = _fit_bgnbd(data)
    p_alive = _flat(bg.expected_probability_alive(data=data[["customer_id", "frequency", "recency", "T"]]))
    purchases = {h: _flat(bg.expected_purchases(data=data[["customer_id", "frequency", "recency", "T"]], future_t=d)) for h, d in HORIZON_DAYS.items()}

    gg_data = data[data["frequency"] > 0][["customer_id", "frequency", "monetary_value"]].copy()
    gg_data = gg_data[gg_data["monetary_value"] > 0]
    gg = GammaGammaModel()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        gg.fit(gg_data, method="map", progressbar=False, random_seed=42)
    spend = _flat(gg.expected_customer_spend(data=data[["customer_id", "frequency", "monetary_value"]]))

    # Correlation between purchase frequency and spend should be weak for Gamma-Gamma to hold.
    corr = float(np.corrcoef(gg_data["frequency"], gg_data["monetary_value"])[0, 1]) if len(gg_data) > 2 else None

    def params(model) -> dict:
        """Scalar population parameters (r, alpha, a, b for BG/NBD; p, q, v for Gamma-Gamma)."""
        out = {}
        try:
            idata = model.idata
            post = idata["posterior"]
            post = post.to_dataset() if hasattr(post, "to_dataset") else post
            for name in post.data_vars:
                v = np.asarray(post[name]).reshape(-1)
                if v.size == 1:
                    out[name] = round(float(v[0]), 4)
        except Exception as exc:  # informative only
            log.warning("Could not read model parameters: %s", exc)
        return out

    validation = None
    if calibration is not None and holdout_days and len(calibration) >= MIN_CLV_CUSTOMERS and (calibration["frequency"] > 0).sum() >= MIN_REPEAT_CUSTOMERS:
        cal = pd.DataFrame(
            {
                "customer_id": np.arange(len(calibration)),
                "frequency": calibration["frequency"].astype(float).values,
                "recency": calibration["recency"].astype(float).values,
                "T": calibration["T"].astype(float).values,
            }
        )
        try:
            cal_model = _fit_bgnbd(cal)
            predicted = _flat(cal_model.expected_purchases(data=cal, future_t=holdout_days))
            actual = calibration["holdoutPurchases"].astype(float).values
            total_pred, total_act = float(predicted.sum()), float(actual.sum())
            validation = {
                "holdoutDays": holdout_days,
                "customers": int(len(calibration)),
                "predictedPurchases": round(total_pred, 1),
                "actualPurchases": round(total_act, 1),
                "totalErrorPct": round(abs(total_pred - total_act) / total_act * 100, 1) if total_act > 0 else None,
                "customerMae": round(float(np.mean(np.abs(predicted - actual))), 3),
            }
        except Exception as exc:  # validation is informative only
            log.warning("CLV validation failed: %s", exc)
            validation = {"holdoutDays": holdout_days, "error": str(exc)[:200]}

    customers = []
    for i, cid in enumerate(df["id"]):
        row = {"id": cid, "pAlive": round(float(p_alive[i]), 4), "expectedSpend": round(float(spend[i]), 2)}
        for h in HORIZON_DAYS:
            row[f"purchases{h}"] = round(float(purchases[h][i]), 3)
            row[f"value{h}"] = round(float(purchases[h][i] * spend[i]), 2)
        customers.append(row)

    totals = {h: round(float(sum(c[f"value{h}"] for c in customers)), 2) for h in HORIZON_DAYS}
    return {
        "status": "ready",
        "models": {"transactions": "BG/NBD", "spend": "Gamma-Gamma", "fit": "maximum a posteriori"},
        "parameters": {"bgnbd": params(bg), "gammaGamma": params(gg)},
        "repeatCustomers": int(len(repeat)),
        "frequencySpendCorrelation": None if corr is None or math.isnan(corr) else round(corr, 3),
        "totals": totals,
        "avgPAlive": round(float(np.mean(p_alive)), 4),
        "validation": validation,
        "customers": customers,
    }


# ---------------------------------------------------------------- job entry


def analyse_customers(payload: dict) -> dict:
    df = pd.DataFrame(payload["customers"])
    cal = pd.DataFrame(payload["calibration"]["customers"]) if payload.get("calibration") else None
    holdout = payload["calibration"]["holdoutDays"] if payload.get("calibration") else None
    out = {"key": "customers", "status": "ready", "asOf": payload.get("asOf"), "customers": len(df)}
    out["segmentation"] = segment(df)
    try:
        out["clv"] = clv(df, cal, holdout)
    except Exception as exc:
        log.error("CLV fit failed: %s", exc, exc_info=True)
        out["clv"] = {"status": "failed", "reason": f"The CLV models could not be fitted: {str(exc)[:200]}"}
    if out["segmentation"]["status"] != "ready" and out["clv"]["status"] != "ready":
        out["status"] = "insufficient"

    # One row per customer: the inputs echoed back plus whatever each model produced.
    rows = {cid: {"id": cid, "recencyDays": float(r), "orders": int(o), "revenue": round(float(v), 2)} for cid, r, o, v in zip(df["id"], df["recencyDays"], df["orders"], df["revenue"])}
    for section in ("segmentation", "clv"):
        for c in out[section].pop("customers", []) or []:
            rows[c["id"]].update({k: v for k, v in c.items() if k != "id"})
    out["customerResults"] = list(rows.values())
    return out
