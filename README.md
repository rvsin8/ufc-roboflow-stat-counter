# UFC Roboflow Stat Counter

**Fightcut** turns MMA footage and position labels into a searchable timeline. Review an exchange, correct its boundaries, bookmark it and export a clip or highlight reel. A fresh browser opens with **Open a fight**. You supply the footage, rounds and labels.

## Run locally

From the repository root, use Python 3.10 or newer.

```sh
python3 Fightcut/studio.py
```

Open [Fightcut](http://127.0.0.1:8765/) in a recent browser. The review server uses the Python standard library. Press Control-C to stop it. For a different loopback port, pass `--port` and use the address printed in Terminal.

## Review a fight

1. Select **Choose footage** or drop a browser-compatible video, a CSV or JSON timeline, or both. A video on its own starts unlabeled. To inspect the [recorded detections](Fightcut/testVideoSwitch.csv) separately, choose **Open recorded detections** and enter the prediction rows per second. The original video is unavailable.
2. Enter corner names in **Fight details**. Use **Add round** for another recording of the same fight. Home shows review progress and time by position for the active timeline.
3. In the editor, scrub the filmstrip, choose **Split** and assign positions. Open **Selected segment** to adjust the cut and choose **Save & play**. Search for a note or transition such as `clinch to ground`.
4. Choose **Analyze video** to find visual cuts or suggest positions locally. Suggestions need attached footage with at least two distinct positions you have reviewed. The browser compares frames with your examples and leaves uncertain frames unlabeled. Check each suggestion. Accuracy on unseen fights has not been established.
5. Bookmark exchanges. **Export** offers timeline JSON, CSV, a non-drop-frame edit list at your selected frame rate and, in supported browsers, a real-time clip or reel in WebM or MP4. For precise MP4 cuts, use the [FFmpeg workflow](Fightcut/README.md#export-video).

Timelines are browser-local. Retaining source media in the browser is optional. Keep the original files and export JSON for backup.

## Extract frames and annotate footage

Run these commands from the repository root with FFmpeg and ffprobe installed. The annotation command uses FFmpeg's ASS and subtitles filters. Supply your own filenames and replace the example sampling rate with the number of prediction rows per second. The CSV and video must cover the same edit. Choose unused output paths.

```sh
python3 utils.py extract fight.mp4 images --every 6
python3 utils.py extract fight.mp4 samples --interval 0.5
python3 utils.py annotate fight.mp4 predictions.csv annotated.mp4 --fps 5
```

Boxes show raw detection evidence. The position clocks resolve competing detections to a single state per interval. The separate in-memory OpenCV helper requires `opencv-python`.

## Optional Roboflow analysis

Browser analysis works without credentials. The separate local Python integration requires a fresh API key, workspace and workflow in your environment. Cloud analysis sends sampled frames to Roboflow and may incur charges. The integration has been exercised with simulated responses. Live inference and camera capture remain unverified. See the [setup and limits](Fightcut/ENGINE.md).

## Verify the build

Use FFmpeg with ffprobe and Node 20+ for the full offline suite.

```sh
cd Fightcut
python3 -B -m unittest discover -v
node --test *.test.mjs
```

For hands-on checks, see the [producer walkthrough](Fightcut/README.md). Both `demo.py` entry points list available commands when run without arguments. The optional camera preview requires explicit camera selection and cloud authorization.

Fightcut measures elapsed footage time. Replays and breaks may appear in the source. This independent project has no UFC affiliation and provides no official fight statistics or judging scores. No broadcast footage is bundled.
