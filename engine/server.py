"""FlareClip Local Fast Engine HTTP + SSE server (http://127.0.0.1:8765)."""

from __future__ import annotations

import asyncio
import json
import os
import threading
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from engine.exporter import (
    detect_gpu_encoder,
    export_clip,
    export_montage,
    has_ffmpeg,
    has_ytdlp,
    ytdlp_bin,
)

@asynccontextmanager
async def _lifespan(_: FastAPI):
    """Quiet the normal WinError 10054 noise when a <video> aborts a Range read."""
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()

    def _handle(loop: asyncio.AbstractEventLoop, context: Dict[str, Any]) -> None:
        exc = context.get("exception")
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError)):
            return
        if previous is not None:
            previous(loop, context)
        else:
            loop.default_exception_handler(context)

    loop.set_exception_handler(_handle)
    yield


app = FastAPI(
    title="FlareClip Local Fast Engine",
    version="1.0.0",
    lifespan=_lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class NormalizedRectModel(BaseModel):
    x: float
    y: float
    w: float
    h: float


class NormalizedPointModel(BaseModel):
    x: float
    y: float


class CriticalOpsRoisModel(BaseModel):
    killFeedRoi: NormalizedRectModel
    medalLabelRoi: NormalizedRectModel
    roundBannerRoi: Optional[NormalizedRectModel] = None
    bannerRoi: Optional[NormalizedRectModel] = None
    topRightHpRoi: NormalizedRectModel
    leftAlivePips: List[NormalizedPointModel] = Field(default_factory=list)
    rightAlivePips: List[NormalizedPointModel] = Field(default_factory=list)


class ScanStartRequest(BaseModel):
    sourceType: Literal["local", "youtube"]
    source: str
    usernameAliases: List[str] = Field(default_factory=list)
    rois: CriticalOpsRoisModel
    rangeStartSec: Optional[float] = None
    rangeEndSec: Optional[float] = None


class ExportClipItem(BaseModel):
    id: Optional[str] = None
    title: Optional[str] = None
    startSec: float
    endSec: float
    aspectPreset: Optional[Literal["16:9", "9:16-center", "9:16-split"]] = None


class ExportRequest(BaseModel):
    sourceType: Literal["local", "youtube"]
    source: str
    mode: Literal["clips", "montage"] = "clips"
    aspectPreset: Literal["16:9", "9:16-center", "9:16-split"] = "16:9"
    clips: List[ExportClipItem]
    outputDir: str = "exports"
    filename: Optional[str] = None


@dataclass
class ScanJob:
    job_id: str
    request: ScanStartRequest
    cancel_event: threading.Event = field(default_factory=threading.Event)
    queue: asyncio.Queue = field(default_factory=asyncio.Queue)
    clips: List[Dict[str, Any]] = field(default_factory=list)
    events: List[Dict[str, Any]] = field(default_factory=list)
    status: str = "running"  # running | done | stopped | error
    error: Optional[str] = None
    loop: Optional[asyncio.AbstractEventLoop] = None

    def emit(self, event_name: str, data: Any) -> None:
        if self.loop is None:
            return
        self.loop.call_soon_threadsafe(self.queue.put_nowait, (event_name, data))


JOBS: Dict[str, ScanJob] = {}


def _run_scan_job(job: ScanJob) -> None:
    try:
        from engine import cops_scanner  # type: ignore

        player_name = job.request.usernameAliases[0] if job.request.usernameAliases else ""

        def on_progress_cb(payload: Dict[str, Any]) -> None:
            ev_type = payload.get("type", "progress")
            if ev_type == "event":
                ev = payload.get("event", payload)
                job.events.append(ev)
                job.emit("event", ev)
            elif ev_type == "clips":
                clips_list = payload.get("clips", [])
                job.clips = clips_list
                job.emit("clips", {"clips": clips_list})
            else:
                job.emit("progress", payload)

        result = cops_scanner.scan_vod(
            source=job.request.source,
            player_name=player_name,
            cancel_event=job.cancel_event,
            progress_cb=on_progress_cb,
        )

        if isinstance(result, dict):
            final_events = result.get("events", [])
            for ev in final_events:
                if ev not in job.events:
                    job.events.append(ev)
                    job.emit("event", ev)
            final_clips = result.get("clips", job.clips)
        elif isinstance(result, list):
            final_clips = result
        else:
            final_clips = job.clips

        job.clips = final_clips
        job.emit("clips", {"clips": job.clips})
        if job.cancel_event.is_set() or (isinstance(result, dict) and result.get("cancelled")):
            job.status = "stopped"
            job.emit("done", {"status": "stopped", "clips": job.clips})
        else:
            job.status = "done"
            job.emit("done", {"status": "done", "clips": job.clips})
    except Exception as exc:
        job.status = "error"
        job.error = str(exc)
        job.emit("error", {"message": str(exc)})


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "ffmpeg": has_ffmpeg(),
        "ytdlp": has_ytdlp(),
        "gpuEncoder": detect_gpu_encoder(),
    }


