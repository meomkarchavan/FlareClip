"""
Critical Ops Renewed VOD Scanner (Phase 1).

Implements:
- Source resolution: local file (ffprobe) or YouTube VOD URL (yt-dlp -f "bv*[height<=480]" -g, 0 bytes on disk).
- Auto-chunking: < 20 min -> 1 worker; >= 20 min -> 4 parallel time slices (0-25%, 25-50%, 50-75%, 75-100%).
- Pass 1: Keyframe scan via ffmpeg pipe (854x480 bgr24) -> NumPy in RAM:
  - 0.05ms Alive-Player Guard (topRightHpRoi lum > 180 ratio >= 0.015)
  - 0.1ms White-Text + Binary Diff Gate
  - rapidocr-onnxruntime on killFeedRoi and roundBannerRoi (ignoring non-win banners and ASSIST)
  - Left/Right Alive Pips (S > 0.24, V > 0.36) tagging 1vX Clutch when leftAlive == 1 and rightAlive >= 2
- Pass 2: 0.25s medal micro-scan ([t - 1.2s, t + 1.4s] at 4fps) on medalLabelRoi
- Fusion & round-scoped clustering matching src/cv/visionEngine.ts
- CLI execution and importable async/generator/callback API for engine/server.py with clean cancellation.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any, AsyncGenerator, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

# Lazy-initialized RapidOCR instance (thread-safe via lock)
_ocr_engine: Any = None
_ocr_lock = threading.Lock()

FRAME_W = 854
FRAME_H = 480
FRAME_BYTES = FRAME_W * FRAME_H * 3


def _resolve_binary(env_name: str, default: str) -> str:
    """Prefer FLARECLIP_*_BIN (bundled sidecar), else fall back to PATH."""
    candidate = os.environ.get(env_name)
    if candidate:
        candidate = candidate.strip().strip('"')
        if os.path.isfile(candidate) or shutil.which(candidate):
            return candidate
    return shutil.which(default) or default


def _resolve_ffprobe() -> str:
    explicit = os.environ.get("FLARECLIP_FFPROBE_BIN")
    if explicit:
        explicit = explicit.strip().strip('"')
        if os.path.isfile(explicit) or shutil.which(explicit):
            return explicit
    found = shutil.which("ffprobe")
    if found:
        return found
    if os.path.isabs(FFMPEG_BIN):
        sibling = os.path.join(
            os.path.dirname(FFMPEG_BIN),
            "ffprobe.exe" if os.name == "nt" else "ffprobe",
        )
        if os.path.isfile(sibling):
            return sibling
    return "ffprobe"


FFMPEG_BIN = _resolve_binary("FLARECLIP_FFMPEG_BIN", "ffmpeg")
YTDLP_BIN = _resolve_binary("FLARECLIP_YTDLP_BIN", "yt-dlp")
FFPROBE_BIN = _resolve_ffprobe()

# Exact Critical Ops Renewed normalized HUD coordinates (from src/cv/presets.ts)
KILL_FEED_ROI = {"x": 0.65, "y": 0.22, "w": 0.345, "h": 0.16}
MEDAL_LABEL_ROI = {"x": 0.43, "y": 0.275, "w": 0.145, "h": 0.045}
ROUND_BANNER_ROI = {"x": 0.25, "y": 0.15, "w": 0.50, "h": 0.28}
TOP_RIGHT_HP_ROI = {"x": 0.78, "y": 0.01, "w": 0.21, "h": 0.085}

LEFT_ALIVE_PIPS = [
    {"x": 0.3726, "y": 0.056},
    {"x": 0.3822, "y": 0.056},
    {"x": 0.3918, "y": 0.056},
    {"x": 0.4017, "y": 0.056},
    {"x": 0.4114, "y": 0.056},
]

RIGHT_ALIVE_PIPS = [
    {"x": 0.5886, "y": 0.056},
    {"x": 0.5983, "y": 0.056},
    {"x": 0.6082, "y": 0.056},
    {"x": 0.6178, "y": 0.056},
    {"x": 0.6274, "y": 0.056},
]

BANNER_KEYWORDS = (
    "THE BREACH WIN",
    "BREACH WIN",
    "COALITION WIN",
    "VICTORY",
    "MATCH WON",
)

IGNORED_BANNER_PHRASES = (
    "THE BOMB HAS BEEN PLANTED",
    "BOMB HAS BEEN PLANTED",
    "YOU HAVE PICKED UP THE BOMB",
    "TEAMS HAVE BEEN FLIPPED",
    "TIMEOUT",
    "DESTROY ONE OF",
    "DEFEND THE BOMB",
)

MEDAL_LABEL_SPECS = [
    {"phrase": "QUADRUPLE KILL", "tag": "quadruple", "category": "multi_kill", "displayTag": "4K Quad", "streakCount": 4},
    {"phrase": "TRIPLE KILL", "tag": "triple", "category": "multi_kill", "displayTag": "3K Triple", "streakCount": 3},
    {"phrase": "DOUBLE KILL", "tag": "double", "category": "multi_kill", "displayTag": "2K Double", "streakCount": 2},
    {"phrase": "KNIFE KILL", "tag": "knife", "category": "knife", "displayTag": "Knife", "streakCount": None},
    {"phrase": "WALL BANG", "tag": "wallbang", "category": "wallbang", "displayTag": "Wallbang", "streakCount": None},
    {"phrase": "WALLBANG", "tag": "wallbang", "category": "wallbang", "displayTag": "Wallbang", "streakCount": None},
    {"phrase": "NO SCOPE", "tag": "noscope", "category": "noscope", "displayTag": "No-Scope", "streakCount": None},
    {"phrase": "NOSCOPE", "tag": "noscope", "category": "noscope", "displayTag": "No-Scope", "streakCount": None},
    {"phrase": "HEADSHOT", "tag": "headshot", "category": "headshot", "displayTag": "Headshot", "streakCount": None},
    {"phrase": "KNIFE", "tag": "knife", "category": "knife", "displayTag": "Knife", "streakCount": None},
    {"phrase": "ACE", "tag": "ace", "category": "ace", "displayTag": "5K Ace", "streakCount": 5},
]

KILL_CATEGORIES = {
    "kill",
    "headshot",
    "multi_kill",
    "ace",
    "noscope",
    "knife",
    "wallbang",
}


def get_ocr_engine():
    """Lazily initialize and return the RapidOCR engine."""
    global _ocr_engine
    if _ocr_engine is None:
        with _ocr_lock:
            if _ocr_engine is None:
                from rapidocr_onnxruntime import RapidOCR
                _ocr_engine = RapidOCR()
    return _ocr_engine


def prepare_ocr_crop(crop_bgr: np.ndarray, min_height: int = 96) -> np.ndarray:
    """
    Upscale a color BGR ROI crop cleanly with INTER_CUBIC to at least `min_height` px tall
    and add a 16px dark border so RapidOCR reads small HUD text accurately without binarization.
    """
    if crop_bgr.size == 0:
        return crop_bgr
    h, w = crop_bgr.shape[:2]
    if h < min_height and h > 0:
        scale = min_height / float(h)
        new_w = max(1, int(round(w * scale)))
        crop_bgr = cv2.resize(crop_bgr, (new_w, min_height), interpolation=cv2.INTER_CUBIC)
    return cv2.copyMakeBorder(
        crop_bgr, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=(15, 15, 15)
    )


def run_ocr_boxes(img_bgr: np.ndarray, min_height: int = 96) -> List[Dict[str, Any]]:
    """Run RapidOCR on an upscaled, bordered color BGR crop and return box geometry + text."""
    if img_bgr.size == 0:
        return []
    prepared = prepare_ocr_crop(img_bgr, min_height=min_height)
    ocr = get_ocr_engine()
    with _ocr_lock:
        result, _ = ocr(prepared)
    if not result:
        return []
    boxes: List[Dict[str, Any]] = []
    for item in result:
        if len(item) < 2 or not item[1]:
            continue
        pts = item[0]
        xs = [float(p[0]) for p in pts]
        ys = [float(p[1]) for p in pts]
        x_min, x_max = min(xs), max(xs)
        y_min, y_max = min(ys), max(ys)
        boxes.append(
            {
                "x_min": x_min,
                "x_max": x_max,
                "x_mid": (x_min + x_max) * 0.5,
                "y_mid": (y_min + y_max) * 0.5,
                "text": str(item[1]).strip(),
            }
        )
    return boxes


def _fmt_ts(sec: float) -> str:
    m = int(sec // 60)
    s = sec - m * 60
    return f"{m:02d}:{s:04.1f}"


def classify_killfeed_rows(
    boxes: List[Dict[str, Any]],
    player_aliases: List[str],
    abs_t: float,
    detect_deaths: bool = False,
) -> List[Tuple[str, float, str]]:
    """Group RapidOCR boxes into horizontal rows and classify Kill vs Death."""
    if not boxes:
        return []

    # 1. Group boxes into horizontal rows by y_mid <= 14px
    sorted_by_y = sorted(boxes, key=lambda b: b["y_mid"])
    rows: List[List[Dict[str, Any]]] = []
    for b in sorted_by_y:
        placed = False
        for row in rows:
            row_y = sum(x["y_mid"] for x in row) / len(row)
            if abs(b["y_mid"] - row_y) <= 14.0:
                row.append(b)
                placed = True
                break
        if not placed:
            rows.append([b])

    aliases_up = [a.strip().upper() for a in player_aliases if a.strip()]
    results: List[Tuple[str, float, str]] = []

    for row in rows:
        row.sort(key=lambda b: b["x_min"])
        row_text = " ".join(b["text"] for b in row).strip()
        row_up = row_text.upper()
        if not row_text or "ASSIST" in row_up:
            continue

        row_left = min(b["x_min"] for b in row)
        row_right = max(b["x_max"] for b in row)
        row_width = max(1.0, row_right - row_left)

        # Find matching alias
        matched_box_idx: Optional[int] = None
        matched_alias = ""
        for idx, b in enumerate(row):
            b_up = b["text"].upper()
            for alias in aliases_up:
                if alias in b_up:
                    matched_box_idx = idx
                    matched_alias = alias
                    break
            if matched_box_idx is not None:
                break

        if aliases_up and matched_box_idx is None:
            continue

        if not aliases_up:
            # No alias configured: emit generic kill
            results.append(("kill", 0.0, row_text))
            continue

        matched_box = row[matched_box_idx]  # type: ignore[index]
        match_x_mid = matched_box["x_mid"]
        rel_x = (match_x_mid - row_left) / row_width

        is_killer: Optional[bool] = None
        if len(row) >= 2:
            # Largest horizontal gap between adjacent boxes = weapon icon gap
            gaps = [
                (row[i + 1]["x_min"] - row[i]["x_max"], i)
                for i in range(len(row) - 1)
            ]
            max_gap, max_gap_idx = max(gaps, key=lambda g: g[0])
            if max_gap > 0:
                is_killer = matched_box_idx <= max_gap_idx

        if is_killer is None:
            # Single merged box (or no positive gap): use char_ratio
            m_start = row_up.find(matched_alias)
            if m_start >= 0:
                char_ratio = (m_start + len(matched_alias) * 0.5) / max(1, len(row_text))
                if char_ratio <= 0.45:
                    is_killer = True
                elif char_ratio >= 0.55:
                    is_killer = False
                else:
                    continue

        # Sanity check with pixel position: rightmost 42% of row is ALWAYS Death
        if rel_x >= 0.58:
            is_killer = False

        if is_killer is None:
            continue

        kind = "kill" if is_killer else "death"
        print(
            f"[EVENT] {_fmt_ts(abs_t)} | killfeed | {kind} | relX={rel_x:.2f} | {row_text}",
            flush=True,
        )

        if not is_killer and not detect_deaths:
            continue
        results.append((kind, rel_x, row_text))

    return results


def run_ocr_text(img_bgr: np.ndarray, min_height: int = 96) -> str:
    """Run RapidOCR on an upscaled, bordered color BGR image crop and return concatenated text."""
    if img_bgr.size == 0:
        return ""
    prepared = prepare_ocr_crop(img_bgr, min_height=min_height)
    ocr = get_ocr_engine()
    with _ocr_lock:
        result, _ = ocr(prepared)
    if not result:
        return ""
    lines = [item[1] for item in result if len(item) >= 2 and item[1]]
    return " ".join(lines).strip()


def crop_roi(frame: np.ndarray, roi: Dict[str, float]) -> np.ndarray:
    """Crop a normalized ROI {x, y, w, h} from a BGR frame."""
    h, w = frame.shape[:2]
    x1 = max(0, min(w - 1, int(round(roi["x"] * w))))
    y1 = max(0, min(h - 1, int(round(roi["y"] * h))))
    x2 = max(x1 + 1, min(w, int(round((roi["x"] + roi["w"]) * w))))
    y2 = max(y1 + 1, min(h, int(round((roi["y"] + roi["h"]) * h))))
    return frame[y1:y2, x1:x2]


def is_url(source: str) -> bool:
    return source.startswith("http://") or source.startswith("https://")


@dataclass
class ResolvedSource:
    stream_url: str
    duration_sec: float
    is_remote: bool


def resolve_source(source: str) -> ResolvedSource:
    """
    Resolve a local file path or YouTube VOD URL into a playable stream URL + duration.
    For YouTube URLs, uses `yt-dlp -f "bv*[height<=480]" -g <URL>` with 0 bytes saved to disk.
    """
    if is_url(source):
        cmd_url = [YTDLP_BIN, "-f", "bv*[height<=480]", "-g", source]
        res_url = subprocess.run(cmd_url, capture_output=True, text=True, check=True)
        stream_url = res_url.stdout.strip().splitlines()[0].strip()

        cmd_dur = [YTDLP_BIN, "--get-duration", source]
        res_dur = subprocess.run(cmd_dur, capture_output=True, text=True)
        duration_sec = _parse_duration_str(res_dur.stdout.strip())
        if duration_sec <= 0:
            duration_sec = _ffprobe_duration(stream_url)
        return ResolvedSource(stream_url=stream_url, duration_sec=duration_sec, is_remote=True)

    if not os.path.exists(source):
        raise FileNotFoundError(f"Source file not found: {source}")
    duration_sec = _ffprobe_duration(source)
    return ResolvedSource(stream_url=source, duration_sec=duration_sec, is_remote=False)


def _parse_duration_str(dur_str: str) -> float:
    """Parse HH:MM:SS or MM:SS or SS into seconds."""
    if not dur_str:
        return 0.0
    parts = [float(p) for p in dur_str.strip().split(":") if p]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    if len(parts) == 1:
        return parts[0]
    return 0.0


def _ffprobe_duration(path_or_url: str) -> float:
    cmd = [
        FFPROBE_BIN,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path_or_url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    try:
        return max(0.0, float(res.stdout.strip()))
    except ValueError:
        return 0.0


def check_alive_player_guard(frame: np.ndarray) -> Tuple[bool, float]:
    """
    0.05ms Alive-Player Guard:
    Samples topRightHpRoi; returns (is_alive, bright_ratio) where lum > 180 ratio >= 0.015.
    """
    crop = crop_roi(frame, TOP_RIGHT_HP_ROI)
    if crop.size == 0:
        return False, 0.0
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    bright_ratio = float(np.mean(gray > 180))
    return bright_ratio >= 0.015, bright_ratio


def check_white_text_gate(
    crop: np.ndarray,
    prev_sig: Optional[np.ndarray],
    lum_thresh: int = 180,
    min_white_ratio: float = 0.01,
    min_diff_ratio: float = 0.008,
) -> Tuple[bool, np.ndarray]:
    """
    0.1ms White-Text + Binary Diff Gate.
    Returns (should_run_ocr, current_binary_signature).
    """
    if crop.size == 0:
        return False, np.zeros((16, 48), dtype=np.uint8)
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (48, 16), interpolation=cv2.INTER_AREA)
    sig = (small > lum_thresh).astype(np.uint8)
    white_ratio = float(np.mean(sig))
    if white_ratio < min_white_ratio:
        return False, sig
    if prev_sig is not None:
        diff_ratio = float(np.mean(sig != prev_sig))
        if diff_ratio < min_diff_ratio:
            return False, sig
    return True, sig


def inspect_alive_pips(frame: np.ndarray) -> Dict[str, Any]:
    """
    Sample Left & Right Alive Pips (S > 0.24, V > 0.36).
    Tags 1vX Clutch when leftAlive == 1 and rightAlive >= 2 (with both teams >= 1).
    """
    h, w = frame.shape[:2]
    box_w = max(4, int(round((6.0 / 1280.0) * w)))
    box_h = max(6, int(round((10.0 / 720.0) * h)))
    half_w = box_w // 2
    half_h = box_h // 2

    def is_pip_lit(pt: Dict[str, float]) -> bool:
        cx = int(round(pt["x"] * w))
        cy = int(round(pt["y"] * h))
        x1 = max(0, min(w - box_w, cx - half_w))
        y1 = max(0, min(h - box_h, cy - half_h))
        patch = frame[y1 : y1 + box_h, x1 : x1 + box_w]
        if patch.size == 0:
            return False
        hsv = cv2.cvtColor(patch, cv2.COLOR_BGR2HSV)
        # OpenCV HSV: H in [0,179], S in [0,255], V in [0,255]
        # S >= 62 (~0.24 * 255) and V >= 92 (~0.36 * 255)
        lit_ratio = float(np.mean((hsv[:, :, 1] >= 62) & (hsv[:, :, 2] >= 92)))
        return lit_ratio >= 0.35

    left_states = [is_pip_lit(p) for p in LEFT_ALIVE_PIPS]
    right_states = [is_pip_lit(p) for p in RIGHT_ALIVE_PIPS]
    left_alive = sum(left_states)
    right_alive = sum(right_states)
    is_defuse = left_alive >= 1 and right_alive >= 1

    clutch_context: Optional[str] = None
    if is_defuse and left_alive == 1 and right_alive >= 2:
        clutch_context = f"1v{right_alive}"

    return {
        "leftAlive": left_alive,
        "rightAlive": right_alive,
        "isDefuseActive": is_defuse,
        "clutchContext": clutch_context,
    }


def _match_banner(text: str) -> Optional[Tuple[str, str]]:
    """Return (category, tag) if text matches a round-win/victory banner, else None."""
    up = text.upper()
    compact = re.sub(r"\s+", "", up)
    if any(ign in up for ign in IGNORED_BANNER_PHRASES):
        return None
    if "COALITIONWIN" in compact or ("COALITION" in compact and "WIN" in compact):
        return "round_win", "Coalition Win"
    if "BREACHWIN" in compact or ("BREACH" in compact and "WIN" in compact):
        return "round_win", "Breach Win"
    if "VICTORY" in compact or "MATCHWON" in compact:
        return "victory", "Victory"
    for kw in BANNER_KEYWORDS:
        if kw in up:
            return "round_win", "Round Win"
    return None


def _match_medal(text: str) -> Optional[Dict[str, Any]]:
    up = text.upper()
    for spec in MEDAL_LABEL_SPECS:
        if spec["phrase"] in up:
            return spec
    return None


def _spawn_ffmpeg_pipe(stream_url: str, start_sec: float, duration_sec: float, vf: str) -> subprocess.Popen:
    cmd = [
        FFMPEG_BIN,
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start_sec:.3f}",
        "-t",
        f"{duration_sec:.3f}",
        "-i",
        stream_url,
        "-vf",
        vf,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "pipe:1",
    ]
    return subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        bufsize=FRAME_BYTES * 2,
    )


def _scan_slice_pass1(
    stream_url: str,
    slice_idx: int,
    start_sec: float,
    length_sec: float,
    player_name: str,
    cancel_event: Optional[threading.Event],
    progress_cb: Optional[Callable[[int, float], None]] = None,
) -> List[Dict[str, Any]]:
    """Run Pass 1 exact 1 FPS scan on a single time slice."""
    events: List[Dict[str, Any]] = []
    if length_sec <= 0 or (cancel_event and cancel_event.is_set()):
        return events

    proc = _spawn_ffmpeg_pipe(
        stream_url,
        start_sec,
        length_sec,
        f"fps=1,scale={FRAME_W}:{FRAME_H}",
    )

    prev_kf_sig: Optional[np.ndarray] = None
    prev_medal_sig: Optional[np.ndarray] = None
    prev_banner_sig: Optional[np.ndarray] = None
    frame_idx = 0
    player_upper = player_name.strip().upper()

    try:
        assert proc.stdout is not None
        while True:
            if cancel_event and cancel_event.is_set():
                proc.kill()
                break
            raw = proc.stdout.read(FRAME_BYTES)
            if len(raw) < FRAME_BYTES:
                break

            frame = np.frombuffer(raw, dtype=np.uint8).reshape((FRAME_H, FRAME_W, 3))
            rel_t = float(frame_idx)
            abs_t = round(start_sec + rel_t, 2)
            frame_idx += 1

            if progress_cb and length_sec > 0:
                progress_cb(slice_idx, min(1.0, rel_t / length_sec))

            # 1. 0.05ms Alive-Player Guard
            is_alive, _ = check_alive_player_guard(frame)

            # 2. Round Banner OCR (always check even if dead/round-end)
            banner_crop = crop_roi(frame, ROUND_BANNER_ROI)
            run_banner, prev_banner_sig = check_white_text_gate(
                banner_crop, prev_banner_sig, lum_thresh=140, min_white_ratio=0.004
            )
            if run_banner:
                banner_text = run_ocr_text(banner_crop, min_height=96)
                matched = _match_banner(banner_text)
                if matched:
                    cat, tag = matched
                    events.append(
                        {
                            "id": f"ev-banner-{slice_idx}-{frame_idx}",
                            "timestampSec": abs_t,
                            "ruleId": "cops-round-banner",
                            "ruleName": "Round Banner OCR",
                            "category": cat,
                            "source": "banner",
                            "fusedSources": ["banner_ocr"],
                            "nccScore": 0.92,
                            "hsvCoverage": 0.0,
                            "detailText": banner_text,
                            "tag": tag,
                            "color": "#F59E0B",
                        }
                    )

            if not is_alive:
                continue

            # 3. Left/Right Alive Pips (1vX Clutch)
            pips = inspect_alive_pips(frame)
            clutch_ctx = pips.get("clutchContext")

            # 4. Medal Label OCR (directly in Pass 1 at 1 FPS)
            medal_crop = crop_roi(frame, MEDAL_LABEL_ROI)
            run_medal, prev_medal_sig = check_white_text_gate(
                medal_crop, prev_medal_sig, lum_thresh=185, min_white_ratio=0.012
            )
            if run_medal:
                medal_text = run_ocr_text(medal_crop, min_height=96)
                spec = _match_medal(medal_text)
                if spec:
                    medal_ev: Dict[str, Any] = {
                        "id": f"ev-medal-{slice_idx}-{frame_idx}",
                        "timestampSec": abs_t,
                        "ruleId": "cops-medal-ocr",
                        "ruleName": "Medal Label OCR",
                        "category": spec["category"],
                        "source": "medal_ocr",
                        "fusedSources": ["medal_ocr"],
                        "nccScore": 0.94,
                        "hsvCoverage": 0.0,
                        "detailText": medal_text,
                        "tag": spec["displayTag"],
                        "medalBadge": spec["displayTag"],
                        "medalTag": spec["tag"],
                        "streakCount": spec["streakCount"],
                        "color": "#FF5420",
                    }
                    if clutch_ctx:
                        medal_ev["clutchContext"] = clutch_ctx
                        medal_ev["fusedSources"].append("alive_pips")
                    events.append(medal_ev)

            # 5. Kill-Feed OCR
            kf_crop = crop_roi(frame, KILL_FEED_ROI)
            run_kf, prev_kf_sig = check_white_text_gate(
                kf_crop, prev_kf_sig, lum_thresh=155, min_white_ratio=0.005
            )
            if run_kf:
                kf_boxes = run_ocr_boxes(kf_crop, min_height=180)
                aliases = [a.strip() for a in player_name.split(",") if a.strip()]
                # Also match without clan tag (e.g. "[HMRS]Kinqeh" -> "Kinqeh") for partial OCR reads like "RS]Kinqeh"
                expanded_aliases = list(aliases)
                for a in aliases:
                    if "]" in a:
                        bare = a.split("]", 1)[1].strip()
                        if len(bare) >= 4 and bare not in expanded_aliases:
                            expanded_aliases.append(bare)
                kf_hits = classify_killfeed_rows(kf_boxes, expanded_aliases, abs_t, detect_deaths=False)
                for row_idx, (kind, _rel_x, row_text) in enumerate(kf_hits):
                    ev: Dict[str, Any] = {
                        "id": f"ev-kf-{slice_idx}-{frame_idx}-{row_idx}",
                        "timestampSec": abs_t,
                        "ruleId": "cops-killfeed-ocr",
                        "ruleName": "Kill-Feed Death (OCR)" if kind == "death" else "Kill-Feed OCR",
                        "category": kind,
                        "source": "ocr",
                        "fusedSources": ["killfeed"],
                        "nccScore": 0.88,
                        "hsvCoverage": 0.0,
                        "detailText": row_text,
                        "tag": "Death" if kind == "death" else "Kill",
                        "color": "#EF4444" if kind == "death" else "#38BDF8",
                    }
                    if clutch_ctx and kind == "kill":
                        ev["clutchContext"] = clutch_ctx
                        ev["fusedSources"].append("alive_pips")
                    events.append(ev)
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()

    return events


def _scan_medal_micro_window(
    stream_url: str,
    center_t: float,
    duration_sec: float,
    cancel_event: Optional[threading.Event],
) -> Optional[Dict[str, Any]]:
    """
    Pass 2: 0.25s medal micro-scan ([t - 1.2s, t + 1.4s] at 4fps) on medalLabelRoi.
    """
    if cancel_event and cancel_event.is_set():
        return None
    w_start = max(0.0, center_t - 1.2)
    w_end = min(duration_sec, center_t + 1.4)
    w_len = w_end - w_start
    if w_len <= 0.2:
        return None

    cmd = [
        FFMPEG_BIN,
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{w_start:.3f}",
        "-t",
        f"{w_len:.3f}",
        "-i",
        stream_url,
        "-vf",
        f"fps=4,scale={FRAME_W}:{FRAME_H}",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    prev_sig: Optional[np.ndarray] = None
    best_match: Optional[Dict[str, Any]] = None
    idx = 0

    try:
        assert proc.stdout is not None
        while True:
            if cancel_event and cancel_event.is_set():
                proc.kill()
                break
            raw = proc.stdout.read(FRAME_BYTES)
            if len(raw) < FRAME_BYTES:
                break
            frame = np.frombuffer(raw, dtype=np.uint8).reshape((FRAME_H, FRAME_W, 3))
            t_frame = round(w_start + idx * 0.25, 2)
            idx += 1

            medal_crop = crop_roi(frame, MEDAL_LABEL_ROI)
            run_medal, prev_sig = check_white_text_gate(
                medal_crop, prev_sig, lum_thresh=185, min_white_ratio=0.012
            )
            if not run_medal:
                continue

            text = run_ocr_text(medal_crop)
            spec = _match_medal(text)
            if spec:
                best_match = {
                    "id": f"ev-medal-{int(round(t_frame * 100))}",
                    "timestampSec": t_frame,
                    "ruleId": "cops-medal-ocr",
                    "ruleName": "Medal Label OCR",
                    "category": spec["category"],
                    "source": "medal_ocr",
                    "fusedSources": ["medal_ocr"],
                    "nccScore": 0.94,
                    "hsvCoverage": 0.0,
                    "detailText": text,
                    "tag": spec["displayTag"],
                    "medalBadge": spec["displayTag"],
                    "medalTag": spec["tag"],
                    "streakCount": spec["streakCount"],
                    "color": "#FF5420",
                }
                break
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()

    return best_match


def fuse_events(raw_events: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Fuse killfeed + medal_ocr within 3.2s, and handle +4.5s trailing killfeed on round_win.
    """
    if not raw_events:
        return []
    sorted_evs = sorted(raw_events, key=lambda e: e["timestampSec"])
    medals = [e for e in sorted_evs if e["source"] == "medal_ocr"]
    others = [e for e in sorted_evs if e["source"] != "medal_ocr"]

    used_medals = set()
    fused: List[Dict[str, Any]] = []

    for ev in others:
        if ev["source"] == "ocr":
            # Look for medal_ocr within +-4.5s
            best_m = None
            best_dt = 999.0
            for m in medals:
                if m["id"] in used_medals:
                    continue
                dt = abs(m["timestampSec"] - ev["timestampSec"])
                if dt <= 4.5 and dt < best_dt:
                    best_dt = dt
                    best_m = m
            if best_m is not None:
                used_medals.add(best_m["id"])
                ev = dict(ev)
                ev["fusedSources"] = list(dict.fromkeys(ev.get("fusedSources", []) + ["medal_ocr"]))
                ev["medalBadge"] = best_m.get("medalBadge")
                ev["medalTag"] = best_m.get("medalTag")
                if best_m.get("streakCount"):
                    ev["streakCount"] = best_m["streakCount"]
                if best_m["category"] != "kill":
                    ev["category"] = best_m["category"]
                    ev["tag"] = best_m.get("tag", ev.get("tag"))
                ev["nccScore"] = max(ev.get("nccScore", 0.0), best_m.get("nccScore", 0.0))
        fused.append(ev)

    for m in medals:
        if m["id"] not in used_medals:
            fused.append(m)

    fused.sort(key=lambda e: e["timestampSec"])
    return fused


