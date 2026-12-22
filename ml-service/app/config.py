"""Settings read from environment variables (see .env.example)."""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    # Shared secret the Node backend sends in the X-ML-Key header. Required.
    api_key: str
    # Where job state and results are kept so they survive restarts.
    data_dir: Path
    # Jobs run one after another; series inside a job run in parallel on this many threads.
    series_workers: int
    # Finished jobs older than this are deleted from disk.
    job_retention_days: int
    # Largest request body accepted, in bytes.
    max_body_bytes: int


def load_settings() -> Settings:
    return Settings(
        api_key=os.environ.get("ML_SERVICE_KEY", ""),
        data_dir=Path(os.environ.get("ML_DATA_DIR", "./data")).resolve(),
        series_workers=max(1, int(os.environ.get("ML_SERIES_WORKERS", "2"))),
        job_retention_days=max(1, int(os.environ.get("ML_JOB_RETENTION_DAYS", "7"))),
        max_body_bytes=int(os.environ.get("ML_MAX_BODY_BYTES", str(25 * 1024 * 1024))),
    )
