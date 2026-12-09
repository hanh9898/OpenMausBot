#!/usr/bin/env python3
"""Create local evidence PNGs and a short highlight video from an exported recording.

Requires ffmpeg and ffprobe. Uses only the provided recording and click sidecar;
never opens the browser, accesses the network, or calls a model. The raw recording
is retained. Positions/times describe the viewer, not proof of action success.
"""
import argparse
import json
import math
from pathlib import Path
import subprocess


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def windows(clicks, duration, padding):
    groups = []
    for click in clicks:
        start = max(0, click["timeMs"] / 1000 - padding)
        end = min(duration, click["timeMs"] / 1000 + padding)
        if end <= start:
            continue
        if groups and start <= groups[-1][1]:
            groups[-1][1] = max(end, groups[-1][1])
            groups[-1][2].append(click)
        else:
            groups.append([start, end, [click]])
    return groups


def valid_clicks(manifest, duration, width, height):
    clicks = []
    seen = set()
    for click in manifest.get("clicks", []):
        t, x, y, sequence = (click.get(k) for k in ("timeMs", "x", "y", "sequence"))
        if type(sequence) is not int or sequence < 0 or sequence in seen:
            continue
        if not all(type(n) in (int, float) and math.isfinite(n) for n in (t, x, y)):
            continue
        if 0 <= t < duration * 1000 and 0 <= x < width and 0 <= y < height:
            clicks.append(click)
            seen.add(sequence)
    return sorted(clicks, key=lambda c: c["timeMs"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path, help="New output directory, never an existing folder")
    parser.add_argument("--padding", type=float, default=1.0, help="Seconds before and after a click")
    parser.add_argument("--zoom", action="store_true", help="Focus isolated-click highlight segments; original and PNGs remain unzoomed")
    args = parser.parse_args()
    if not math.isfinite(args.padding) or not 0.1 <= args.padding <= 10:
        parser.error("padding must be 0.1–10 seconds")
    video = args.video.resolve(strict=True)
    meta = json.loads(run("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", str(video)))
    try:
        duration = float(meta.get("format", {}).get("duration", 0))
    except (ValueError, TypeError):
        duration = 0
    # MediaRecorder often writes a WebM without a duration field. Determine it from video packets.
    if not math.isfinite(duration) or duration <= 0:
        packets = json.loads(run("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_packets", "-show_entries", "packet=pts_time,duration_time", "-of", "json", str(video)))
        end_times = []
        for packet in packets.get("packets", []):
            try:
                end_times.append(float(packet["pts_time"]) + float(packet.get("duration_time", 0.067)))
            except (KeyError, ValueError, TypeError):
                continue
        duration = max(end_times, default=0)
    width, height = (int(meta["streams"][0][k]) for k in ("width", "height"))
    if not math.isfinite(duration) or duration <= 0 or width < 2 or height < 2:
        parser.error("Input must have a valid video duration and size. Check the exported media file.")
    clicks = valid_clicks(json.loads(args.manifest.read_text(encoding="utf-8")), duration, width, height)
    if not clicks:
        parser.error("No click timestamps fall inside this video")
    args.output.mkdir(parents=True, exist_ok=False)
    for click in clicks:
        # A small offset samples the pointer pulse; capture-time PNGs are preferred when available.
        at = min(max(0, duration - 0.05), click["timeMs"] / 1000 + 0.1)
        run("ffmpeg", "-v", "error", "-nostdin", "-ss", f"{at:.3f}", "-i", str(video), "-frames:v", "1", "-threads", "1", str(args.output / f"click-{click['sequence']}.png"))
    groups = windows(clicks, duration, args.padding)
    filters = []
    for i, (start, end, group) in enumerate(groups):
        chain = f"[0:v]trim=start={start:.3f}:end={end:.3f},setpts=PTS-STARTPTS"
        if args.zoom and len(group) == 1:
            cw, ch = max(2, int(width / 1.5) // 2 * 2), max(2, int(height / 1.5) // 2 * 2)
            x = max(0, min(width - cw, int(group[0]["x"] - cw / 2))) // 2 * 2
            y = max(0, min(height - ch, int(group[0]["y"] - ch / 2))) // 2 * 2
            chain += f",crop={cw}:{ch}:{x}:{y},scale={width}:{height}"
        filters.append(chain + f",setsar=1[v{i}]")
    filters.append("".join(f"[v{i}]" for i in range(len(groups))) + f"concat=n={len(groups)}:v=1:a=0[out]")
    run("ffmpeg", "-v", "error", "-nostdin", "-i", str(video), "-filter_complex_threads", "1", "-filter_complex", ";".join(filters), "-map", "[out]", "-an", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(args.output / "highlights.mp4"))
    (args.output / "timeline.json").write_text(json.dumps({"originalDuration": duration, "clips": [{"start": a, "end": b, "clicks": [c["sequence"] for c in group]} for a, b, group in groups]}, indent=2), encoding="utf-8")
    print(f"Exported {len(clicks)} evidence frames and {len(groups)} highlight segments to {args.output}")


if __name__ == "__main__":
    main()
