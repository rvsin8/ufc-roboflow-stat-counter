# Fightcut • Local review and video analysis

Use Python 3.10 or newer. You can review saved predictions and run the CSV converter and evaluator with Python alone. Video analysis and clip export also require recent `ffmpeg` and `ffprobe` executables on your PATH. On a Mac with Homebrew, install both with `brew install ffmpeg`.

## Launch the local studio

1. Extract the whole package. Open Terminal in the folder containing `studio.py` and the `web/` directory.
2. Run `python3 studio.py`. Open [http://127.0.0.1:8765](http://127.0.0.1:8765) directly in your browser.
3. Load a video and a matching timeline. To try predictions without a video, import `testVideoSwitch.csv` at 30 prediction rows per second. The original video is absent from the repository.
4. Export your work before switching devices. Press Control-C in the terminal to stop the local studio.

The server listens only on this computer. Use the exact address it prints. If the default port is taken, pass `--port` with an available port number. Each port has its own browser storage. Keep the web folder limited to assets you intend to serve. Do not expose this development server through a tunnel or proxy.

## Optional Roboflow analysis

Revoke any previously exposed Roboflow key in your account. Set a fresh key only on your machine. These commands run in macOS zsh and keep the value out of shell history. Stop the ordinary server before restarting it.

```sh
read 'ROBOFLOW_WORKSPACE?Workspace slug: '
read 'ROBOFLOW_WORKFLOW?Workflow slug: '
read -rs 'ROBOFLOW_API_KEY?New Roboflow key: '
export ROBOFLOW_WORKSPACE ROBOFLOW_WORKFLOW ROBOFLOW_API_KEY
python3 studio.py --cloud --every 6
```

Once the server has stopped, run `unset ROBOFLOW_API_KEY ROBOFLOW_WORKSPACE ROBOFLOW_WORKFLOW`. Keep the key in your local shell. Never paste it into the browser, source code, a command argument or a committed file.

The CLI, local server and optional camera preview require all three variables for Roboflow analysis. Choose the workspace and workflow slugs from your own deployment. The [hosted workflow](https://docs.roboflow.com/workflows/deploy/deploy-a-workflow) must accept an image input named `image` and return object detections in `predictions`. The server sends sampled JPEG images with an authorization header and disables workflow sinks.

**Running cloud analysis sends frames to Roboflow and may incur charges.** Use authorized footage and a workflow you trust. Start with a short local test. The studio defaults to one request per six decoded frames. Set the stride with `--every`. At 30 frames per second and the default stride, a ten-second clip uses 50 requests and a five-minute clip uses 1,500. Requests run sequentially. Processing can take longer than playback. Previous requests may still be billed if the job fails. The studio accepts one self-contained MP4 or MOV at a time, up to 256 MiB, five minutes, 20,000 frames and nine million pixels per frame. It removes its temporary copy after the job. Cloud handling remains subject to your provider settings.

## Command-line tools

Run these commands in the same folder. Replace the example video and label paths with your own. Each output must be a new filename.

```sh
python3 demo.py --help
python3 fight.py csv testVideoSwitch.csv --fps 30 -o sample.json
python3 fight.py video bout.mp4 --every 6
python3 fight.py video bout.mp4 --every 6 --cloud -o timeline.json
python3 fight.py preview bout.mp4 timeline.json
python3 fight.py clip bout.mp4 timeline.json --segment 2 -o sequence.mp4
python3 fight.py evaluate timeline.json labels.json --tolerance 0.5 -o report.json
python3 -B -m unittest discover -v
```

The first video command checks timing and reports the expected request count without sending frames. Its JSON is a dry-run report. Add `--cloud` to generate a timeline. Set `--every 1` to sample every frame. The CLI accepts other local formats supported by FFmpeg and has no studio duration cap. Use trusted local files. The clip command counts segments from one and re-encodes a selected segment as H.264 with AAC audio when available. Check that the timeline and footage correspond to the same edit. A duration check alone cannot verify that.

Both copies of `demo.py` accept the same subcommands as `fight.py` and display help when invoked without arguments. The optional `preview` command uses FFplay with the subtitles filter to display position timers driven by the timeline. It works offline with either manual or generated labels. Press Q to close the preview.

The optional webcam preview uses `python3 demo_test.py --camera 0 --cloud` with the separate `inference` and `opencv-python` packages, the same three environment variables and an `output_image` workflow output. Select the appropriate camera index and optionally pass `--max-fps` to limit inference. Review the workflow's remote processing and storage settings before activating the camera. Press Q to quit. The main review tool does not need a webcam or either package.

## What the timeline means

- Each video interval begins at a sampled frame's presentation timestamp relative to the first video frame. The assigned state lasts until the next sampled frame or the end of the last frame. There is no wall-clock inference timing in the totals. CSV mode assumes a regular sampling rate. Supply the actual number of prediction rows per second. The original CSV has no timestamps, so 30 rows per second follows the old script's default and needs verification against its video.
- A model may detect several objects. Referees are ignored. The highest score per known state gets one vote. A winning score below 0.50, a lead under 0.10, or no recognized state yields `unknown`. Two states never own the same time interval.
- Matching active neighbors bridge unknown dropouts shorter than 150 ms. A conflicting known state can be bridged only when both neighbors also last at least 150 ms. Explicit breaks are preserved. Bridged time contributes zero to the time-weighted mean confidence. Audit these intervals via the notes or repeat with `--smooth 0`. Scores describe model output and smoothing. They have no measured probability calibration.
- The included 675-row sample yields 0.7 s standing, 5.1 s clinch and 16.7 s ground at 30 rows per second. That covers 22.5 s, including 0.3 s of bridged gaps. These are model predictions. No human reference labels or athlete identities are included.

## Human benchmark

Use the same video edit for both files. Keep model output unchanged. Have independent annotators label the full video with elapsed seconds, agree on ambiguous boundaries and adjudicate disagreements. For unbiased measurements, keep test fights separate from training, smoothing and threshold selection. Review at least 25–50 varied fights for a first pilot. Report the number of bouts, camera cuts, coverage and per-bout errors, including difficult cases. A single fixture cannot establish generalization.

Each JSON timeline uses this shape. This small hand-written example illustrates the format only.

```json
{
  "title": "Practice clip",
  "duration": 7.5,
  "segments": [
    {"start": 0, "end": 3, "state": "standing"},
    {"start": 3, "end": 5.5, "state": "cage"},
    {"start": 5.5, "end": 7.5, "state": "ground", "control": "blue"}
  ]
}
```

Intervals must be contiguous from zero to duration. Use a single phase at each moment. For simultaneous cues, prioritize a visible break or replay (`inactive`), then established back control (`back`), unresolved rapid exchange (`scramble`), settled mat engagement (`ground`), standing fence tie-up (`cage`), open clinch (`clinch`), and upright distance (`standing`). Assign `unknown` to unresolved model intervals. Resolve unknown reference intervals before evaluation. The optional `control` field identifies a controlling corner only when a reviewer can substantiate it. The included workflow output supports only three broad phases. The other labels require human annotations or a suitably trained workflow. A replay tagged as ground contributes to ground time until someone corrects it. The tool measures elapsed footage time and cannot certify official fight-clock totals or judging decisions.

The evaluator counts overlap in seconds. It reports overall time accuracy, per-state F1 and absolute duration error, F1 weighted by reference duration, and unknown prediction time. Unknown predictions count as missed reference time. Changes between two known states must match the same ordered pair within the tolerance, using the earliest available eligible prediction once. The report lists extras, misses and the mean absolute timing error of matches. A null error means no matched transitions. Control labels are outside the score. The offline tests include generated variable-rate footage, a clip export and a simulated Roboflow response. A real hosted workflow, credentials and live camera still require an end-to-end check.
