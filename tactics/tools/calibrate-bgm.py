#!/usr/bin/env python3
"""
通用 BGM 离线标定脚本：
扫描 bgm-library.mjs 中的曲目（或指定目录），基于 44.1kHz 解码音频自动计算：
1. gain: 门限短时响度 P75 对齐 -11.2 dBFS 的防削波增益系数（[0.68, 1.40]）
2. bpm / barAnchor: 优先继承已核验的 beat-markers.json，否则用 RANSAC 线性拟合稳速节拍；
   自由变速/散板曲自动置 0，交由运行时 AnalyserNode 换气谷值检测兜底。
3. cueIn 核查：检测 cueIn 相对于首个强瞬态的提前量（ms）。
"""

import argparse
import json
import re
import subprocess
from pathlib import Path

import librosa
import numpy as np

FFMPEG_BIN = r"D:\ffmpeg\bin\ffmpeg.exe"
DEFAULT_ASSET_ROOT = Path(r"D:\Project\my_assets")
DEFAULT_LIB_PATH = Path(r"D:\Project\RpgCombat\tactics\src\bgm-library.mjs")
DEFAULT_MARKERS_PATH = Path(r"D:\Project\RpgCombat\.zcode\tmp\bgm-marking-20261128\ide-work\beat-markers.json")

TARGET_P75_DBFS = -11.2
MIN_GAIN = 0.68
MAX_GAIN = 1.40
PEAK_CEIL = 0.96


def decode_mono_44k(mp3_path: Path) -> np.ndarray:
    proc = subprocess.run(
        [FFMPEG_BIN, "-v", "error", "-i", str(mp3_path), "-f", "f32le", "-ac", "1", "-ar", "44100", "pipe:1"],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32)


def compute_safe_gain(y: np.ndarray, sr: int = 44100) -> tuple[float, float, float]:
    blk = int(0.4 * sr)
    n_blk = len(y) // blk
    if n_blk == 0:
        return 1.0, -20.0, 0.5
    blocks = y[: n_blk * blk].reshape(n_blk, blk)
    b_db = 20.0 * np.log10(np.sqrt(np.mean(blocks ** 2, axis=1)) + 1e-12)
    valid = b_db[b_db > -40.0]
    p75_db = float(np.percentile(valid, 75)) if len(valid) else -20.0
    peak_9995 = float(np.percentile(np.abs(y), 99.95))
    raw_gain = 10.0 ** ((TARGET_P75_DBFS - p75_db) / 20.0)
    peak_cap = PEAK_CEIL / max(peak_9995, 0.1)
    safe_gain = round(float(np.clip(min(raw_gain, max(1.0, peak_cap)), MIN_GAIN, MAX_GAIN)), 2)
    return safe_gain, round(p75_db, 2), round(peak_9995, 3)


