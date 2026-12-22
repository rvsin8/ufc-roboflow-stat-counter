"""Build and audit a timecoded fight ledger. Only the 'video --cloud' path uploads frames."""

import argparse
import base64
from collections import defaultdict, deque
import csv
from functools import partial
from itertools import groupby
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, HTTPRedirectHandler, Request

STATES = ("standing", "clinch", "cage", "ground", "back", "scramble", "inactive", "unknown")
WORKSPACE = "visionary-project-a56hi"
WORKFLOW = "production3"


def number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    return value


def state_for(label):
    words = set(re.findall("[a-z]+", label.lower()))
    if "inactive" in words or words.intersection({"break", "replay", "nonaction"}):
        return "inactive"
    if "scramble" in words:
        return "scramble"
    if "back" in words and ("control" in words or len(words) == 1):
        return "back"
    if "cage" in words or "fence" in words:
        return "cage"
    if "clinch" in words:
        return "clinch"
    if words.intersection({"ground", "grounded"}):
        return "ground"
    if "standing" in words:
        return "standing"
    return None


def decide(predictions, threshold=0.5, margin=0.1):
    """Resolve competing detections once per frame. Keep same-class maxima."""
    if isinstance(predictions, dict):
        predictions = predictions.get("predictions")
    if not isinstance(predictions, list):
        raise ValueError("expected a predictions array in the workflow output")
    scores = {}
    for detection in predictions:
        if not isinstance(detection, dict):
            raise ValueError("expected a detection object")
        label = detection.get("class", detection.get("class_name"))
        if not isinstance(label, str):
            raise ValueError("missing class name")
        state = state_for(label)
        if state is None:
            continue
        score = number(detection.get("confidence"), "confidence")
        if not 0 <= score <= 1:
            raise ValueError("confidence outside [0, 1]")
        scores[state] = max(score, scores.get(state, 0))
    if not scores:
        return "unknown", 0.0
    rank = sorted(scores, key=scores.get, reverse=True)
    best = scores[rank[0]]
    if best < threshold or (len(rank) > 1 and best - scores[rank[1]] < margin):
        return "unknown", 0.0
    return rank[0], best


def csv_samples(path, fps):
    if not math.isfinite(fps) or not 0 < fps <= 10000:
        raise ValueError("--fps must be positive and at most 10000")
    csv.field_size_limit(8 * 1024 * 1024)
    with path.open(encoding="utf-8-sig", newline="") as inp:
        rows = csv.DictReader(inp, strict=True)
        if "predictions" not in (rows.fieldnames or []):
            raise ValueError("CSV requires a predictions column")
        for i, row in enumerate(rows):
            try:
                if row["predictions"] is None:
                    raise ValueError("missing predictions")
                evidence = decide(json.loads(row["predictions"]))
            except ValueError as exc:
                raise ValueError(f"invalid CSV data at line {rows.line_num}: {exc}") from exc
            yield i / fps, (i + 1) / fps, *evidence


def build(samples, title, smooth=0.15):
    """Collapse consecutive states, downgrading confidence for bridged flicker."""
    if not math.isfinite(smooth) or smooth < 0:
        raise ValueError("smoothing window must be nonnegative")
    runs = []
    cursor = 0.0
    count = 0
    for state, block in groupby(samples, key=lambda row: row[2]):
        start = cursor
        mass = 0.0
        for t, end, _, confidence in block:
            if t != cursor or not end > t:
                raise ValueError("samples must tile the source in chronological order")
            mass += (end - t) * confidence
            cursor = end
            count += 1
        runs.append([start, cursor, state, mass, 0.0])
    if not runs:
        raise ValueError("no samples found")
    # A short B between two stable A runs is treated as a dropout. Never
    # bridge an explicit break or use an unknown phase as a stable anchor.
    output = []
    for i, (start, end, state, mass, bridged) in enumerate(runs):
        if 0 < i < len(runs) - 1 and end - start < smooth and state != "inactive":
            left, right = runs[i-1], runs[i+1]
            stable = min(left[1]-left[0], right[1]-right[0]) >= smooth
            if (left[2] == right[2] and left[2] not in {"inactive", "unknown"}
                    and (state == "unknown" or stable)):
                state, mass, bridged = left[2], 0.0, end-start
        if output and output[-1][2] == state:
            output[-1][1] = end
            output[-1][3] += mass
            output[-1][4] += bridged
        else:
            output.append([start, end, state, mass, bridged])
    segments = []
    for start, end, state, mass, bridged in output:
        seg = dict(start=round(start, 6), end=round(end, 6), state=state,
                   confidence=round(mass/(end-start), 4))
        if bridged:
            seg["notes"] = f"Smoothed {bridged:.3f}s of brief conflicting or missing detections."
        segments.append(seg)
    return dict(title=title, duration=segments[-1]["end"], segments=segments,
                sample_count=count, smoothing_seconds=smooth)


