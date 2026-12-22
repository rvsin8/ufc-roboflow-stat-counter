"""Build a chronological MP4 from a single source's bookmarked intervals."""
import argparse
from fractions import Fraction
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from fight import clip, frame_clock, media_env, read, validated


def render(video, timeline, destination):
    validated(timeline)
    if destination.exists() or destination.suffix.lower() != '.mp4':
        raise ValueError('Choose a new .mp4 destination.')
    selected = [s for s in timeline['segments'] if s.get('saved') is True]
    if not selected:
        raise ValueError('Bookmark at least one segment before exporting your timeline.')
    if len(selected) == 1:
        return clip(video, timeline, timeline['segments'].index(selected[0])+1, destination)
    clock = frame_clock(video)
    if abs(clock[-1] - timeline['duration']) > 0.05:
        raise ValueError('Video and timeline durations differ by more than 50 ms.')
    streams = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file,pipe',
        '-show_entries', 'stream=codec_type,avg_frame_rate', '-of', 'json', str(video.resolve())
    ], env=media_env()))['streams']
    audio = any(s['codec_type'] == 'audio' for s in streams)
    # concat can lose the nominal frame rate. Without it, the MP4 muxer can
    # assign the final frame zero duration and players discard that frame.
    source = next(s for s in streams if s['codec_type'] == 'video')
    rate = output_rate(source, clock)
    # Local temporary file avoids OS command-line length limits for long selects.
    filters, nodes = [], []
    for i, s in enumerate(selected):
        interval = f"start={s['start']:.6f}:end={s['end']:.6f}"
        filters.append(f"[0:v:0]trim={interval},setpts=PTS-STARTPTS[v{i}]")
        nodes.append(f"[v{i}]")
        if audio:
            filters.append(f"[0:a:0]atrim={interval},asetpts=PTS-STARTPTS[a{i}]")
            nodes.append(f"[a{i}]")
    filters.append(''.join(nodes) + f'concat=n={len(selected)}:v=1:a={int(audio)}[v]' + ('[a]' if audio else ''))
    with TemporaryDirectory(prefix='fightcut-reel-') as temp:
        script = Path(temp) / 'selects.txt'
        script.write_text(';\n'.join(filters), encoding='utf-8')
        subprocess.run([
            'ffmpeg', '-nostdin', '-v', 'error', '-n', '-protocol_whitelist', 'file,pipe',
            '-i', str(video.resolve()), '-filter_complex_script', str(script), '-map', '[v]',
            *(['-map', '[a]', '-c:a', 'aac'] if audio else []),
            '-r', str(rate), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(destination.resolve())
        ], check=True, env=media_env())


def output_rate(source, clock):
    """When stream metadata is missing, derive cadence from decoded presentation times."""
    try:
        rate = Fraction(source.get('avg_frame_rate', '0/0'))
    except (ValueError, ZeroDivisionError, TypeError):
        rate = 0
    if not 1 <= rate <= 240:
        rate = (Fraction(len(clock)-1) / Fraction(str(clock[-1]))).limit_denominator(100_000)
    if not 1 <= rate <= 240:
        raise ValueError('The measured frame rate is outside the supported 1–240 fps range.')
    return rate


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('timeline', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    try:
        render(args.video, read(args.timeline), args.destination)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
