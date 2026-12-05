"""FlareClip native FFmpeg / yt-dlp exporter (16:9 fast-copy, 9:16 GPU encode, YouTube sections)."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Iterable, Optional


GPU_ENCODER_PRIORITY = ("h264_nvenc", "h264_amf", "h264_qsv")
_CACHED_GPU_ENCODER: Optional[str] = None


def _resolve_binary(env_name: str, default: str) -> str:
    """Prefer the bundled sidecar path from env, else fall back to PATH."""
    candidate = os.environ.get(env_name)
    if candidate:
        candidate = candidate.strip().strip('"')
        if Path(candidate).is_file() or shutil.which(candidate):
            return candidate
    return shutil.which(default) or default


def ffmpeg_bin() -> str:
    return _resolve_binary("FLARECLIP_FFMPEG_BIN", "ffmpeg")


def ytdlp_bin() -> str:
    return _resolve_binary("FLARECLIP_YTDLP_BIN", "yt-dlp")


def has_ffmpeg() -> bool:
    return bool(shutil.which(ffmpeg_bin()))


def has_ytdlp() -> bool:
    return bool(shutil.which(ytdlp_bin()))


def _encoder_probe(encoder: str) -> bool:
    """Return True only if this encoder can actually open and encode a frame.

    ffmpeg lists h264_nvenc/amf/qsv even when the driver or GPU session is
    unavailable, so `-encoders` alone produces false positives that fail the
    export with "Could not open encoder before EOF".
    """
    cmd = [
        ffmpeg_bin(),
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=320x240:r=30:d=0.1",
        "-frames:v",
        "2",
        *_encoder_args(encoder),
        "-f",
        "null",
        "-",
    ]
    try:
        return subprocess.run(
            cmd,
            capture_output=True,
            timeout=20,
            check=False,
        ).returncode == 0
    except Exception:
        return False


def detect_gpu_encoder(force_refresh: bool = False) -> str:
    """Pick the first hardware H.264 encoder that really works, else libx264."""
    global _CACHED_GPU_ENCODER
    if _CACHED_GPU_ENCODER is not None and not force_refresh:
        return _CACHED_GPU_ENCODER

    if not has_ffmpeg():
        _CACHED_GPU_ENCODER = "libx264"
        return _CACHED_GPU_ENCODER

    try:
        proc = subprocess.run(
            [ffmpeg_bin(), "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        output = proc.stdout + "\n" + proc.stderr
        for enc in GPU_ENCODER_PRIORITY:
            if re.search(rf"\b{re.escape(enc)}\b", output) and _encoder_probe(enc):
                _CACHED_GPU_ENCODER = enc
                return enc
    except Exception:
        pass

    _CACHED_GPU_ENCODER = "libx264"
    return _CACHED_GPU_ENCODER


def _encoder_args(encoder: str) -> list[str]:
    if encoder == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "20", "-b:v", "0", "-pix_fmt", "yuv420p"]
    if encoder == "h264_amf":
        return ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "20", "-qp_p", "20", "-pix_fmt", "yuv420p"]
    if encoder == "h264_qsv":
        return ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"]


def _build_9_16_filter(aspect_preset: str) -> str:
    if aspect_preset == "9:16-split":
        return (
            "[0:v]split=2[vtop][vbot];"
            "[vtop]crop=iw*0.5625:ih*0.5:(iw-iw*0.5625)/2:0,scale=1080:960:flags=lanczos,setsar=1[top];"
            "[vbot]scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,setsar=1[bot];"
            "[top][bot]vstack=inputs=2[outv]"
        )
    # Default: 9:16-center
    return (
        "[0:v]crop=ih*9/16:ih:(iw-ih*9/16)/2:0,"
        "scale=1080:1920:flags=lanczos,setsar=1[outv]"
    )


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", name).strip("_")
    return cleaned or f"clip_{uuid.uuid4().hex[:8]}"


def _run_cmd(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\n{err[-800:]}")


def export_clip(
    source_type: str,
    source: str,
    start_sec: float,
    end_sec: float,
    aspect_preset: str = "16:9",
    output_dir: str = "exports",
    filename: Optional[str] = None,
    gpu_encoder: Optional[str] = None,
) -> str:
    """Export a single clip to `exports/` and return the output file path."""
    out_root = Path(output_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    start_sec = max(0.0, float(start_sec))
    end_sec = max(start_sec + 0.1, float(end_sec))

    base_name = _safe_filename(filename or f"flareclip_{int(start_sec)}_{int(end_sec)}_{uuid.uuid4().hex[:6]}")
    if not base_name.lower().endswith(".mp4"):
        base_name += ".mp4"
    out_path = out_root / base_name

    encoder = gpu_encoder or detect_gpu_encoder()

    if source_type == "youtube":
        if not has_ytdlp():
            raise RuntimeError("yt-dlp is not installed or not in PATH")

        section = f"*{start_sec:.3f}-{end_sec:.3f}"
        if aspect_preset == "16:9":
            cmd = [
                ytdlp_bin(),
                "--download-sections", section,
                "-f", "bv*[height<=1080]+ba/b",
                "--merge-output-format", "mp4",
                "--force-overwrites",
                "-o", str(out_path),
                source,
            ]
            _run_cmd(cmd)
            return str(out_path)

        with tempfile.TemporaryDirectory(prefix="flareclip_yt_") as tmpdir:
            tmp_mp4 = Path(tmpdir) / "section.mp4"
            dl_cmd = [
                ytdlp_bin(),
                "--download-sections", section,
                "-f", "bv*[height<=1080]+ba/b",
                "--merge-output-format", "mp4",
                "--force-overwrites",
                "-o", str(tmp_mp4),
                source,
            ]
            _run_cmd(dl_cmd)
            if not tmp_mp4.exists():
                candidates = list(Path(tmpdir).glob("section*"))
                if not candidates:
                    raise RuntimeError("yt-dlp did not produce a downloaded section file")
                tmp_mp4 = candidates[0]

            vf = _build_9_16_filter(aspect_preset)
            ff_cmd = [
                ffmpeg_bin(), "-y",
                "-i", str(tmp_mp4),
                "-filter_complex", vf,
                "-map", "[outv]",
                "-map", "0:a?",
                *_encoder_args(encoder),
                "-c:a", "aac", "-b:a", "192k",
                "-movflags", "+faststart",
                str(out_path),
            ]
            _run_cmd(ff_cmd)
            return str(out_path)

    # Local file
    if not has_ffmpeg():
        raise RuntimeError("ffmpeg is not installed or not in PATH")

    if aspect_preset == "16:9":
        cmd = [
            ffmpeg_bin(), "-y",
            "-ss", f"{start_sec:.3f}",
            "-to", f"{end_sec:.3f}",
            "-i", source,
            "-c", "copy",
            "-movflags", "+faststart",
            str(out_path),
        ]
        _run_cmd(cmd)
        return str(out_path)

    vf = _build_9_16_filter(aspect_preset)
    cmd = [
        ffmpeg_bin(), "-y",
        "-ss", f"{start_sec:.3f}",
        "-to", f"{end_sec:.3f}",
        "-i", source,
        "-filter_complex", vf,
        "-map", "[outv]",
        "-map", "0:a?",
        *_encoder_args(encoder),
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart",
        str(out_path),
    ]
    _run_cmd(cmd)
    return str(out_path)


def export_montage(
    source_type: str,
    source: str,
    clips: Iterable[dict],
    aspect_preset: str = "16:9",
    output_dir: str = "exports",
    filename: Optional[str] = None,
    gpu_encoder: Optional[str] = None,
) -> str:
    """Export multiple clips and concatenate them into a single montage MP4."""
    clip_list = list(clips)
    if not clip_list:
        raise ValueError("No clips provided for montage export")

    out_root = Path(output_dir)
    out_root.mkdir(parents=True, exist_ok=True)
    base_name = _safe_filename(filename or f"flareclip_montage_{uuid.uuid4().hex[:6]}")
    if not base_name.lower().endswith(".mp4"):
        base_name += ".mp4"
    out_path = out_root / base_name

    with tempfile.TemporaryDirectory(prefix="flareclip_montage_") as tmpdir:
        part_paths: list[str] = []
        for idx, clip in enumerate(clip_list):
            part = export_clip(
                source_type=source_type,
                source=source,
                start_sec=float(clip["startSec"]),
                end_sec=float(clip["endSec"]),
                aspect_preset=aspect_preset,
                output_dir=tmpdir,
                filename=f"part_{idx:03d}.mp4",
                gpu_encoder=gpu_encoder,
            )
            part_paths.append(part)

        concat_file = Path(tmpdir) / "concat.txt"
        concat_lines = [f"file '{os.path.abspath(p).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in part_paths]
        concat_file.write_text("\n".join(concat_lines), encoding="utf-8")

        cmd = [
            ffmpeg_bin(), "-y",
            "-f", "concat",
            "-safe", "0",
            "-i", str(concat_file),
            "-c", "copy",
            "-movflags", "+faststart",
            str(out_path),
        ]
        _run_cmd(cmd)

    return str(out_path)