def media_env():
    return {k: v for k, v in os.environ.items()
            if k.upper() in {"PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "LANG"}}


def input_options(restricted):
    if not restricted:
        return ["-protocol_whitelist", "file,pipe"]
    # Only decode self-contained MP4/MOV uploads. Explicitly disallow
    # external tracks, referenced paths, network protocols and playlists.
    return ["-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
            "-use_absolute_path", "0", "-max_alloc", "100000000",
            "-max_pixels", "9000000", "-threads", "2"]


def frame_clock(video, *, restricted=False):
    """Use decoded presentation timestamps, normalized to the first video frame."""
    if not video.is_file():
        raise ValueError("video must be a local file")
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", *input_options(restricted),
        *(["-read_intervals", "%+#20001"] if restricted else []),
        "-select_streams", "v:0", "-show_frames", "-show_entries",
        "frame=best_effort_timestamp_time,duration_time,pkt_duration_time:stream=duration:frame_side_data=",
        "-of", "json", str(video.resolve())], env=media_env(),
        timeout=120 if restricted else None)
    result = json.loads(raw)
    frames = result.get("frames", [])
    if not frames or any("best_effort_timestamp_time" not in f for f in frames):
        raise ValueError("no usable frame presentation timestamps")
    if restricted and len(frames) > 20000:
        raise ValueError("the local studio accepts up to 20,000 decoded frames")
    pts = [float(f["best_effort_timestamp_time"]) for f in frames]
    clock = [round(p-pts[0], 6) for p in pts]
    tail = frames[-1].get("duration_time") or frames[-1].get("pkt_duration_time")
    if tail and float(tail) > 0:
        end = clock[-1] + float(tail)
    elif result.get("streams") and "duration" in result["streams"][0]:
        end = float(result["streams"][0]["duration"])
    else:
        raise ValueError("last video frame has no duration")
    clock.append(round(end, 6))
    if not all(math.isfinite(t) and t > s for s, t in zip(clock, clock[1:])):
        raise ValueError("non-monotone presentation times or ambiguous video duration")
    if restricted and end > 300.05:
        raise ValueError("the local studio accepts up to five minutes of video")
    return clock


def jpegs(stream):
    buf = bytearray()
    while chunk := stream.read1(65536):
        buf.extend(chunk)
        while (pos := buf.find(b"\xff\xd9")) >= 0:
            if not buf.startswith(b"\xff\xd8"):
                raise ValueError("malformed JPEG frame from ffmpeg")
            yield bytes(buf[:pos+2])
            del buf[:pos+2]
        if len(buf) > 16_000_000:
            raise ValueError("frame too large")
    if buf:
        raise ValueError("truncated JPEG stream")


