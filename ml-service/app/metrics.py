"""Forecast error metrics. Every function returns None when the metric is not meaningful."""

from __future__ import annotations

import numpy as np


def mae(actual: np.ndarray, predicted: np.ndarray) -> float | None:
    if actual.size == 0:
        return None
    return float(np.mean(np.abs(actual - predicted)))


def rmse(actual: np.ndarray, predicted: np.ndarray) -> float | None:
    if actual.size == 0:
        return None
    return float(np.sqrt(np.mean((actual - predicted) ** 2)))


def wape(actual: np.ndarray, predicted: np.ndarray) -> float | None:
    """Weighted absolute percentage error: total absolute error / total actual demand, in %.

    Robust for retail data with zero-sale days, so it is the metric used to pick the best model.
    """
    total = float(np.sum(np.abs(actual)))
    if total <= 0:
        return None
    return float(np.sum(np.abs(actual - predicted)) / total * 100)


def mape(actual: np.ndarray, predicted: np.ndarray, min_nonzero_share: float = 0.8) -> float | None:
    """Mean absolute percentage error over days with sales.

    Only reported when at least `min_nonzero_share` of days had sales: with many zero days,
    MAPE is undefined or wildly unstable, and WAPE should be read instead.
    """
    if actual.size == 0:
        return None
    nonzero = actual != 0
    if nonzero.mean() < min_nonzero_share:
        return None
    return float(np.mean(np.abs((actual[nonzero] - predicted[nonzero]) / actual[nonzero])) * 100)


def summarize(actual: np.ndarray, predicted: np.ndarray) -> dict:
    def r(v):
        return None if v is None else round(v, 3)

    return {
        "mae": r(mae(actual, predicted)),
        "rmse": r(rmse(actual, predicted)),
        "wape": r(wape(actual, predicted)),
        "mape": r(mape(actual, predicted)),
    }