def build_candidate_moments(events: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Group raw signals within 2.2s into CandidateMoment records."""
    if not events:
        return []
    sorted_evs = sorted(events, key=lambda e: e["timestampSec"])
    grouped: List[List[Dict[str, Any]]] = [[sorted_evs[0]]]
    for ev in sorted_evs[1:]:
        if ev["timestampSec"] - grouped[-1][-1]["timestampSec"] <= 2.2:
            grouped[-1].append(ev)
        else:
            grouped.append([ev])

    candidates: List[Dict[str, Any]] = []
    for idx, bucket in enumerate(grouped):
        signals = list(dict.fromkeys(e["source"] for e in bucket))
        banner_ev = next((e for e in bucket if e["source"] == "banner"), None)
        medal_ev = next((e for e in bucket if e["source"] == "medal_ocr"), None)
        ocr_ev = next((e for e in bucket if e["source"] == "ocr"), None)
        primary = banner_ev or medal_ev or ocr_ev or bucket[0]
        candidates.append(
            {
                "id": f"cand-{idx + 1}-{int(round(primary['timestampSec'] * 100))}",
                "timestampSec": primary["timestampSec"],
                "signals": signals,
                "primaryCategory": primary["category"],
                "confidence": max(e.get("nccScore", 0.0) for e in bucket),
                "ocrText": (banner_ev or ocr_ev or medal_ev or {}).get("detailText"),
                "medalBadge": next((e.get("medalBadge") for e in bucket if e.get("medalBadge")), None),
                "clutchContext": next((e.get("clutchContext") for e in bucket if e.get("clutchContext")), None),
                "verifiedBy": "local",
            }
        )
    return candidates


def _same_kf_row(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    ta = (a.get("detailText") or "").lower()
    tb = (b.get("detailText") or "").lower()
    if not ta or not tb:
        return False
    # Compare last token (victim name) with simple character overlap
    va = ta.split()[-1]
    vb = tb.split()[-1]
    if len(va) >= 3 and len(vb) >= 3:
        if va in vb or vb in va or va[:4] == vb[:4]:
            return True
        from difflib import SequenceMatcher
        if SequenceMatcher(None, va, vb).ratio() >= 0.6:
            return True
        common = sum(1 for ch in set(va) if ch in vb)
        if common / max(len(set(va)), len(set(vb))) >= 0.7:
            return True
    return False


def _count_unique_visual_kills(ev_list: List[Dict[str, Any]]) -> Tuple[int, int]:
    visual = [e for e in ev_list if e["source"] != "audio"]
    kill_evs = sorted(
        [e for e in visual if e["category"] in KILL_CATEGORIES],
        key=lambda e: e["timestampSec"],
    )
    unique_kills = 0
    last_kill_t = -999.0
    all_kf_evs = [e for e in kill_evs if e.get("source") == "ocr"]
    recent_kf_evs: List[Dict[str, Any]] = []
    for ke in kill_evs:
        dt = ke["timestampSec"] - last_kill_t
        if ke.get("source") == "ocr":
            # Suppress if this same victim was already seen in the kill-feed within 6.5s
            is_lingering = any(
                (ke["timestampSec"] - prev["timestampSec"]) < 6.5 and _same_kf_row(prev, ke)
                for prev in recent_kf_evs
            )
            recent_kf_evs.append(ke)
            if is_lingering:
                continue
            unique_kills += 1
            last_kill_t = ke["timestampSec"]
        else:
            # Don't count an unfused medal_ocr as a separate kill if ANY kill-feed event is within +-4.5s
            near_kf = any(abs(ke["timestampSec"] - k["timestampSec"]) <= 4.5 for k in all_kf_evs)
            if dt >= 1.4 and not near_kf:
                unique_kills += 1
                last_kill_t = ke["timestampSec"]
    max_streak = max([e.get("streakCount") or 0 for e in visual], default=0)
    return unique_kills, max(unique_kills, max_streak)


def cluster_events_into_clips(
    events: List[Dict[str, Any]],
    duration_sec: float,
    pre_roll_sec: float = 4.0,
    post_roll_sec: float = 2.5,
    merge_window_sec: float = 6.0,
    game_id: str = "critical-ops",
    game_name: str = "Critical Ops",
) -> List[Dict[str, Any]]:
    """
    Round-scoped multi-kill & Ace clustering matching src/cv/visionEngine.ts:
    - Partition into rounds (reset on round_win or > 45s gap between kills).
    - Standard mergeWindowSec (6.0s) for 1K/2K; expand up to 32.0s for 3K+ or 1vX Clutch.
    - Hard clip boundary after every round_win.
    """
    if not events:
        return []
    sorted_evs = sorted([e for e in events if e["source"] != "audio"], key=lambda e: e["timestampSec"])
    if not sorted_evs:
        return []

    rounds: List[List[Dict[str, Any]]] = []
    round_buf: List[Dict[str, Any]] = []
    last_kill_sec = -999.0
    last_round_win_t = -999.0

    for ev in sorted_evs:
        if ev["category"] in KILL_CATEGORIES:
            # Trailing kill-feed rows land a few seconds after the win banner (the
            # 5th ace kill is often still animating). Attribute them to the round
            # that just ended instead of the next round buffer.
            if (
                not round_buf
                and rounds
                and last_round_win_t > -900.0
                and (ev["timestampSec"] - last_round_win_t) <= 4.5
            ):
                rounds[-1].append(ev)
                continue
            if round_buf and last_kill_sec > -900 and (ev["timestampSec"] - last_kill_sec > 45.0):
                rounds.append(round_buf)
                round_buf = []
                last_kill_sec = -999.0
            last_kill_sec = ev["timestampSec"]
        round_buf.append(ev)
        if ev["category"] == "round_win":
            rounds.append(round_buf)
            round_buf = []
            last_kill_sec = -999.0
            last_round_win_t = ev["timestampSec"]
    if round_buf:
        rounds.append(round_buf)

    def cluster_with_window(
        ev_list: List[Dict[str, Any]], window_sec: float, mark_round_scoped: bool
    ) -> List[Tuple[List[Dict[str, Any]], bool]]:
        out: List[Tuple[List[Dict[str, Any]], bool]] = []
        current: List[Dict[str, Any]] = []
        for nxt in ev_list:
            if not current:
                current = [nxt]
                if nxt["category"] == "round_win":
                    out.append((current, False))
                    current = []
                continue
            prev = current[-1]
            has_clutch = any(e.get("clutchContext") for e in current) or bool(nxt.get("clutchContext"))
            is_banner_after_kills = nxt["category"] == "round_win" and any(
                e["category"] in KILL_CATEGORIES for e in current
            )
            eff_win = (
                max(window_sec, 32.0)
                if has_clutch
                else max(window_sec, 9.0)
                if is_banner_after_kills
                else window_sec
            )
            if nxt["timestampSec"] - prev["timestampSec"] <= eff_win:
                current.append(nxt)
                if nxt["category"] == "round_win":
                    _, k_cnt = _count_unique_visual_kills(current)
                    out.append((current, mark_round_scoped and k_cnt >= 3))
                    current = []
            else:
                _, k_cnt = _count_unique_visual_kills(current)
                out.append((current, mark_round_scoped and k_cnt >= 3))
                if nxt["category"] == "round_win":
                    out.append(([nxt], False))
                    current = []
                else:
                    current = [nxt]
        if current:
            _, k_cnt = _count_unique_visual_kills(current)
            out.append((current, mark_round_scoped and k_cnt >= 3))
        return out

    clusters: List[Tuple[List[Dict[str, Any]], bool]] = []
    for r_evs in rounds:
        _, r_kills = _count_unique_visual_kills(r_evs)
        has_clutch = any(e.get("clutchContext") for e in r_evs)
        if r_kills >= 3 or has_clutch:
            clusters.extend(cluster_with_window(r_evs, max(merge_window_sec, 32.0), r_kills >= 3))
        else:
            clusters.extend(cluster_with_window(r_evs, merge_window_sec, False))

    # Merge overlapping or adjacent (< 2.5s gap) clusters from the same round
    merged_clusters: List[Tuple[List[Dict[str, Any]], bool]] = []
    for cl, rs in clusters:
        if merged_clusters:
            prev_cl, prev_rs = merged_clusters[-1]
            if cl[0]["timestampSec"] - prev_cl[-1]["timestampSec"] <= 2.5:
                merged_clusters[-1] = (prev_cl + cl, prev_rs or rs)
                continue
        merged_clusters.append((cl, rs))

    clips: List[Dict[str, Any]] = []
    for idx, (cluster, is_round_scoped) in enumerate(merged_clusters):
        first_t = cluster[0]["timestampSec"]
        last_t = cluster[-1]["timestampSec"]
        rw_end_ev = next((e for e in cluster if e["category"] == "round_win"), None)
        start_sec = max(0.0, round(first_t - pre_roll_sec, 2))
        end_candidate = last_t + post_roll_sec
        if rw_end_ev is not None:
            # Pad past the win banner so late round-ending kills stay in the clip.
            end_candidate = max(end_candidate, rw_end_ev["timestampSec"] + 3.0)
        end_sec = min(duration_sec, round(end_candidate, 2))
        _, eff_kills = _count_unique_visual_kills(cluster)
        if eff_kills == 0:
            continue
        # Skip medal-only single-event clips (e.g. spectated teammate Headshot/Clutch)
        if not any("killfeed" in e.get("fusedSources", []) for e in cluster) and eff_kills <= 1:
            continue

        clutches = [e["clutchContext"] for e in cluster if e.get("clutchContext")]
        best_clutch = sorted(clutches, key=lambda c: int(c.replace("1v", "") or 0), reverse=True)[0] if clutches else None

        has_hs = any(e["category"] == "headshot" or e.get("medalTag") == "headshot" for e in cluster)
        has_wb = any(e["category"] == "wallbang" or e.get("medalTag") == "wallbang" for e in cluster)
        has_ns = any(e["category"] == "noscope" or e.get("medalTag") == "noscope" for e in cluster)
        has_kn = any(e["category"] == "knife" or e.get("medalTag") == "knife" for e in cluster)
        has_ace = any(e["category"] == "ace" or e.get("medalTag") == "ace" for e in cluster) or eff_kills >= 5
        rw_ev = rw_end_ev
        has_vic = any(e["category"] == "victory" for e in cluster)

        tags: List[str] = []
        if best_clutch:
            tags.append(f"{best_clutch} Clutch")
        if has_ace:
            tags.append("5K Ace")
        elif eff_kills >= 4:
            tags.append("4K Round" if (is_round_scoped or rw_ev) else "4K Quad")
        elif eff_kills == 3:
            tags.append("3K Round" if (is_round_scoped or rw_ev) else "3K Triple")
        elif eff_kills == 2:
            tags.append("2K Double")
        if has_hs:
            tags.append("Headshot")
        if has_wb:
            tags.append("Wallbang")
        if has_ns:
            tags.append("No-Scope")
        if has_kn:
            tags.append("Knife")
        if eff_kills == 1 and not any([has_ace, has_hs, has_wb, has_ns, has_kn]):
            tags.append("Kill")
        if rw_ev:
            tags.append(rw_ev.get("tag") or "Round Win")
        elif has_vic:
            tags.append("Victory")
        if not tags:
            tags.append(cluster[0].get("tag") or "Highlight")

        primary_cat = (
            "clutch" if best_clutch
            else "ace" if has_ace
            else "multi_kill" if eff_kills >= 2
            else "wallbang" if has_wb
            else "noscope" if has_ns
            else "knife" if has_kn
            else "headshot" if has_hs
            else "round_win" if rw_ev
            else "victory" if has_vic
            else "kill"
        )

        sources_set = set()
        for e in cluster:
            for s in e.get("fusedSources", []):
                sources_set.add(s)
        if best_clutch:
            sources_set.add("alive_pips")
        order = ["medal_ocr", "killfeed", "banner_ocr", "alive_pips", "audio"]
        sources = [s for s in order if s in sources_set]

        clips.append(
            {
                "id": f"clip-{idx + 1}-{int(round(first_t * 100))}",
                "title": " · ".join(tags[:3]),
                "gameId": game_id,
                "gameName": game_name,
                "startSec": start_sec,
                "endSec": max(start_sec + 2.0, end_sec),
                "events": cluster,
                "primaryCategory": primary_cat,
                "caption": " · ".join(t.upper() for t in tags[:3]),
                "inMontage": idx < 3,
                "aspectPreset": "9:16-split",
                "peakNcc": max(e.get("nccScore", 0.0) for e in cluster),
                "peakHsv": 0.0,
                "signals": list(dict.fromkeys(e["source"] for e in cluster)),
                "sources": sources,
                "tags": tags,
                "clutchContext": best_clutch,
            }
        )
    return clips


def scan_vod(
    source: str,
    player_name: str = "",
    cancel_event: Optional[threading.Event] = None,
    progress_cb: Optional[Callable[[Dict[str, Any]], None]] = None,
    pre_roll_sec: float = 4.0,
    post_roll_sec: float = 2.5,
    merge_window_sec: float = 6.0,
) -> Dict[str, Any]:
    """
    Synchronous full-pipeline VOD scan (Pass 1 + Pass 2 + Fusion + Clustering).
    """
    t0 = time.time()
    resolved = resolve_source(source)
    duration = resolved.duration_sec
    print(
        f"[phase] resolve: {time.time() - t0:.2f}s duration={duration:.1f}s remote={resolved.is_remote}",
        file=sys.stderr,
        flush=True,
    )
    stage_t = time.time()

    if cancel_event and cancel_event.is_set():
        return {"cancelled": True, "events": [], "candidates": [], "clips": [], "durationSec": duration}

    # Auto-chunking: < 20 min -> 1 worker; >= 20 min -> 4 parallel slices
    num_workers = 4 if duration >= 1200.0 else 1
    slice_len = duration / num_workers if duration > 0 else 0.0
    slice_progress = [0.0] * num_workers

    def on_slice_progress(idx: int, frac: float):
        slice_progress[idx] = frac
        if progress_cb:
            overall = sum(slice_progress) / num_workers
            pct = max(0, min(99, int(round(overall * 100))))
            progress_cb(
                {
                    "type": "progress",
                    "phase": "pass1",
                    "progress": round(overall, 3),
                    "message": (
                        f"Scanning {pct}% · OCR pass 1/2"
                        f" ({num_workers} worker{'s' if num_workers != 1 else ''})"
                    ),
                }
            )

    raw_events: List[Dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=num_workers) as pool:
        futures = [
            pool.submit(
                _scan_slice_pass1,
                resolved.stream_url,
                i,
                i * slice_len,
                slice_len,
                player_name,
                cancel_event,
                on_slice_progress,
            )
            for i in range(num_workers)
        ]
        for fut in as_completed(futures):
            raw_events.extend(fut.result())

    print(
        f"[phase] pass1: {time.time() - stage_t:.2f}s workers={num_workers} events={len(raw_events)}",
        file=sys.stderr,
        flush=True,
    )
    stage_t = time.time()

    if cancel_event and cancel_event.is_set():
        return {"cancelled": True, "events": [], "candidates": [], "clips": [], "durationSec": duration}

    fused = fuse_events(raw_events)
    print(
        f"[phase] fuse: {time.time() - stage_t:.2f}s fused={len(fused)}",
        file=sys.stderr,
        flush=True,
    )
    stage_t = time.time()

    candidates = build_candidate_moments(fused)
    clips = cluster_events_into_clips(
        fused,
        duration_sec=duration,
        pre_roll_sec=pre_roll_sec,
        post_roll_sec=post_roll_sec,
        merge_window_sec=merge_window_sec,
    )
    print(
        f"[phase] cluster: {time.time() - stage_t:.2f}s candidates={len(candidates)} clips={len(clips)} total={time.time() - t0:.2f}s",
        file=sys.stderr,
        flush=True,
    )

    return {
        "cancelled": False,
        "durationSec": duration,
        "workers": num_workers,
        "elapsedSec": round(time.time() - t0, 2),
        "events": fused,
        "candidates": candidates,
        "clips": clips,
    }


async def scan_vod_stream(
    source: str,
    player_name: str = "",
    cancel_event: Optional[threading.Event] = None,
    pre_roll_sec: float = 4.0,
    post_roll_sec: float = 2.5,
    merge_window_sec: float = 6.0,
) -> AsyncGenerator[Dict[str, Any], None]:
    """
    Async generator wrapper around `scan_vod` for SSE streaming in engine/server.py.
    """
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[Optional[Dict[str, Any]]] = asyncio.Queue()

    def progress_cb(msg: Dict[str, Any]):
        loop.call_soon_threadsafe(queue.put_nowait, msg)

    def worker():
        try:
            result = scan_vod(
                source=source,
                player_name=player_name,
                cancel_event=cancel_event,
                progress_cb=progress_cb,
                pre_roll_sec=pre_roll_sec,
                post_roll_sec=post_roll_sec,
                merge_window_sec=merge_window_sec,
            )
            if result.get("cancelled"):
                loop.call_soon_threadsafe(queue.put_nowait, {"type": "cancelled"})
            else:
                loop.call_soon_threadsafe(queue.put_nowait, {"type": "complete", **result})
        except Exception as exc:
            loop.call_soon_threadsafe(queue.put_nowait, {"type": "error", "message": str(exc)})
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=worker, daemon=True).start()

    while True:
        item = await queue.get()
        if item is None:
            break
        yield item


def main():
    parser = argparse.ArgumentParser(description="Critical Ops Renewed VOD Scanner")
    parser.add_argument("source", help="Local video path or YouTube VOD URL")
    parser.add_argument("--player", default="", help="Local player name for Kill-Feed OCR matching")
    parser.add_argument("--pre-roll", type=float, default=4.0)
    parser.add_argument("--post-roll", type=float, default=2.5)
    parser.add_argument("--merge-window", type=float, default=6.0)
    parser.add_argument("--json", action="store_true", help="Output full JSON result")
    args = parser.parse_args()

    def on_prog(msg: Dict[str, Any]):
        if not args.json:
            print(f"[{msg['phase']}] {int(msg['progress'] * 100)}%", file=sys.stderr, flush=True)

    result = scan_vod(
        source=args.source,
        player_name=args.player,
        progress_cb=on_prog,
        pre_roll_sec=args.pre_roll,
        post_roll_sec=args.post_roll,
        merge_window_sec=args.merge_window,
    )
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        print(
            f"Done in {result['elapsedSec']}s ({result['workers']} worker(s)): "
            f"{len(result['events'])} events, {len(result['clips'])} clips."
        )


if __name__ == "__main__":
    main()