def fit_steady_beat_grid(y: np.ndarray, sr: int = 44100) -> tuple[float, float, float]:
    y22 = y[::2]
    sr22 = sr // 2
    dur = len(y22) / sr22
    onset_env = librosa.onset.onset_strength(y=y22, sr=sr22)
    _, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr22, trim=False)
    bt = librosa.frames_to_time(beat_frames, sr=sr22)
    vt = bt[(bt > 0.3) & (bt < dur - 1.5)]
    if len(vt) < 8:
        return 0.0, 0.0, 0.0

    best_in = None
    best_s = float(np.median(np.diff(vt)))
    best_b = float(vt[0])
    step = max(1, len(vt) // 10)
    for si in range(0, max(1, len(vt) - 10), step):
        seg = vt[si : si + 10]
        if len(seg) < 4:
            continue
        loc = float(np.median(np.diff(seg)))
        if not (0.18 < loc < 1.2):
            continue
        ke = np.round((vt - float(seg[0])) / loc)
        inl = np.abs(vt - (float(seg[0]) + ke * loc)) < 0.045
        if best_in is None or np.sum(inl) > np.sum(best_in):
            best_in = inl
            if np.sum(inl) >= 6:
                s, b = np.polyfit(ke[inl], vt[inl], 1)
                best_s, best_b = float(s), float(b)

    ka = np.round((vt - best_b) / best_s)
    inl2 = np.abs(vt - (best_b + ka * best_s)) < 0.045
    inlier_ratio = float(np.mean(inl2))
    if np.sum(inl2) >= 8 and inlier_ratio >= 0.22:
        s, b = np.polyfit(ka[inl2], vt[inl2], 1)
        bpm = round(float(60.0 / s), 2)
        anchor = round(float(b % s), 4)
        return bpm, anchor, round(inlier_ratio, 3)
    return 0.0, 0.0, round(inlier_ratio, 3)


def check_cue_lead_ms(y: np.ndarray, cue_in: float, sr: int = 44100) -> float:
    c0 = int(cue_in * sr)
    win = y[c0 : min(len(y), c0 + int(0.45 * sr))]
    if len(win) < int(0.05 * sr):
        return 0.0
    w10 = int(0.01 * sr)
    rms = np.sqrt(np.mean(win[: (len(win) // w10) * w10].reshape(-1, w10) ** 2, axis=1) + 1e-12)
    peak_idx = int(np.argmax(rms))
    return round(peak_idx * 10.0, 1)


def parse_library(lib_path: Path) -> list[dict]:
    text = lib_path.read_text(encoding="utf-8")
    tracks = []
    for dir_name in ["BGM_OCTOPATH", "BGM_33"]:
        m = re.search(rf"toTracks\('{dir_name}',\s*\[(.*?)\]\);", text, re.S)
        if not m:
            continue
        for row in re.finditer(
            r"\[\s*(['\"])(.*?)\1\s*,\s*(['\"])(.*?)\3\s*,\s*(['\"])(.*?)\5\s*,\s*(['\"])(.*?)\7\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+))?\s*\]",
            m.group(1),
        ):
            tracks.append({
                "dir": dir_name,
                "id": row.group(2),
                "title": row.group(4),
                "file": row.group(6),
                "vocal": row.group(8),
                "cueIn": float(row.group(9)),
            })
    return tracks


def main() -> None:
    parser = argparse.ArgumentParser(description="通用 BGM 离线响度与节拍标定")
    parser.add_argument("--asset-root", type=Path, default=DEFAULT_ASSET_ROOT)
    parser.add_argument("--library", type=Path, default=DEFAULT_LIB_PATH)
    parser.add_argument("--markers", type=Path, default=DEFAULT_MARKERS_PATH)
    parser.add_argument("--out-json", type=Path, default=None)
    args = parser.parse_args()

    markers = {}
    if args.markers.exists():
        data = json.loads(args.markers.read_text(encoding="utf-8"))
        markers = {t["id"]: t for t in data.get("tracks", [])}

    tracks = parse_library(args.library)
    results = []
    for tr in tracks:
        mp3 = args.asset_root / tr["dir"] / tr["file"]
        if not mp3.exists():
            print(f"[SKIP] {tr['id']}: missing {mp3}")
            continue
        y = decode_mono_44k(mp3)
        gain, p75_db, peak_9995 = compute_safe_gain(y)
        cue_lead_ms = check_cue_lead_ms(y, tr["cueIn"])
        if tr["id"] in markers and "fitted_grid" in markers[tr["id"]]:
            fg = markers[tr["id"]]["fitted_grid"]
            bpm = round(float(fg["fitted_bpm"]), 2)
            anchor = round(float(fg["anchor_beat0"]), 4)
            src_kind = "markers"
        else:
            bpm, anchor, _ = fit_steady_beat_grid(y)
            src_kind = "auto-fit" if bpm > 0 else "rubato"

        item = {
            **tr,
            "gain": gain,
            "bpm": bpm,
            "barAnchor": anchor,
            "p75Db": p75_db,
            "peak9995": peak_9995,
            "cueLeadMs": cue_lead_ms,
            "gridSource": src_kind,
        }
        results.append(item)
        print(
            f"{tr['id']:20s} | gain={gain:4.2f} (p75={p75_db:5.1f} pk={peak_9995:.2f}) | "
            f"bpm={bpm:6.2f} anchor={anchor:.4f} ({src_kind:8s}) | cueLead={cue_lead_ms:5.1f}ms"
        )

    if args.out_json:
        args.out_json.write_text(json.dumps({"tracks": results}, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Saved {args.out_json}")


if __name__ == "__main__":
    main()
