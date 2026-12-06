"""
Benchmark harness for engine/cops_scanner.py against the scoreboard-verified
Critical Ops Ranked Defuse VOD (26 K / 12 D / 3 A).
"""
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine.cops_scanner import scan_vod

DEFAULT_VOD = r"D:\streams\Black Myth Wukong\[C-Ops] FULL Ranked Gamplay #GSWin (1).mp4"
DEFAULT_USER = "[HMRS]Kinqeh"

# (id, start_sec, end_sec, expected_kills, required_tags)
GROUND_TRUTH: List[Tuple[int, float, float, int, List[str]]] = [
    (1, 22.0, 25.0, 1, ["Headshot"]),
    (2, 151.0, 168.0, 2, ["2K", "Breach Win"]),
    (3, 217.0, 248.0, 2, ["Headshot", "Breach Win"]),
    (4, 424.0, 449.0, 5, ["5K Ace", "Headshot", "Breach Win"]),
    (5, 509.0, 511.0, 1, ["Headshot"]),
    (6, 662.0, 683.0, 4, ["4K", "Headshot", "Wallbang", "Breach Win"]),
    (7, 727.0, 740.0, 2, ["2K", "Headshot", "Breach Win"]),
    (8, 779.0, 781.0, 1, ["Headshot"]),
    (9, 863.0, 865.0, 1, []),
    (10, 980.0, 982.0, 1, []),
    (11, 1296.0, 1314.0, 3, ["3K"]),
    (12, 1503.0, 1517.0, 2, ["2K", "Headshot", "Coalition Win"]),
    (13, 1575.0, 1594.0, 1, ["Coalition Win"]),
]

NEGATIVE_TRAPS: List[Tuple[str, float]] = [
    ("FALSE_POSITIVE_DEATH", 353.0),   # 05:53
    ("FALSE_POSITIVE_DEATH", 588.0),   # 09:48
    ("FALSE_POSITIVE_DEATH", 1121.0),  # 18:41
    ("FALSE_POSITIVE_DEATH", 1190.0),  # 19:50
    ("FALSE_POSITIVE_DEATH", 1368.0),  # 22:48
    ("FALSE_POSITIVE_SPECTATE", 500.0),   # 08:20 Assist
    ("FALSE_POSITIVE_SPECTATE", 526.0),   # 08:46
    ("FALSE_POSITIVE_SPECTATE", 595.0),   # 09:55
    ("FALSE_POSITIVE_SPECTATE", 618.0),   # 10:18
    ("FALSE_POSITIVE_SPECTATE", 795.0),   # 13:15
    ("FALSE_POSITIVE_SPECTATE", 826.0),   # 13:46
    ("FALSE_POSITIVE_SPECTATE", 832.0),   # 13:52
    ("FALSE_POSITIVE_SPECTATE", 913.0),   # 15:13
    ("FALSE_POSITIVE_SPECTATE", 1027.0),  # 17:07
    ("FALSE_POSITIVE_SPECTATE", 1041.0),  # 17:21
    ("FALSE_POSITIVE_SPECTATE", 1220.0),  # 20:20
    ("FALSE_POSITIVE_SPECTATE", 1318.0),  # 21:58 (spectated wallbang)
    ("FALSE_POSITIVE_SPECTATE", 1400.0),  # 23:20
]


def _fmt(sec: float) -> str:
    m, s = divmod(int(round(sec)), 60)
    return f"{m:02d}:{s:02d}"


def _clip_kills(c: Dict[str, Any]) -> int:
    if c.get("killCount") is not None:
        return int(c["killCount"])
    tags = c.get("tags", [])
    for t in tags:
        if t.startswith("5K"):
            return 5
        if t.startswith("4K"):
            return 4
        if t.startswith("3K"):
            return 3
        if t.startswith("2K"):
            return 2
    return 1


def _has_tag(tags: List[str], req: str) -> bool:
    return any(req.lower() in t.lower() for t in tags)


def main() -> int:
    vod = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_VOD
    t0 = time.time()
    res = scan_vod(vod, player_name=DEFAULT_USER)
    dt = time.time() - t0
    clips = res.get("clips", [])

    print(f"\n=== BENCHMARK RESULT ({dt:.1f}s) | Clips: {len(clips)} ===")
    for i, c in enumerate(clips, 1):
        print(
            f"  {i:2d}. {_fmt(c['startSec'])}-{_fmt(c['endSec'])} "
            f"({c['startSec']:.1f}-{c['endSec']:.1f}s) | "
            f"kills={_clip_kills(c)} | tags={c.get('tags', [])}"
        )

    failures: List[str] = []
    print("\n=== GROUND TRUTH DIFF ===")
    for gid, gs, ge, gk, greq in GROUND_TRUTH:
        overlapping = [
            c for c in clips
            if c["endSec"] >= gs - 5.0 and c["startSec"] <= ge + 5.0
        ]
        if not overlapping:
            msg = f"#{gid:02d} {_fmt(gs)}-{_fmt(ge)}: FAIL [MISSED_KILL] expected {gk}K {greq}"
            print(f"  {msg}")
            failures.append(msg)
            continue

        got_kills = sum(_clip_kills(c) for c in overlapping)
        got_tags: List[str] = []
        for c in overlapping:
            for t in c.get("tags", []):
                if t not in got_tags:
                    got_tags.append(t)

        errs: List[str] = []
        if got_kills != gk:
            errs.append(f"WRONG_KILL_COUNT(got={got_kills}, exp={gk})")
        for req in greq:
            if not _has_tag(got_tags, req):
                errs.append(f"MISSING_TAG({req})")
        if any("clutch" in t.lower() for t in got_tags):
            errs.append("FALSE_POSITIVE_CLUTCH")

        status = "PASS" if not errs else f"FAIL [{', '.join(errs)}]"
        print(f"  #{gid:02d} {_fmt(gs)}-{_fmt(ge)}: {status} | got={got_kills}K {got_tags}")
        if errs:
            failures.append(f"#{gid:02d} {status}")

    # Negative traps
    print("\n=== NEGATIVE TRAPS ===")
    for kind, ts in NEGATIVE_TRAPS:
        hit = [c for c in clips if c["startSec"] - 1.0 <= ts <= c["endSec"] + 1.0]
        # Note: 21:58 is 4s after R11 (21:36-21:54); only fail if R11 absorbed 21:58 Wallbang
        if ts == 1318.0:
            bad = [c for c in hit if _has_tag(c.get("tags", []), "Wallbang") or c["endSec"] >= 1319.0]
        else:
            bad = hit
        if bad:
            msg = f"{_fmt(ts)}: FAIL [{kind}] hit by {[c.get('tags') for c in bad]}"
            print(f"  {msg}")
            failures.append(msg)

    # Clutch check
    clutch_clips = [c for c in clips if any("clutch" in t.lower() for t in c.get("tags", []))]
    if clutch_clips:
        msg = f"FALSE_POSITIVE_CLUTCH: {len(clutch_clips)} clip(s) tagged Clutch"
        print(f"  {msg}")
        failures.append(msg)

    total_kills = sum(_clip_kills(c) for c in clips)
    print(f"\nSUMMARY: total_kills={total_kills} (exp 25-26), total_clips={len(clips)} (exp 13-14), failures={len(failures)}")
    return 0 if (not failures and 25 <= total_kills <= 26 and 13 <= len(clips) <= 14) else 1


if __name__ == "__main__":
    raise SystemExit(main())
