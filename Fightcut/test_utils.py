"""Offline media integration checks for the repository-level Python utilities."""

import csv
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import fight


ROOT = Path(__file__).resolve().parents[1]


def ffmpeg(*args):
    return subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-filter_threads", "1", *args],
        env=fight.media_env(), timeout=30,
    )


def prediction(name, confidence, x):
    return {"class": name, "confidence": confidence, "x": x, "y": 90,
            "width": 60, "height": 110}


def write_predictions(path, frames):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["predictions", "output_image"])
        for boxes in frames:
            row = {"image": {"width": 320, "height": 180}, "predictions": boxes}
            writer.writerow([json.dumps(row), ""])


@unittest.skipUnless((ROOT / "utils.py").is_file(), "run in the full repository for root utility checks")
@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "install FFmpeg to run")
class MediaUtilities(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, os.fspath(ROOT))
        try:
            import utils
        finally:
            sys.path.pop(0)
        cls.utils = utils
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.folder = Path(temp.name)
        cls.source = cls.folder / "black source.mp4"
        cls.variable = cls.folder / "variable rate.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=black:size=320x180:rate=8:duration=2",
               "-c:v", "libx264", "-bf", "0", str(cls.source))
        # Keep frames 0, 2, 3, 5, ... 23. The half-second marks survive but the
        # true inter-frame times alternate between 1/6 and 1/12 of a second.
        ffmpeg("-f", "lavfi", "-i", "testsrc2=size=160x96:rate=12:duration=2",
               "-vf", r"select=not(eq(mod(n\,3)\,1))", "-vsync", "vfr",
               "-c:v", "libx264", "-bf", "0", str(cls.variable))
        cls.csv_path = cls.folder / "predictions.csv"
        standing = prediction("Standing fighter", .92, 90)
        ground = prediction("Ground position", .89, 230)
        referee = prediction("Referee", .99, 160)
        # Eight rows sampled at 4 Hz cover the same two seconds as 16 frames.
        write_predictions(cls.csv_path, [[standing], [standing, referee],
                                          [standing, ground], [standing, ground],
                                          [ground], [ground], [], [referee]])

    def test_extract_every_nth_frame_starting_at_zero(self):
        folder = self.folder / "spaced frames"
        count = self.utils.extract_frames_from_video(
            self.source, folder, frame_prefix="corner", frame_step=3)
        self.assertEqual(count, 6)
        images = list(folder.glob("corner*"))
        self.assertEqual(len(images), count)
        self.assertTrue(all(img.is_file() and img.stat().st_size for img in images))

    def test_extract_by_elapsed_time_on_variable_rate_video(self):
        clock = fight.frame_clock(self.variable)
        self.assertEqual(clock[:4], [0, .166667, .25, .416667])
        self.assertAlmostEqual(clock[-1], 2, places=5)
        folder = self.folder / "time based"
        count = self.utils.extract_frames_at_interval(
            self.variable, folder, interval_seconds=.5, frame_prefix="elapsed")
        self.assertEqual(count, 4)
        self.assertEqual(len(list(folder.glob("elapsed*"))), count)

    def test_annotated_video_uses_csv_timebase_without_extending_the_source(self):
        output = self.folder / "with boxes.mp4"
        self.assertIs(self.utils.create_annotated_video_from_csv(
            self.source, self.csv_path, output, csv_fps=4), True)
        expected = fight.frame_clock(self.source)
        actual = fight.frame_clock(output)
        self.assertEqual(len(actual), len(expected))
        for t, original in zip(actual, expected):
            self.assertAlmostEqual(t, original, places=4)
        # At least one visible annotation must be rendered on the black input.
        raw = ffmpeg("-i", str(output), "-map", "0:v:0", "-pix_fmt", "gray",
                     "-f", "rawvideo", "pipe:1")
        self.assertEqual(len(raw), 320 * 180 * (len(expected)-1))
        self.assertGreater(max(raw), 32)

    def test_annotation_missing_filters_fails_before_render(self):
        output = self.folder / "unsupported.mp4"
        original = subprocess.check_output
        def mocked(args, **kwargs):
            if args == ["ffmpeg", "-hide_banner", "-filters"]:
                return " ... ass V->V Render ASS subtitles\n"
            return original(args, **kwargs)
        with patch("utils.subprocess.check_output", side_effect=mocked):
            with self.assertRaisesRegex(ValueError, "requires libass filters: subtitles"):
                self.utils.create_annotated_video_from_csv(
                    self.source, self.csv_path, output, csv_fps=4)
        self.assertFalse(output.exists())

    def test_conflicting_detections_do_not_double_count_time(self):
        ledger = fight.build(fight.csv_samples(self.csv_path, 4), "test")
        self.assertEqual(
            [(s["state"], s["start"], s["end"]) for s in ledger["segments"]],
            [("standing", 0, .5), ("unknown", .5, 1), ("ground", 1, 1.5),
             ("unknown", 1.5, 2)])

    def test_prediction_rate_and_duration_are_required(self):
        for i, rate in enumerate((None, 0, -1, float("nan"), 8, 2)):
            output = self.folder / f"mismatch-{i}.mp4"
            with self.subTest(rate=rate), self.assertRaises(ValueError):
                self.utils.create_annotated_video_from_csv(
                    self.source, self.csv_path, output, csv_fps=rate)
            self.assertFalse(output.exists())

    def test_invalid_sampling_and_malformed_predictions(self):
        for step in (0, -1):
            with self.subTest(step=step), self.assertRaises(ValueError):
                self.utils.extract_frames_from_video(self.source, self.folder / "invalid", frame_step=step)
        for interval in (0, -1, float("nan")):
            with self.subTest(interval=interval), self.assertRaises(ValueError):
                self.utils.extract_frames_at_interval(
                    self.source, self.folder / "invalid", interval_seconds=interval)
        malformed = self.folder / "malformed.csv"
        malformed.write_text("predictions\nnot-json\n", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.utils.create_annotated_video_from_csv(
                self.source, malformed, self.folder / "invalid.mp4", csv_fps=4)


if __name__ == "__main__":
    unittest.main()
