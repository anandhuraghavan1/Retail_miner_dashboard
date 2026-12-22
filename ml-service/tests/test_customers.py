"""Segmentation and CLV on synthetic customers with known behaviour."""

import numpy as np
import pandas as pd
import pytest

from app.customers import analyse_customers, clv, rfm_segment, segment


def synthetic_customers(n_per_group=60, seed=1):
    """Three behaviours: frequent big spenders, occasional small spenders, and lapsed customers."""
    rng = np.random.default_rng(seed)
    rows = []
    T = 365

    def add(prefix, count, rate_per_day, spend, last_seen_max):
        for i in range(count):
            first = int(rng.integers(T - 360, T - 200))
            end = min(T, first + int(rng.integers(30, 200)) if last_seen_max else T)
            days = sorted({d for d in range(first, end) if rng.random() < rate_per_day} | {first})
            amounts = rng.gamma(4, spend / 4, size=len(days))
            repeat = amounts[1:]
            rows.append(
                {
                    "id": f"{prefix}{i}",
                    "recencyDays": T - days[-1],
                    "orders": len(days),
                    "revenue": float(amounts.sum()),
                    "frequency": len(days) - 1,
                    "recency": days[-1] - days[0],
                    "T": T - days[0],
                    "monetary": float(repeat.mean()) if len(repeat) else 0.0,
                }
            )

    add("best", n_per_group, 0.15, 900, last_seen_max=False)
    add("occ", n_per_group, 0.02, 250, last_seen_max=False)
    add("lapsed", n_per_group, 0.05, 300, last_seen_max=True)
    return pd.DataFrame(rows)


def test_rfm_rules():
    assert rfm_segment(5, 5, 5) == "Champions"
    assert rfm_segment(1, 5, 3) == "At Risk"
    assert rfm_segment(5, 1, 1) == "New / Promising"
    assert rfm_segment(1, 1, 1) == "Lost"


def test_segmentation_needs_enough_customers():
    out = segment(synthetic_customers(5))
    assert out["status"] == "insufficient"


def test_segmentation_separates_behaviours():
    df = synthetic_customers()
    out = segment(df)
    assert out["status"] == "ready"
    assert 2 <= out["k"] <= 8
    assert out["silhouette"] > 0.2
    assert set(out["silhouetteByK"]) >= {"2", "3"}
    names = {c["cluster"]: c["name"] for c in out["clusters"]}
    by_id = {c["id"]: c for c in out["customers"]}
    # Most frequent big spenders share one cluster, and it is not the lapsed customers' cluster.
    best = pd.Series([by_id[f"best{i}"]["cluster"] for i in range(60)]).mode()[0]
    lapsed = pd.Series([by_id[f"lapsed{i}"]["cluster"] for i in range(60)]).mode()[0]
    assert best != lapsed
    assert "Best" in names[best] or "Loyal" in names[best]
    assert all(1 <= c[k] <= 5 for c in out["customers"] for k in ("r", "f", "m"))
    # Cluster names are unique.
    assert len(set(names.values())) == len(names)


def test_clv_insufficient_without_repeat_customers():
    df = synthetic_customers(30)
    df["frequency"] = 0
    df["monetary"] = 0.0
    out = clv(df)
    assert out["status"] == "insufficient"
    assert "came back" in out["reason"]


@pytest.mark.slow
def test_clv_ranks_frequent_spenders_highest():
    df = synthetic_customers()
    out = clv(df)
    assert out["status"] == "ready", out
    vals = {c["id"]: c for c in out["customers"]}
    mean = lambda prefix, key: np.mean([vals[f"{prefix}{i}"][key] for i in range(60)])  # noqa: E731
    assert mean("best", "value12m") > 3 * mean("occ", "value12m")
    assert mean("best", "pAlive") > mean("lapsed", "pAlive")
    # Longer horizons can only add value.
    for c in out["customers"]:
        assert c["value3m"] <= c["value6m"] + 1e-6 <= c["value12m"] + 2e-6
        assert 0 <= c["pAlive"] <= 1
    assert out["totals"]["12m"] > out["totals"]["3m"] > 0
    assert {"a", "b", "alpha", "r"} <= set(out["parameters"]["bgnbd"])


@pytest.mark.slow
def test_full_job_merges_rows():
    df = synthetic_customers()
    out = analyse_customers({"asOf": "2026-01-01", "customers": df.to_dict("records")})
    assert out["status"] == "ready"
    assert len(out["customerResults"]) == len(df)
    row = next(r for r in out["customerResults"] if r["id"] == "best0")
    assert {"clusterName", "rfmSegment", "value12m", "pAlive", "orders", "revenue"} <= set(row)
    assert "customers" not in out["segmentation"] and "customers" not in out["clv"]
