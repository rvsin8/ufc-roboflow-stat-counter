"""Local video smoke test. No credential, network call, or saved footage."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

import fight
import reel


def check(path):
    clock = fight.frame_clock(path, restricted=True)
    n = len(clock) - 1
    if n < 12:
        raise ValueError("Select an MP4 or MOV with at least 12 frames.")
    step = fight.DEFAULT_STRIDE

    def decode_only(jpeg):
        if not jpeg.startswith(b"\xff\xd8") or not jpeg.endswith(b"\xff\xd9"):
            raise ValueError("Bad sampled image.")
        return []

    samples = fight.video_samples(path, clock, step, decode_only, restricted=True)
    ledger = fight.build(samples, "Decode only")
    if (ledger["sample_count"] != len(range(0, n, step)) or
            ledger["duration"] != clock[-1] or
            any(s["state"] != "unknown" for s in ledger["segments"])):
        raise ValueError("The decode-only timeline does not cover the input.")

    # Synthetic cuts on frame boundaries test the editor's bookmark format.
    # The test makes no predictions and never assigns fight positions.
    cuts = [0, n // 3, 2 * n // 3, n]
    segments = [dict(start=clock[i], end=clock[j], state="unknown", saved=k != 1)
                for k, (i, j) in enumerate(zip(cuts, cuts[1:]))]
    data = dict(duration=clock[-1], segments=segments)
    report = dict(file=path.name, frames=n, seconds=clock[-1],
                  jpeg_samples=ledger["sample_count"], inference=False)
    nominal = clock[-1] / n
    constant = all(abs(t - i * nominal) < 0.00001 for i, t in enumerate(clock))
    with tempfile.TemporaryDirectory() as directory:
        for kind in ("clip", "reel"):
            output = Path(directory) / (kind + ".mp4")
            if kind == "clip":
                fight.clip(path, data, 2, output)
            else:
                reel.render(path, data, output)
            subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-nostdin", "-i",
                            str(output), "-f", "null", "-"], check=True, env=fight.media_env())
            times = fight.frame_clock(output)
            indices = [1] if kind == "clip" else [0, 2]
            target = sum(clock[cuts[i+1]] - clock[cuts[i]] for i in indices)
            frames = sum(cuts[i+1] - cuts[i] for i in indices)
            if constant and len(times) - 1 != frames:
                raise ValueError(f"{kind} has {len(times)-1} frames, expected {frames}.")
            if abs(times[-1] - target) > (0.002 if constant else max(0.05, nominal)):
                raise ValueError(f"{kind} ends at {times[-1]}s, expected {target:.6f}s.")
            report[kind] = dict(frames=len(times)-1, seconds=times[-1],
                                expected_seconds=round(target, 6))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("videos", type=Path, nargs="+")
    args = parser.parse_args()
    try:
        for video in args.videos:
            print(json.dumps(check(video), indent=2))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.error(str(error))
