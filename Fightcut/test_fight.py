"""Offline tests, including variable-rate decode and a mocked cloud workflow."""

from contextlib import redirect_stdout, redirect_stderr
import csv
from io import StringIO
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, patch

import fight


def detections(*pairs):
    return {"predictions": [{"class": label, "confidence": score} for label, score in pairs]}


def ledger(*intervals):
    start = 0
    parts = []
    for state, end in intervals:
        parts.append(dict(state=state, start=start, end=end))
        start = end
    return {"duration": start, "segments": parts}


class TestStates(unittest.TestCase):
    def test_unknown(self):
        for batch in ([], [("Referee", 0.99)], [("Ground Position", 0.49)],
                      [("Standing fighter", 0.86), ("Clinch Position", 0.83)]):
            self.assertEqual(fight.decide(detections(*batch)), ("unknown", 0))

    def test_exclusive(self):
        p = detections(("Standing fighter", 0.66), ("Standing fighter", 0.68),
                       ("Ground Position", 0.95), ("Referee", 1.0))
        self.assertEqual(fight.decide(p), ("ground", 0.95))
        self.assertEqual(fight.decide(detections(("Cage Clinch", 0.8))), ("cage", 0.8))
        self.assertEqual(fight.decide(detections(("Back control", 0.7))), ("back", 0.7))

    def test_short_dropout(self):
        data = [(0, 1, "standing", 1), (1, 1.1, "unknown", 0), (1.1, 2, "standing", 1)]
        result = fight.build(data, "example")
        self.assertEqual(len(result["segments"]), 1)
        self.assertEqual(result["segments"][0]["confidence"], 0.95)
        self.assertEqual(len(fight.build(data, "test", 0)["segments"]), 3)

    def test_short_break_preserved(self):
        data = [(0, 1, "ground", 1), (1, 1.1, "inactive", 1), (1.1, 2, "ground", 1)]
        self.assertEqual(len(fight.build(data, "test")["segments"]), 3)

    def test_invalid(self):
        for raw in (None, {}, [{"class": "standing", "confidence": float("nan")}]):
            with self.assertRaises(ValueError):
                fight.decide(raw)
        with self.assertRaises(ValueError):
            fight.build([], "test")
        with self.assertRaises(ValueError):
            fight.build([(0, 1, "ground", 1), (1.1, 2, "standing", 1)], "test")

    def test_csv(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "demo.csv"
            with path.open("w", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["predictions", "output_image"])
                for label in ("Standing fighter", "Ground Position", "Ground Position"):
                    writer.writerow([json.dumps(detections((label, 0.9))), "<deducted_image>"])
            data = StringIO()
            with redirect_stdout(data):
                fight.main(["csv", str(path), "--fps", "2"])
            obj = json.loads(data.getvalue())
            self.assertEqual(obj["duration"], 1.5)
            self.assertEqual(obj["segments"][1]["start"], 0.5)
            for fps in (float("nan"), 0, -1):
                with self.assertRaises(ValueError):
                    list(fight.csv_samples(path, fps))

    @unittest.skipUnless(Path(__file__).with_name("testVideoSwitch.csv").exists(), "repo fixture unavailable")
    def test_original_fixture(self):
        data = fight.build(fight.csv_samples(Path(__file__).with_name("testVideoSwitch.csv"), 30), "fixture")
        self.assertEqual(data["sample_count"], 675)
        self.assertEqual(data["duration"], 22.5)
        self.assertEqual([(s["state"], s["end"]) for s in data["segments"]],
                         [("standing", 0.7), ("clinch", 5.8), ("ground", 22.5)])


class TestAudit(unittest.TestCase):
    def test_transition_error(self):
        predicted = ledger(("standing", 1.4), ("ground", 3))
        truth = ledger(("standing", 1.0), ("ground", 3))
        result = fight.evaluate(predicted, truth)
        self.assertAlmostEqual(result["time_accuracy"], 2.6/3, places=6)
        self.assertAlmostEqual(result["states"]["ground"]["f1"], 3.2/3.6, places=6)
        self.assertEqual(result["states"]["standing"]["absolute_error_s"], 0.4)
        self.assertEqual(result["transitions"]["mean_absolute_error_s"], 0.4)
        self.assertEqual(fight.evaluate(predicted, truth, 0.3)["transitions"]["missed"], 1)

    def test_unknown_predictions_count_as_misses(self):
        result = fight.evaluate(ledger(("unknown", 3)), ledger(("standing", 3)))
        self.assertEqual(result["weighted_f1"], 0)
        self.assertEqual(result["unknown_s"], 3)
        self.assertIsNone(result["transitions"]["mean_absolute_error_s"])

    def test_reference_must_cover_same_time(self):
        for other in (ledger(("ground", 1.5)), ledger(("unknown", 1)),
                      {"duration": 1, "segments": [{"start": 0.1, "end": 1, "state": "ground"}]}):
            with self.assertRaises(ValueError):
                fight.evaluate(ledger(("standing", 1)), other)

    def test_transition_one_to_one(self):
        predicted = ledger(("standing", 1), ("ground", 2))
        truth = ledger(("standing", 0.8), ("ground", 1), ("standing", 1.2), ("ground", 2))
        result = fight.evaluate(predicted, truth)
        self.assertEqual(result["transitions"]["matched"], 1)
        self.assertEqual(result["transitions"]["missed"], 2)


class TestWorkflow(unittest.TestCase):
    def test_cloud_configuration_is_explicit_and_redacted(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "ROBOFLOW_WORKSPACE.*ROBOFLOW_WORKFLOW.*ROBOFLOW_API_KEY"):
                fight.CloudConfig.from_env()
            os.environ.update(ROBOFLOW_API_KEY="fake-key", ROBOFLOW_WORKSPACE="qa-team")
            with self.assertRaisesRegex(ValueError, "ROBOFLOW_WORKFLOW"):
                fight.CloudConfig.from_env()
            os.environ["ROBOFLOW_WORKFLOW"] = "qa-workflow"
            config = fight.CloudConfig.from_env()
            self.assertEqual(config.workspace, "qa-team")
            self.assertNotIn("fake-key", repr(config))
            self.assertEqual(fight.media_env(), {})
            for key, invalid in (("ROBOFLOW_WORKSPACE", "https://example.com"),
                                 ("ROBOFLOW_WORKFLOW", "../other"),
                                 ("ROBOFLOW_API_KEY", "invalid\nkey")):
                with patch.dict(os.environ, {key: invalid}), self.assertRaises(ValueError):
                    fight.CloudConfig.from_env()

    def test_no_implicit_demo_or_network_on_empty_input(self):
        out = StringIO()
        with patch("fight.build_opener") as opener, redirect_stdout(out), self.assertRaises(SystemExit) as exit_:
            fight.main([])
        self.assertEqual(exit_.exception.code, 0)
        self.assertIn("usage:", out.getvalue())
        opener.assert_not_called()

    def test_camera_requires_explicit_source_and_cloud_option(self):
        import demo_test
        cv, provider = MagicMock(), MagicMock()
        initialize = provider.InferencePipeline.init_with_workflow
        with patch.dict(sys.modules, cv2=cv, inference=provider), patch.dict(
                os.environ, ROBOFLOW_API_KEY="fake-key", ROBOFLOW_WORKSPACE="qa-team",
                ROBOFLOW_WORKFLOW="qa-flow"), redirect_stderr(StringIO()):
            for args in ([], ["--camera", "2"], ["--cloud"], ["--cloud", "--camera", "-1"]):
                with self.assertRaises(SystemExit):
                    demo_test.main(args)
            initialize.assert_not_called()
            demo_test.main(["--camera", "2", "--max-fps", "13.5", "--cloud"])
            options = initialize.call_args.kwargs
            self.assertEqual(options["workspace_name"], "qa-team")
            self.assertEqual(options["workflow_id"], "qa-flow")
            self.assertEqual(options["video_reference"], 2)
            self.assertEqual(options["max_fps"], 13.5)
            initialize.return_value.start.assert_called_once_with()
            initialize.return_value.join.assert_called_once_with()
            cv.destroyAllWindows.assert_called_once_with()

    def test_timer_preview_uses_media_time(self):
        result = list(fight.timer_subtitles(ledger(("standing", 0.25), ("clinch", 0.5), ("standing", 0.9))))
        self.assertIn("00:00:00,200 --> 00:00:00,250", result[2])
        self.assertIn("00:00:00,250 --> 00:00:00,350", result[3])
        self.assertIn("00:00:00,800 --> 00:00:00,900", result[-1])
        self.assertIn("Standing 0.6s", result[-1])

    @patch("fight.build_opener")
    def test_no_key_in_url(self, opener):
        prediction = detections(("ground", 0.9))
        response = opener.return_value.open.return_value.__enter__.return_value
        response.read.return_value = json.dumps({"outputs": [{"predictions": prediction}]}).encode()
        data = fight.request_predictions(b"jpeg", workspace="test", workflow="demo", key="fake-key")
        req = opener.return_value.open.call_args.args[0]
        self.assertNotIn("fake-key", req.full_url)
        self.assertNotIn(b"fake-key", req.data)
        self.assertEqual(req.get_header("Authorization"), "Bearer fake-key")
        self.assertTrue(json.loads(req.data)["disable_sinks"])
        self.assertEqual(data, prediction)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "install FFmpeg to run")
    def test_vfr_video_and_clip(self):
        with TemporaryDirectory() as d:
            video = Path(d) / "variable.mp4"
            output = Path(d) / "timeline.json"
            cut = Path(d) / "cut.mp4"
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=10:duration=1",
                "-vf", "select=not(eq(n\\,1)+eq(n\\,2))", "-vsync", "vfr", "-c:v", "libx264",
                "-bf", "0", str(video)], check=True, env=fight.media_env())
            clock = fight.frame_clock(video)
            self.assertEqual(clock[:3], [0.0, 0.3, 0.4])
            sequence = [detections(("standing", 1))] + [detections(("ground", 1))]*3
            with patch.dict(os.environ, ROBOFLOW_API_KEY="fake-key", ROBOFLOW_WORKSPACE="qa-team",
                            ROBOFLOW_WORKFLOW="qa-workflow"), patch(
                    "fight.request_predictions", side_effect=sequence) as mock, redirect_stderr(StringIO()):
                out = StringIO()
                with redirect_stdout(out):
                    fight.main(["video", str(video)])
                self.assertEqual(json.loads(out.getvalue())["requests_sent"], 0)
                mock.assert_not_called()
                fight.main(["video", str(video), "--cloud", "--every", "2", "-o", str(output)])
                self.assertEqual(mock.call_count, 4)
                self.assertTrue(mock.call_args.args[0].startswith(b"\xff\xd8"))
            data = fight.read(output)
            self.assertEqual(data["segments"][0]["end"], 0.4)
            self.assertEqual(data["duration"], 1.0)
            self.assertNotIn("fake-key", output.read_text())
            fight.main(["clip", str(video), str(output), "--segment", "2", "-o", str(cut)])
            self.assertAlmostEqual(fight.frame_clock(cut)[-1], 0.6, places=4)


if __name__ == "__main__":
    unittest.main()
