"""Background jobs. Training runs here so API requests return at once.

Jobs run one at a time (a queue), the series inside a job in parallel. State and results are
written to disk, so a finished job can be fetched after a restart. A job that was running when
the service stopped is marked failed on the next start.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

log = logging.getLogger("ml.jobs")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class JobStore:
    def __init__(self, data_dir: Path, series_workers: int, retention_days: int):
        self.dir = data_dir / "jobs"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.series_workers = series_workers
        self.retention_s = retention_days * 86400
        self._lock = threading.Lock()
        self._jobs: dict[str, dict] = {}
        self._queue = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ml-job")
        self._load()

    # ------------------------------------------------------------ persistence

    def _state_path(self, job_id: str) -> Path:
        return self.dir / f"{job_id}.json"

    def _results_path(self, job_id: str) -> Path:
        return self.dir / f"{job_id}.results.json"

    def _save(self, job: dict) -> None:
        tmp = self._state_path(job["id"]).with_suffix(".tmp")
        tmp.write_text(json.dumps(job))
        tmp.replace(self._state_path(job["id"]))

    def _load(self) -> None:
        for p in self.dir.glob("*.json"):
            if p.name.endswith(".results.json"):
                continue
            try:
                job = json.loads(p.read_text())
            except Exception:
                continue
            if job.get("status") in ("queued", "running"):
                job.update(status="failed", error="The ML service restarted while this job was running.", finishedAt=_now())
                self._save(job)
            self._jobs[job["id"]] = job
        self.cleanup()

    def cleanup(self) -> None:
        cutoff = time.time() - self.retention_s
        for job_id, job in list(self._jobs.items()):
            if job.get("status") in ("done", "failed") and job.get("finishedTs", time.time()) < cutoff:
                for p in (self._state_path(job_id), self._results_path(job_id)):
                    p.unlink(missing_ok=True)
                self._jobs.pop(job_id, None)

    # ------------------------------------------------------------ API

    def submit(self, kind: str, org_id: str, items: list, worker: Callable[[object], dict], meta: dict | None = None) -> dict:
        job = {
            "id": uuid.uuid4().hex,
            "kind": kind,
            "orgId": org_id,
            "status": "queued",
            "progress": {"done": 0, "total": len(items)},
            "summary": None,
            "error": None,
            "meta": meta or {},
            "createdAt": _now(),
            "startedAt": None,
            "finishedAt": None,
        }
        with self._lock:
            self._jobs[job["id"]] = job
            self._save(job)
        self._queue.submit(self._run, job["id"], items, worker)
        return self.public(job)

    def get(self, job_id: str) -> dict | None:
        job = self._jobs.get(job_id)
        return self.public(job) if job else None

    def results(self, job_id: str) -> list | None:
        p = self._results_path(job_id)
        return json.loads(p.read_text()) if p.exists() else None

    @staticmethod
    def public(job: dict) -> dict:
        return {k: v for k, v in job.items() if k != "finishedTs"}

    def running(self) -> int:
        return sum(1 for j in self._jobs.values() if j["status"] in ("queued", "running"))

    # ------------------------------------------------------------ worker

    def _run(self, job_id: str, items: list, worker: Callable[[object], dict]) -> None:
        job = self._jobs[job_id]
        job.update(status="running", startedAt=_now())
        self._save(job)
        results: list = [None] * len(items)
        try:
            with ThreadPoolExecutor(max_workers=self.series_workers, thread_name_prefix="ml-series") as pool:
                futures = {pool.submit(worker, item): i for i, item in enumerate(items)}
                for fut in as_completed(futures):
                    i = futures[fut]
                    try:
                        results[i] = fut.result()
                    except Exception as exc:  # one bad series does not fail the whole job
                        log.warning("series %s failed: %s", i, exc)
                        key = getattr(items[i], "key", None) or (items[i].get("key") if isinstance(items[i], dict) else None)
                        results[i] = {"key": key, "status": "failed", "reason": str(exc)[:300]}
                    with self._lock:
                        job["progress"]["done"] += 1
                        if job["progress"]["done"] % 10 == 0:
                            self._save(job)
            self._results_path(job_id).write_text(json.dumps(results))
            counts: dict[str, int] = {}
            for r in results:
                s = (r or {}).get("status", "failed")
                counts[s] = counts.get(s, 0) + 1
            job.update(status="done", summary=counts)
        except Exception as exc:
            log.error("job %s failed: %s", job_id, traceback.format_exc())
            job.update(status="failed", error=str(exc)[:500])
        finally:
            job.update(finishedAt=_now(), finishedTs=time.time())
            self._save(job)
