"""Extract local frames and annotate video with time-aligned prediction rows."""

import argparse
import csv
import json
import math
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from Fightcut import fight


def _extract(video_path, output_folder, frame_prefix, select):
    video = Path(video_path).resolve()
    folder = Path(output_folder).resolve()
    if not video.is_file():
        raise ValueError("select a local video")
    if not re.fullmatch(r"[\w.-]+", frame_prefix):
        raise ValueError("choose a file prefix with letters, digits, dots, underscores or hyphens")
    folder.mkdir(exist_ok=True, parents=True)
    if any(folder.glob(frame_prefix + "_*.jpg")):
        raise ValueError("choose an unused prefix or output folder")
    subprocess.run([
        "ffmpeg", "-nostdin", "-n", "-v", "error", "-xerror", *fight.input_options(False),
        "-i", str(video), "-map", "0:v:0", "-vf", "setpts=PTS-STARTPTS,select=" + select,
        "-fps_mode", "vfr", "-q:v", "2", "-start_number", "0", frame_prefix + "_%06d.jpg",
    ], cwd=folder, check=True, env=fight.media_env())
    return sum(1 for _ in folder.glob(frame_prefix + "_*.jpg"))


def extract_frames_from_video(video_path, output_folder="data", frame_prefix="frame", frame_step=5):
    """Save every Nth decoded frame, including the first."""
    if not isinstance(frame_step, int) or frame_step < 1:
        raise ValueError("frame step must be a positive integer")
    return _extract(video_path, output_folder, frame_prefix, f"'not(mod(n,{frame_step}))'")


def extract_frames_at_interval(video_path, output_folder="data", interval_seconds=1.0, frame_prefix="frame"):
    """Save the first available frame in each interval, using source timestamps."""
    step = fight.number(interval_seconds, "interval")
    if step <= 0:
        raise ValueError("interval must be positive")
    select = f"'isnan(prev_selected_t)+gt(floor(t/{step}+1e-7),floor(prev_selected_t/{step}+1e-7))'"
    return _extract(video_path, output_folder, frame_prefix, select)


