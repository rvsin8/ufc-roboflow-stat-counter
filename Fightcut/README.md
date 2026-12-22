# Fightcut

A local review and editing tool for MMA analysts and producers. It extends [the original Roboflow project](https://github.com/rvsin8/ufc-roboflow-stat-counter) and works from its own folder.

## Try it on a Mac

1. Clone the repository or extract the ZIP. Open the Fightcut folder in Terminal.
2. With Python 3.10 or newer, run `python3 studio.py`. No Python packages are needed for review.
3. Open [the local review screen](http://127.0.0.1:8765/) in a browser. The server stays on this computer. Press Control-C in Terminal to stop it.

Each browser and site address keeps its own edits. Export timeline JSON to move a project. Reattach the matching video from **Fight library** after reopening.

## A 90-second producer demo

1. **Open the example.** Home shows the current fight, review progress and time by position. Select **Round 1** above the preview, then **Resume review**. The Rivers vs Kovac example uses fictional fighters, generated stills and example scores.
2. **Find an exchange.** Select **Search footage** to open the segment list and type `clinch to ground`. The first match starts at 00:42. Bookmark the first and third matches. Open **Saved clips** to play your selections or download the list.
3. **Check the cut.** Select the first match. Use the timeline zoom controls to inspect the 00:42–01:08 interval. The position dropdown applies a label immediately. Select **Selected segment**, **In** or **Out** to adjust timing, add notes or mark the segment as reviewed. To test a new cut, move the playhead inside a segment, choose **Split**, then **Undo**.
4. **Compare labels.** Select the yellow octagonal play symbol or **Home** in the navigation rail. Open **Compare** and choose **Try a sample comparison**. Select a disagreement to jump to the disputed cut. The sample scores only illustrate the controls.
5. **Replay recorded detections.** Open **Fight library** on Home and choose **Test video switch**. You can also access the library and playback speed through **Settings**. Playback reconstructs 675 frames of Roboflow bounding boxes on a grid. The CSV does not include its video. At an assumed 30 rows per second it covers 22.5 seconds. The smoothed estimates are 0.7s standing, 5.1s clinch and 16.7s ground.
6. **Bring in footage.** Choose **Import video** on Home with a local, browser-compatible MP4 and its matching JSON or CSV. Without a timeline the round starts unlabeled. Use authorized footage with the same start point and duration as its labels. Timecodes are elapsed media time. Breaks and replays require review.
7. **Hand off a cut.** Select **Export** on the timeline to save CSV, JSON or a video-only 30 fps CMX 3600 edit list. Check the edit list against the source frame rate before conforming. Bookmarks identify the segments to include in an MP4 reel.

## Render a highlight reel

After bookmarking segments in a single source, export the full timeline as JSON. Use a local video with the same edit. With FFmpeg and ffprobe available, run the command below with the actual filenames.

```sh
python3 reel.py fight.mp4 timeline.json highlights.mp4
```

The output contains the bookmarked sections in chronological order and uses the source audio if present. Each reel uses one source. Multi-segment reels render at the source's average frame rate, or 30 fps if that rate is unavailable or outside 1–240 fps. Keep each camera edit separate. Media export runs on your computer.

## Analyze new video

Read [ENGINE.md](ENGINE.md) for local setup, request limits, API usage, FFmpeg commands and metrics. Never use a previously exposed key. Ask Roboflow to revoke the old credential and use a newly issued one locally. The optional `python3 studio.py --cloud` mode adds an explicit analysis checkbox. Checking it and submitting the form sends sampled frames to Roboflow and may incur usage charges. No credential is bundled. The cloud path was tested with simulated responses. Verify your actual model configuration on a short authorized clip before any demonstration.

## Evaluate a pilot

The initial commercial question is how quickly a producer can find an accurate, usable clip. In a trial, give editors the same retrieval tasks with and without Fightcut in randomized order. Measure time to first correct clip, wrong selections, missed clips and correction time. Ask an independent reviewer to verify the results.

For the model benchmark, reserve 25–50 authorized bouts spanning styles, venues and camera changes. Have two reviewers label them independently, resolve differences, and keep that set outside training and tuning. The imported sample contains no human reference. It cannot establish accuracy or time savings. Review the three broad positions first. Evaluate finer positions only when the model has been trained to predict them.

Each timeline has one state per instant. Red or blue control is a separate annotation. The comparison scores position labels and transitions. It does not determine winners, damage or official scoring. Export predictions before correcting them. Compare against independent human labels in the same time base. The interface can also compare a corrected timeline, which measures reviewer agreement instead of raw model quality.

## Reproduce the checks

```sh
python3 -B -m unittest discover -v
node --test io.test.mjs review.test.mjs
python3 demo.py
```

To check an actual MP4 or MOV locally, run `python3 check_media.py bout.mp4`. The check decodes the video, samples every sixth frame, exports the middle third as a single clip, and joins the outer thirds into a reel. It decodes both outputs and checks their lengths and frame counts for constant-rate sources. All test output video is temporary. This checks media handling only. It never sends frames to Roboflow or measures prediction quality.

Use Python 3.10+, FFmpeg with libx264 and AAC, and Node 20+ for full coverage. The offline suite covers variable-rate timestamps, conflict handling, the original CSV, file parsing, evaluation, clip export, highlight reels, request controls and simulated workflow responses. No UFC footage, customer validation, live credential test or human-labeled benchmark is included.

The font and Lucide icon licenses are in `web/`. The fighter artwork and illustrative stills are original synthetic images. Fightcut is an independent working title with no UFC affiliation.