_YT_STREAM_CACHE: Dict[str, tuple[str, float]] = {}


@app.get("/youtube/stream")
def youtube_stream(url: str, request: Request) -> Response:
    import subprocess
    import time
    import urllib.request

    now = time.time()
    cached = _YT_STREAM_CACHE.get(url)
    if cached and (now - cached[1]) < 300:
        stream_url = cached[0]
    else:
        cmd = [ytdlp_bin(), "-f", "18/bv*[height<=480]/b", "-g", url]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        if proc.returncode != 0 or not proc.stdout.strip():
            raise HTTPException(
                status_code=400,
                detail=f"Failed to resolve YouTube stream: {proc.stderr.strip()}",
            )
        stream_url = proc.stdout.strip().splitlines()[0]
        _YT_STREAM_CACHE[url] = (stream_url, now)

    headers: Dict[str, str] = {"User-Agent": "Mozilla/5.0"}
    range_header = request.headers.get("range")
    if range_header:
        headers["Range"] = range_header

    req = urllib.request.Request(stream_url, headers=headers)
    try:
        upstream = urllib.request.urlopen(req, timeout=20)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Upstream stream error: {exc}")

    status_code = getattr(upstream, "status", 200)
    resp_headers: Dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
    }
    for h in ("Content-Type", "Content-Length", "Content-Range"):
        val = upstream.headers.get(h)
        if val:
            resp_headers[h] = val

    def iter_bytes():
        try:
            while True:
                chunk = upstream.read(256 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            upstream.close()

    return StreamingResponse(
        iter_bytes(),
        status_code=status_code,
        headers=resp_headers,
        media_type=resp_headers.get("Content-Type", "video/mp4"),
    )


UPLOAD_DIR = Path(__file__).resolve().parent / ".uploads"


@app.post("/upload")
async def upload_file(file: UploadFile = File(...)) -> Dict[str, Any]:
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = os.path.basename(file.filename or f"upload_{uuid.uuid4().hex[:8]}.mp4")
    dest = UPLOAD_DIR / safe_name
    try:
        with dest.open("wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
    finally:
        await file.close()
    return {"ok": True, "path": str(dest.resolve())}


_PICK_LOCK = threading.Lock()
_MEDIA_EXTENSIONS = {
    ".mp4",
    ".mov",
    ".mkv",
    ".webm",
    ".avi",
    ".m4v",
    ".ts",
    ".m2ts",
}


def _pick_file_blocking() -> str:
    """Show a native OS file dialog. Must run on its own thread for Tk."""
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    try:
        root.attributes("-topmost", True)
    except Exception:
        pass
    try:
        return filedialog.askopenfilename(
            title="Select a Critical Ops recording",
            filetypes=[
                ("Video files", "*.mp4 *.mov *.mkv *.webm *.avi *.m4v *.ts"),
                ("All files", "*.*"),
            ],
        )
    finally:
        root.destroy()


@app.get("/pick-file")
async def pick_file() -> Dict[str, Any]:
    """Open a native file picker and return the real on-disk path."""
    if not _PICK_LOCK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="A file picker is already open")

    def run_picker() -> str:
        try:
            return _pick_file_blocking()
        finally:
            _PICK_LOCK.release()

    try:
        picked = await asyncio.to_thread(run_picker)
    except Exception as exc:  # pragma: no cover - depends on host GUI stack
        raise HTTPException(status_code=500, detail=f"File picker failed: {exc}") from exc

    if not picked:
        return {"cancelled": True}

    path = Path(picked)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Selected file not found: {picked}")
    return {
        "cancelled": False,
        "path": str(path.resolve()),
        "name": path.name,
        "size": path.stat().st_size,
    }


@app.get("/media")
def media(path: str) -> FileResponse:
    """Range-stream a local video so <video> can seek through 10 GB files."""
    if not path:
        raise HTTPException(status_code=400, detail="Missing path")
    file_path = Path(path).expanduser()
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail=f"Media file not found: {path}")
    if file_path.suffix.lower() not in _MEDIA_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Unsupported media extension")

    return FileResponse(
        file_path,
        headers={
            "Accept-Ranges": "bytes",
            "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
        },
    )


