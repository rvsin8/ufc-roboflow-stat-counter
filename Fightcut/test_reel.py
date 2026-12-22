from pathlib import Path
from fractions import Fraction
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from fight import frame_clock, media_env
from reel import render, output_rate


class TestRate(unittest.TestCase):
    def test_missing_rate_comes_from_decoded_clock(self):
        clock = [i * .12 for i in range(31)]
        for rate in (None, "0/0", "N/A", "10000/1"):
            self.assertEqual(output_rate({"avg_frame_rate": rate}, clock), Fraction(25, 3))
        self.assertEqual(output_rate({"avg_frame_rate": "30000/1001"}, clock), Fraction(30000, 1001))
        with self.assertRaisesRegex(ValueError, "frame rate"):
            output_rate({}, [0, 3, 6])


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
class TestReel(unittest.TestCase):
    def test_reel(self):
        for audio in [False, True]:
            with self.subTest(audio=audio), TemporaryDirectory() as folder:
                src, dst = Path(folder) / 'source.mp4', Path(folder) / 'reel.mp4'
                subprocess.run([
                    'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x96:rate=20:duration=3',
                    *(['-f', 'lavfi', '-i', 'sine=frequency=500:duration=3', '-c:a', 'aac'] if audio else []),
                    '-c:v', 'libx264', str(src)
                ], check=True, env=media_env())
                timeline = dict(duration=3, segments=[
                    dict(start=0, end=.5, state='standing', saved=True),
                    dict(start=.5, end=2, state='ground'),
                    dict(start=2, end=3, state='clinch', saved=True)
                ])
                render(src,timeline,dst)
                self.assertEqual(frame_clock(dst), [i / 20 for i in range(31)])
                self.assertRaises(ValueError, render, src, timeline, dst)
                for s in timeline['segments']:
                    s['saved'] = False
                self.assertRaises(ValueError, render, src, timeline, Path(folder)/'empty.mp4')

    def test_keep_last_frame_at_low_and_fractional_rates(self):
        for rate, duration, first, second, count in [
            ('25/3', 3.6, 1.2, 2.4, 20),
            ('8', 7.0, 2.375, 4.75, 37),
        ]:
            with self.subTest(rate=rate), TemporaryDirectory() as folder:
                src, dst = Path(folder) / 'source.mp4', Path(folder) / 'reel.mp4'
                subprocess.run([
                    'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    f'testsrc2=size=128x96:rate={rate}:duration={duration}',
                    '-c:v', 'libx264', str(src)
                ], check=True, env=media_env())
                render(src, dict(duration=duration, segments=[
                    dict(start=0, end=first, state='standing', saved=True),
                    dict(start=first, end=second, state='clinch'),
                    dict(start=second, end=duration, state='standing', saved=True),
                ]), dst)
                clock = frame_clock(dst)
                self.assertEqual(len(clock) - 1, count)
                self.assertAlmostEqual(clock[-1], first + duration - second, places=5)
