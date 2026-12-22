"""FastAPI entry point. Every route except /health needs the X-ML-Key header.

This service is private: only the RetailMiner Node backend calls it. It never reads the database;
the backend sends one business's prepared data per job and stores the results.
"""

from __future__ import annotations

import hmac
import logging
import platform
from contextlib import asynccontextmanager
from importlib.metadata import PackageNotFoundError, version
from typing import Literal

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from . import __version__
from .config import load_settings
from .customers import HORIZON_DAYS, MIN_CLV_CUSTOMERS, MIN_SEGMENT_CUSTOMERS, analyse_customers
from .forecasting import MAX_HORIZON, MODEL_INFO, MODELS, forecast_series, parse_series
from .jobs import JobStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
settings = load_settings()
store: JobStore | None = None
scheduler = BackgroundScheduler(timezone="UTC")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global store
    if not settings.api_key:
        raise RuntimeError("ML_SERVICE_KEY is not set. Generate a long random value and set it here and in the backend.")
    store = JobStore(settings.data_dir, settings.series_workers, settings.job_retention_days)
    # Housekeeping: remove old job files every 6 hours.
    scheduler.add_job(store.cleanup, "interval", hours=6, id="cleanup", replace_existing=True)
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title="RetailMiner ML service", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None)


@app.middleware("http")
async def limit_body(request: Request, call_next):
    length = request.headers.get("content-length")
    if length and int(length) > settings.max_body_bytes:
        return JSONResponse({"detail": "Request body too large."}, status_code=413)
    return await call_next(request)


def require_key(x_ml_key: str = Header(default="")) -> None:
    if not settings.api_key or not hmac.compare_digest(x_ml_key, settings.api_key):
        raise HTTPException(status_code=401, detail="Invalid or missing ML service key.")


def _pkg(name: str) -> str | None:
    try:
        return version(name)
    except PackageNotFoundError:
        return None


# ---------------------------------------------------------------- schemas


class SeriesIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    level: Literal["product", "category", "store"]
    name: str = Field(default="", max_length=300)
    start: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    values: list[float] = Field(max_length=3660)


class ForecastJobIn(BaseModel):
    orgId: str = Field(min_length=1, max_length=100)
    models: list[Literal["arima", "prophet"]] = Field(default_factory=lambda: list(MODELS))
    horizon: int = Field(default=MAX_HORIZON, ge=7, le=MAX_HORIZON)
    series: list[SeriesIn] = Field(min_length=1, max_length=2000)

    @field_validator("models")
    @classmethod
    def at_least_one(cls, v):
        if not v:
            raise ValueError("Choose at least one model.")
        return list(dict.fromkeys(v))


class CustomerIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    recencyDays: float = Field(ge=0)
    orders: int = Field(ge=1)
    revenue: float
    frequency: int = Field(ge=0)
    recency: float = Field(ge=0)
    T: float = Field(ge=0)
    monetary: float = Field(ge=0)


class CalibrationCustomerIn(BaseModel):
    frequency: int = Field(ge=0)
    recency: float = Field(ge=0)
    T: float = Field(ge=0)
    holdoutPurchases: int = Field(ge=0)


class CalibrationIn(BaseModel):
    holdoutDays: int = Field(ge=14, le=365)
    customers: list[CalibrationCustomerIn] = Field(max_length=200_000)


class CustomerJobIn(BaseModel):
    orgId: str = Field(min_length=1, max_length=100)
    asOf: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    customers: list[CustomerIn] = Field(min_length=1, max_length=200_000)
    calibration: CalibrationIn | None = None


# ---------------------------------------------------------------- routes


@app.get("/health")
def health():
    return {"status": "ok", "version": __version__}


@app.get("/v1/info", dependencies=[Depends(require_key)])
def info():
    return {
        "status": "ok",
        "version": __version__,
        "python": platform.python_version(),
        "jobsRunning": store.running() if store else 0,
        "libraries": {p: _pkg(p) for p in ("statsforecast", "prophet", "pymc-marketing", "pymc", "scikit-learn", "pandas", "numpy", "fastapi")},
        "models": {
            **MODEL_INFO,
            "kmeans": {"label": "K-Means + RFM", "library": "scikit-learn", "description": "Customer segmentation on recency, frequency and spend; number of groups chosen by silhouette score."},
            "bgnbd": {"label": "BG/NBD", "library": "PyMC-Marketing", "description": "Expected purchases and the probability a customer is still active."},
            "gamma_gamma": {"label": "Gamma-Gamma", "library": "PyMC-Marketing", "description": "Expected spend per purchase, for customer lifetime value."},
        },
        "limits": {
            "maxHorizonDays": MAX_HORIZON,
            "maxSeriesPerJob": 2000,
            "minSegmentCustomers": MIN_SEGMENT_CUSTOMERS,
            "minClvCustomers": MIN_CLV_CUSTOMERS,
            "clvHorizonsDays": HORIZON_DAYS,
        },
    }


@app.post("/v1/forecast/jobs", status_code=202, dependencies=[Depends(require_key)])
def create_forecast_job(body: ForecastJobIn):
    models = tuple(body.models)
    horizon = body.horizon
    series = [parse_series(s.model_dump()) for s in body.series]

    def work(s):
        return forecast_series(s, models=models, horizon=horizon)

    return store.submit("forecast", body.orgId, series, work, meta={"models": list(models), "horizon": horizon})


@app.post("/v1/customers/jobs", status_code=202, dependencies=[Depends(require_key)])
def create_customer_job(body: CustomerJobIn):
    for c in body.customers:
        if c.recency > c.T:
            raise HTTPException(status_code=422, detail=f"Customer {c.id}: recency cannot exceed T.")
    payload = body.model_dump()
    return store.submit("customers", body.orgId, [payload], analyse_customers, meta={"customers": len(body.customers)})


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(require_key)])
def get_job(job_id: str):
    job = store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job


@app.get("/v1/jobs/{job_id}/results", dependencies=[Depends(require_key)])
def get_results(job_id: str):
    job = store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    if job["status"] != "done":
        raise HTTPException(status_code=409, detail=f"Job is {job['status']}.")
    return {"job": job, "results": store.results(job_id) or []}
