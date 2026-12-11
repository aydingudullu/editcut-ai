"""HTTP client for the studio server's /gpu-worker routes (stdlib only)."""

from __future__ import annotations

import json
import os
import shutil
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Optional


@dataclass
class LeasedJob:
    id: str
    type: str
    media_id: str
    options: dict
    attempt: int


class ServerError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"HTTP {status}: {message}")
        self.status = status


class QueueClient:
    def __init__(self, base_url: str, token: str, worker_id: str, timeout: float = 60.0):
        if not base_url.startswith(("http://", "https://")):
            raise ValueError("CLIPCUT_SERVER must start with http:// or https://")
        self.base = base_url.rstrip("/") + "/gpu-worker"
        self.token = token
        self.worker_id = worker_id
        self.timeout = timeout

    # -- plumbing ---------------------------------------------------------

    def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        data: Any = None,
        headers: Optional[dict] = None,
        timeout: Optional[float] = None,
    ):
        h = {
            "Authorization": f"Bearer {self.token}",
            "X-Worker-Id": self.worker_id,
            "User-Agent": "clipcut-gpu-worker",
        }
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            h["Content-Type"] = "application/json"
        if headers:
            h.update(headers)
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            return urllib.request.urlopen(req, timeout=timeout or self.timeout)
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read().decode("utf-8")).get("error", "")
            except Exception:
                msg = e.reason or ""
            raise ServerError(e.code, str(msg)) from None

    def _json(self, method: str, path: str, body: Any = None) -> dict:
        with self._request(method, path, body=body) as r:
            if r.status == 204:
                return {}
            raw = r.read()
            return json.loads(raw.decode("utf-8")) if raw else {}

    # -- protocol ---------------------------------------------------------

    def lease(self, capabilities: list[str], gpu: str | None, version: str) -> Optional[LeasedJob]:
        out = self._json("POST", "/lease", {"capabilities": capabilities, "gpu": gpu, "version": version})
        job = out.get("job")
        if not job:
            return None
        return LeasedJob(
            id=job["id"],
            type=job["type"],
            media_id=job["mediaId"],
            options=job.get("options") or {},
            attempt=int(job.get("attempt") or 1),
        )

    def download_media(self, job: LeasedJob, dest_dir: str) -> str:
        ext = job.media_id.rsplit(".", 1)[-1]
        dest = os.path.join(dest_dir, f"input.{ext}")
        with self._request("GET", f"/jobs/{job.id}/media", timeout=600) as r, open(dest, "wb") as f:
            shutil.copyfileobj(r, f, length=1024 * 1024)
        return dest

    def progress(self, job_id: str, progress: float, stage: str | None = None) -> None:
        self._json("POST", f"/jobs/{job_id}/progress", {"progress": progress, "stage": stage})

    def complete(self, job_id: str, result: dict) -> None:
        self._json("POST", f"/jobs/{job_id}/complete", {"result": result})

    def fail(self, job_id: str, error: str, retryable: bool) -> None:
        self._json("POST", f"/jobs/{job_id}/fail", {"error": error[:500], "retryable": retryable})

    def upload_artifact(self, job_id: str, path: str) -> None:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            with self._request(
                "PUT",
                f"/jobs/{job_id}/artifact",
                data=f,
                headers={"Content-Type": "video/mp4", "Content-Length": str(size)},
                timeout=1800,
            ) as r:
                r.read()