def video_samples(video, clock, every, predict, *, restricted=False):
    """Match ffprobe presentation order exactly. Do not duplicate/drop VFR frames."""
    if every <= 0:
        raise ValueError("--every must be at least one")
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", *input_options(restricted),
           "-i", str(video.resolve()), "-map", "0:v:0", "-vf",
           f"select=not(mod(n\\,{every})),scale=min(iw\\,1280):-2",
           "-vsync", "0", "-q:v", "3", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1"]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, env=media_env()) as p:
        try:
            frames = jpegs(p.stdout)
            for i in range(0, len(clock)-1, every):
                image = next(frames, None)
                if image is None:
                    raise ValueError("ffmpeg produced fewer frames than ffprobe reported")
                yield clock[i], clock[min(i+every, len(clock)-1)], *decide(predict(image))
            if next(frames, None) is not None or p.wait() != 0:
                raise ValueError("video decode failed or frame count mismatch")
        finally:
            if p.poll() is None:
                p.kill()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request_predictions(jpeg, *, workspace, workflow, key):
    for slug in (workspace, workflow):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", slug):
            raise ValueError("invalid workspace or workflow slug")
    url = f"https://serverless.roboflow.com/infer/workflows/{workspace}/{workflow}"
    payload = {"inputs": {"image": {"type": "base64", "value": base64.b64encode(jpeg).decode()}},
               "disable_sinks": True, "excluded_fields": ["output_image"]}
    request = Request(url, data=json.dumps(payload).encode(), headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=45) as res:
            result = json.loads(res.read(8_000_000))
    except HTTPError as e:
        raise ValueError(f"Roboflow returned HTTP {e.code}. Check access and workflow settings.") from None
    except (URLError, OSError, ValueError):
        raise ValueError("Roboflow request failed. Check connectivity and workflow output.") from None
    try:
        return result["outputs"][0]["predictions"]
    except (KeyError, TypeError, IndexError):
        raise ValueError("workflow must expose an object detection output named predictions") from None


def validated(ledger):
    if not isinstance(ledger, dict) or not isinstance(ledger.get("segments"), list):
        raise ValueError("timeline requires a segments array")
    duration = number(ledger.get("duration"), "duration")
    cursor = 0
    for seg in ledger["segments"]:
        if not isinstance(seg, dict) or seg.get("state") not in STATES:
            raise ValueError(f"invalid state at {cursor}s")
        if number(seg.get("start"), "start") != cursor or number(seg.get("end"), "end") <= cursor:
            raise ValueError(f"gap, overlap or nonpositive interval at {cursor}s")
        cursor = seg["end"]
    if not cursor or duration != cursor:
        raise ValueError("segments must span the full video")
    return ledger


def transitions(segments):
    for lhs, rhs in zip(segments, segments[1:]):
        a, b = lhs["state"], rhs["state"]
        if a != b and "unknown" not in (a, b):
            yield (a, b), rhs["start"]