def draw_time_stats_overlay(frame, time_stats, frame_count, fps):
    """Compatibility helper for callers with an OpenCV frame in memory."""
    import cv2

    if not math.isfinite(fps) or fps <= 0:
        raise ValueError("supply the frame rate for this source")
    lines = [f"Time {frame_count / fps:.1f}s"]
    lines.extend(f"{state.title()} {secs:.1f}s" for state, secs in time_stats.items())
    height, width = frame.shape[:2]
    font = cv2.FONT_HERSHEY_SIMPLEX
    widest = max(cv2.getTextSize(line, font, 1, 1)[0][0] for line in lines)
    scale = min(width * .38 / widest, height / (45 * len(lines)))
    gap = max(1, round(34 * scale))
    x = max(0, int(width - widest * scale - gap))
    layer = frame.copy()
    cv2.rectangle(layer, (x, 0), (width, gap * (len(lines) + 1)), (0, 0, 0), -1)
    cv2.addWeighted(layer, .7, frame, .3, 0, frame)
    for i, text in enumerate(lines, 1):
        cv2.putText(frame, text, (x + gap // 2, gap * i), font, scale,
                    (255, 255, 255), max(1, round(scale * 2)), cv2.LINE_AA)


def _time(t):
    minutes, rest = divmod(round(t * 100), 6000)
    return f"{minutes // 60}:{minutes % 60:02}:{rest // 100:02}.{rest % 100:02}"


def _boxes(path, rate, width, height):
    """Create ASS drawings from raw box evidence, independent of smoothed position totals."""
    size = max(10, round(height * .032))
    stroke = max(1, round(height * .003))
    yield f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,{size},&H005AF5EC,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,7,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    with path.open(encoding="utf-8-sig", newline="") as source:
        for i, row in enumerate(csv.DictReader(source, strict=True)):
            frame = json.loads(row["predictions"])
            boxes = frame if isinstance(frame, list) else frame["predictions"]
            image = {} if isinstance(frame, list) else frame.get("image") or {}
            w = fight.number(image.get("width", width), "image width")
            h = fight.number(image.get("height", height), "image height")
            if min(w, h) <= 0:
                raise ValueError("invalid prediction image dimensions")
            prefix = f"Dialogue: 0,{_time(i/rate)},{_time((i+1)/rate)},Default,,0,0,0,,"
            for box in boxes:
                fields = ("x", "y", "width", "height")
                if not all(key in box for key in fields):
                    continue
                x, y, bw, bh = (fight.number(box[key], key) for key in fields)
                left = max(0, round((x - bw / 2) * width / w))
                top = max(0, round((y - bh / 2) * height / h))
                right = min(width, round((x + bw / 2) * width / w))
                bottom = min(height, round((y + bh / 2) * height / h))
                a, b = right - left, bottom - top
                if min(a, b) <= 2 * stroke:
                    continue
                # Draw a hollow box using opposite winding for the inner path.
                yield (prefix + rf"{{\pos({left},{top})\an7\bord0\p1}}"
                       f"m 0 0 l {a} 0 {a} {b} 0 {b} "
                       f"m {stroke} {stroke} l {stroke} {b-stroke} {a-stroke} {b-stroke} {a-stroke} {stroke}\n")
                name = str(box.get("class", box.get("class_name", "")))
                label = re.sub(r"[^\w .-]", "", name)[:50]
                if isinstance(box.get("confidence"), (float, int)):
                    label += f" {box['confidence']:.0%}"
                yield prefix + rf"{{\pos({left},{max(0,top-size)})\an7}}" + label + "\n"


def require_annotation_filters():
    """Fail before rendering when the local FFmpeg lacks libass filters."""
    listing = subprocess.check_output(
        ["ffmpeg", "-hide_banner", "-filters"], env=fight.media_env(),
        stderr=subprocess.STDOUT, text=True, timeout=15)
    available = set()
    for line in listing.splitlines():
        fields = line.split()
        if len(fields) >= 3 and len(fields[0]) == 3 and "->" in fields[2]:
            available.add(fields[1])
    missing = {"ass", "subtitles"} - available
    if missing:
        raise ValueError("FFmpeg annotation requires libass filters: "
                         + ", ".join(sorted(missing)))


def create_annotated_video_from_csv(video_path, csv_path, output_path="annotated_video.mp4", csv_fps=None):
    """Burn raw boxes and the same single-position timeline as the review app into an MP4."""
    video, rows, output = (Path(p).resolve() for p in (video_path, csv_path, output_path))
    if csv_fps is None:
        raise ValueError("supply prediction rows per second with --fps")
    if output.suffix.lower() != ".mp4" or output.exists():
        raise ValueError("choose a new .mp4 output")
    data = fight.build(fight.csv_samples(rows, csv_fps), rows.stem)
    if abs(fight.frame_clock(video)[-1] - data["duration"]) > .05:
        raise ValueError("video and CSV durations differ by more than 50 ms, check --fps")
    require_annotation_filters()
    stream = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", *fight.input_options(False), "-select_streams", "v:0",
        "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", str(video)
    ], env=fight.media_env()))["streams"][0]
    w, h = stream["width"], stream["height"]
    if any(d.get("rotation", 0) % 180 for d in stream.get("side_data_list", [])):
        w, h = h, w
    with TemporaryDirectory(prefix="fightcut-annotations-") as tmp:
        with Path(tmp, "clocks.srt").open("w", encoding="utf-8") as out:
            out.writelines(fight.timer_subtitles(data))
        with Path(tmp, "boxes.ass").open("w", encoding="utf-8") as out:
            out.writelines(_boxes(rows, csv_fps, w, h))
        subprocess.run([
            "ffmpeg", "-nostdin", "-n", "-v", "error", "-xerror", *fight.input_options(False),
            "-i", str(video), "-map", "0:v:0", "-map", "0:a:0?", "-vf",
            "ass=boxes.ass,subtitles=clocks.srt",
            "-fps_mode", "passthrough", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-movflags", "+faststart", str(output),
        ], cwd=tmp, env=fight.media_env(), check=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    frames = commands.add_parser("extract", help="save selected frames to a folder")
    frames.add_argument("video", type=Path)
    frames.add_argument("folder", type=Path)
    frames.add_argument("--prefix", default="frame")
    mode = frames.add_mutually_exclusive_group(required=True)
    mode.add_argument("--every", type=int, help="save every Nth frame")
    mode.add_argument("--interval", type=float, help="seconds between samples")
    annotate = commands.add_parser("annotate", help="overlay detection boxes and position clocks")
    annotate.add_argument("video", type=Path)
    annotate.add_argument("predictions", type=Path)
    annotate.add_argument("output", type=Path)
    annotate.add_argument("--fps", type=float, required=True, help="prediction rows per second")
    args = parser.parse_args()
    try:
        if args.command == "annotate":
            create_annotated_video_from_csv(args.video, args.predictions, args.output, args.fps)
            print(args.output)
        else:
            if args.every is not None:
                count = extract_frames_from_video(args.video, args.folder, args.prefix, args.every)
            else:
                count = extract_frames_at_interval(args.video, args.folder, args.interval, args.prefix)
            print(f"Saved {count} frames to {args.folder}")
    except (csv.Error, ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
