# UFC Roboflow Stat Counter

**Fightcut** turns MMA footage and position detections into a searchable timeline. Select a position to jump to its clips, correct the labels during playback and export bookmarked moments as a highlight reel.

## Run locally

Use Python 3.10 or newer. From the repository root, run the following command.

```sh
python3 Fightcut/studio.py
```

Open [the dashboard](http://127.0.0.1:8765/). Review runs locally with the Python standard library. Press Control-C to stop the server.

- **Fight review** opens an illustrated three-round example with fictional fighters.
- **Detection replay** displays the 675 recorded detections in [the original CSV](testVideoSwitch.csv). At an assumed 30 rows per second, they span 22.5 seconds. The original video is absent.
- **Import footage** opens a browser-compatible video and an optional timeline. With just a video, use Split and Edit segment to label the action. New automatic predictions require separate cloud setup.
- **Export** saves JSON, CSV or a video edit list. To render the bookmarked segments, install FFmpeg and run `python3 Fightcut/reel.py bout.mp4 timeline.json highlights.mp4`.

See the [producer walkthrough](Fightcut/README.md) and [analysis setup](Fightcut/ENGINE.md) for input formats, timing, evaluation, and optional Roboflow analysis. Keep your key in the local environment and rotate any previously exposed key. Cloud analysis transmits samples and may incur charges.

## Verify the build

Install FFmpeg, ffprobe, and Node 20+ for full test coverage.

```sh
cd Fightcut
python3 -B -m unittest discover -v
node --test io.test.mjs
```

The original [OpenCV preview](demo.py), [webcam example](demo_test.py) and [utilities](utils.py) remain available. The previews require `opencv-python`, `inference`, a new `ROBOFLOW_API_KEY` and compatible workflow access. The historical timer uses processing time. Use Fightcut for elapsed video time.

This independent project measures observed positions. It does not determine official fight statistics, fight results, or judging scores. No broadcast footage is included.
