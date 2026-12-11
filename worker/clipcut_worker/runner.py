"""Main loop: lease a job, download its media, run it, report back."""

from __future__ import annotations

import argparse
import logging
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error

from . import __version__
from .client import LeasedJob, QueueClient, ServerError
from .errors import JobCancelled, JobError
from .handlers import JobContext, detect_capabilities, run

log = logging.getLogger("clipcut_worker")

HEARTBEAT_SEC = 15.0


def gpu_name() -> str | None:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=10
        )
        name = out.stdout.strip().splitlines()[0] if out.returncode == 0 and out.stdout.strip() else None
        return name
    except (OSError, subprocess.TimeoutExpired, IndexError):
        return None


class Heartbeat:
    """Sends progress every few seconds and notices when the server drops the job."""

    def __init__(self, client: QueueClient, job_id: str):
        self.client = client
        self.job_id = job_id
        self.progress = 0.0
        self.stage: str | None = None
        self.cancelled = threading.Event()
        self._stop = threading.Event()
        self._dirty = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)

    def start(self):
        self._thread.start()
        return self

    def update(self, progress: float, stage: str | None):
        self.progress = max(self.progress, float(progress))
        if stage:
            self.stage = stage
        self._dirty.set()

    def _send(self):
        try:
            self.client.progress(self.job_id, self.progress, self.stage)
        except ServerError as e:
            if e.status in (404, 409):
                self.cancelled.set()
        except (urllib.error.URLError, OSError):
            pass  # transient; the lease is long enough to ride it out

    def _loop(self):
        last = 0.0
        while not self._stop.is_set():
            self._dirty.wait(timeout=1.0)
            now = time.monotonic()
            interval = 3.0 if self._dirty.is_set() else HEARTBEAT_SEC
            if now - last >= interval:
                self._dirty.clear()
                self._send()
                last = now
            else:
                self._stop.wait(min(1.0, interval - (now - last)))

    def stop(self):
        self._stop.set()
        self._thread.join(timeout=5)


def process(client: QueueClient, job: LeasedJob, scratch_root: str) -> None:
    workdir = tempfile.mkdtemp(prefix=f"job-{job.id[:8]}-", dir=scratch_root)
    hb = Heartbeat(client, job.id).start()
    try:
        hb.update(0.0, "Downloading media")
        input_path = client.download_media(job, workdir)
        ctx = JobContext(
            job_id=job.id,
            options=job.options,
            input_path=input_path,
            workdir=workdir,
            report=hb.update,
            cancelled=hb.cancelled.is_set,
        )
        result = run(job.type, ctx)
        if hb.cancelled.is_set():
            raise JobCancelled()
        if ctx.warnings:
            result["warnings"] = ctx.warnings
        if ctx.artifact_path:
            hb.update(0.97, "Uploading result")
            client.upload_artifact(job.id, ctx.artifact_path)
        client.complete(job.id, result)
        log.info("job %s (%s) done", job.id, job.type)
    except JobCancelled:
        log.info("job %s was cancelled", job.id)
    except JobError as e:
        log.warning("job %s failed: %s", job.id, e)
        _safe_fail(client, job.id, str(e), e.retryable)
    except (urllib.error.URLError, ServerError, OSError) as e:
        log.warning("job %s hit a connection or disk error: %s", job.id, e)
        _safe_fail(client, job.id, f"Worker I/O error: {e}", True)
    except Exception as e:  # a model crashed; another try on another worker may work
        log.exception("job %s crashed", job.id)
        msg = str(e)
        oom = "out of memory" in msg.lower()
        _safe_fail(client, job.id, "The GPU ran out of memory." if oom else f"Worker error: {msg}", True)
    finally:
        hb.stop()
        shutil.rmtree(workdir, ignore_errors=True)


def _safe_fail(client: QueueClient, job_id: str, error: str, retryable: bool):
    try:
        client.fail(job_id, error, retryable)
    except Exception:
        log.warning("could not report the failure of job %s", job_id)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="ClipCut GPU worker")
    ap.add_argument("--server", default=os.environ.get("CLIPCUT_SERVER", "http://127.0.0.1:3000"))
    ap.add_argument("--once", action="store_true", help="exit after one job or an empty queue")
    ap.add_argument("--poll", type=float, default=float(os.environ.get("WORKER_POLL_SEC", "3")))
    args = ap.parse_args(argv)
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")

    token = os.environ.get("GPU_WORKER_TOKEN", "").strip()
    if not token:
        log.error("Set GPU_WORKER_TOKEN to the same value as on the studio server.")
        return 2
    worker_id = os.environ.get("WORKER_ID") or f"{socket.gethostname()[:40]}-{os.getpid()}"
    client = QueueClient(args.server, token, worker_id)
    caps = detect_capabilities()
    if not caps:
        log.error("This machine can run no job type (is ffmpeg installed?).")
        return 2
    gpu = gpu_name()
    scratch = os.environ.get("WORKER_SCRATCH") or tempfile.gettempdir()
    log.info("worker %s ready: %s on %s", worker_id, ",".join(caps), gpu or "CPU")

    backoff = args.poll
    while True:
        try:
            job = client.lease(caps, gpu, __version__)
            backoff = args.poll
        except ServerError as e:
            if e.status == 401:
                log.error("The server refused the worker token.")
                return 3
            log.warning("lease failed: %s", e)
            job = None
            backoff = min(60.0, backoff * 2)
        except (urllib.error.URLError, OSError) as e:
            log.warning("server unreachable: %s", e)
            job = None
            backoff = min(60.0, backoff * 2)
        if job:
            log.info("job %s (%s), attempt %d", job.id, job.type, job.attempt)
            process(client, job, scratch)
            if args.once:
                return 0
            continue
        if args.once:
            return 0
        time.sleep(backoff)