def evaluate(predicted, reference, tolerance=0.5):
    """Continuous-time overlap and one-to-one ordered transition matches."""
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError("invalid transition tolerance")
    p, r = validated(predicted)["segments"], validated(reference)["segments"]
    if predicted["duration"] != reference["duration"]:
        raise ValueError("timelines must describe the same duration")
    if any(s["state"] == "unknown" for s in r):
        raise ValueError("finish annotating all unknown reference intervals before evaluation")
    totals, truth, correct = defaultdict(float), defaultdict(float), defaultdict(float)
    i = j = 0
    while i < len(p) and j < len(r):
        a, b = p[i], r[j]
        overlap = min(a["end"], b["end"]) - max(a["start"], b["start"])
        x, y = a["state"], b["state"]
        totals[x] += overlap
        truth[y] += overlap
        if x == y:
            correct[x] += overlap
        i += a["end"] <= b["end"]
        j += b["end"] <= a["end"]
    states = {}
    for label in STATES:
        if label == "unknown" or label not in truth.keys() | totals.keys():
            continue
        f1 = 2 * correct[label] / (totals[label] + truth[label])
        states[label] = dict(f1=round(f1, 6), predicted_s=round(totals[label], 6),
                             reference_s=round(truth[label], 6),
                             absolute_error_s=round(abs(totals[label]-truth[label]), 6))
    pts, refs = list(transitions(p)), list(transitions(r))
    queues = defaultdict(deque)
    for pair, t in pts:
        queues[pair].append(t)
    errors = []
    for pair, t in refs:
        candidates = queues[pair]
        while candidates and candidates[0] < t - tolerance:
            candidates.popleft()
        if candidates and candidates[0] <= t + tolerance:
            errors.append(abs(candidates.popleft()-t))
    n = predicted["duration"]
    return dict(duration=n, time_accuracy=round(sum(correct.values())/n, 6),
                unknown_s=round(totals["unknown"], 6), states=states,
                weighted_f1=round(sum(stats["f1"]*truth[k] for k, stats in states.items())/n, 6),
                transitions=dict(tolerance_s=tolerance, matched=len(errors),
                                 missed=len(refs)-len(errors), extra=len(pts)-len(errors),
                                 mean_absolute_error_s=round(statistics.mean(errors), 6) if errors else None))


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def clip(video, ledger, index, output):
    if output.suffix.lower() != ".mp4":
        raise ValueError("choose an .mp4 output")
    if not 1 <= index <= len(validated(ledger)["segments"]):
        raise ValueError("segment number out of range")
    if abs(frame_clock(video)[-1] - ledger["duration"]) > 0.05:
        raise ValueError("video and ledger durations differ by more than 50 ms")
    seg = ledger["segments"][index-1]
    subprocess.run(["ffmpeg", "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file,pipe",
                    "-i", str(video.resolve()), "-ss", str(seg["start"]), "-t", str(seg["end"]-seg["start"]),
                    "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-movflags", "+faststart", str(output.resolve())],
                   check=True, env=media_env())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    csv_cmd = sub.add_parser("csv", help="import one prediction row per sample")
    csv_cmd.add_argument("csv", type=Path)
    csv_cmd.add_argument("--fps", type=float, required=True, help="prediction rows per second")
    video = sub.add_parser("video", help="sample a local video and run the hosted workflow")
    video.add_argument("video", type=Path)
    video.add_argument("--every", type=int, default=6, help="stride in decoded frames (default 6)")
    video.add_argument("--workspace", default=os.getenv("ROBOFLOW_WORKSPACE", WORKSPACE))
    video.add_argument("--workflow", default=os.getenv("ROBOFLOW_WORKFLOW", WORKFLOW))
    video.add_argument("--cloud", action="store_true", help="send sampled frames to Roboflow, may incur charges")
    for cmd in (csv_cmd, video):
        cmd.add_argument("--title", help="display name")
        cmd.add_argument("--smooth", type=float, default=0.15, help="bridge noise shorter than N seconds (0 disables)")
    audit = sub.add_parser("evaluate", help="compare to a fully human-labeled reference")
    audit.add_argument("predicted", type=Path)
    audit.add_argument("reference", type=Path)
    audit.add_argument("--tolerance", type=float, default=0.5)
    cut = sub.add_parser("clip", help="export a selected segment with audio when available")
    cut.add_argument("video", type=Path)
    cut.add_argument("timeline", type=Path)
    cut.add_argument("--segment", required=True, type=int, help="one-based index")
    for cmd in (csv_cmd, video, audit, cut):
        cmd.add_argument("-o", "--output", type=Path, required=cmd is cut, help="new file (JSON defaults to stdout)")
    args = parser.parse_args(argv)
    try:
        if args.output is not None and args.output.exists():
            raise ValueError(f"{args.output} already exists. Choose a new filename.")
        if args.action == "clip":
            clip(args.video, read(args.timeline), args.segment, args.output)
            return
        if args.action == "evaluate":
            data = evaluate(read(args.predicted), read(args.reference), args.tolerance)
        elif args.action == "csv":
            data = build(csv_samples(args.csv, args.fps), args.title or args.csv.stem, args.smooth)
            data.update(source="csv", fps=args.fps)
        else:
            if args.every < 1:
                raise ValueError("--every must be at least one")
            clock = frame_clock(args.video)
            n = len(range(0, len(clock)-1, args.every))
            print(f"{clock[-1]:.3f}s footage, {n} requests to the Roboflow cloud.", file=sys.stderr)
            if not args.cloud:
                raise ValueError("dry run only. To send frames and authorize API usage, add --cloud.")
            key = os.getenv("ROBOFLOW_API_KEY")
            if not key:
                raise ValueError("set ROBOFLOW_API_KEY in your environment first")
            predict = partial(request_predictions, workspace=args.workspace, workflow=args.workflow, key=key)
            samples = video_samples(args.video, clock, args.every, predict)
            data = build(samples, args.title or args.video.stem, args.smooth)
            data.update(source="video", every=args.every, workspace=args.workspace, workflow=args.workflow)
        serialized = json.dumps(data, indent=2, allow_nan=False)
        if args.output:
            with args.output.open("x", encoding="utf-8") as f:
                print(serialized, file=f)
        else:
            print(serialized)
    except (ValueError, OSError, csv.Error, subprocess.CalledProcessError) as e:
        parser.error(str(e))


if __name__ == "__main__":
    main()