@app.post("/scan/start")
async def scan_start(req: ScanStartRequest) -> Dict[str, str]:
    job_id = uuid.uuid4().hex[:12]
    loop = asyncio.get_running_loop()
    job = ScanJob(job_id=job_id, request=req, loop=loop)
    JOBS[job_id] = job

    worker = threading.Thread(target=_run_scan_job, args=(job,), daemon=True)
    worker.start()

    return {"jobId": job_id}


@app.get("/scan/{job_id}/events")
async def scan_events(job_id: str) -> StreamingResponse:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Scan job '{job_id}' not found")

    async def event_stream():
        while True:
            event_name, data = await job.queue.get()
            payload = json.dumps(data, ensure_ascii=False)
            yield f"event: {event_name}\ndata: {payload}\n\n"
            if event_name in ("done", "error"):
                break

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/scan/{job_id}/stop")
def scan_stop(job_id: str) -> Dict[str, Any]:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Scan job '{job_id}' not found")

    job.cancel_event.set()
    if job.status == "running":
        job.status = "stopped"
    return {
        "ok": True,
        "jobId": job_id,
        "status": job.status,
        "clips": job.clips,
    }


@app.post("/export")
def export_endpoint(req: ExportRequest) -> Dict[str, Any]:
    if not req.clips:
        raise HTTPException(status_code=400, detail="No clips provided")

    encoder = detect_gpu_encoder()
    try:
        if req.mode == "montage":
            out_path = export_montage(
                source_type=req.sourceType,
                source=req.source,
                clips=[c.model_dump() for c in req.clips],
                aspect_preset=req.aspectPreset,
                output_dir=req.outputDir,
                filename=req.filename,
                gpu_encoder=encoder,
            )
            return {"ok": True, "paths": [out_path], "gpuEncoder": encoder}

        paths: List[str] = []
        for idx, clip in enumerate(req.clips):
            preset = clip.aspectPreset or req.aspectPreset
            name = clip.title or clip.id or f"clip_{idx + 1}"
            out_path = export_clip(
                source_type=req.sourceType,
                source=req.source,
                start_sec=clip.startSec,
                end_sec=clip.endSec,
                aspect_preset=preset,
                output_dir=req.outputDir,
                filename=name,
                gpu_encoder=encoder,
            )
            paths.append(out_path)
        return {"ok": True, "paths": paths, "gpuEncoder": encoder}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("engine.server:app", host="127.0.0.1", port=8765, reload=False)
