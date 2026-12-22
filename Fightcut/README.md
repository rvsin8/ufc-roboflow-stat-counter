# Fightcut

A local review and editing tool for MMA analysts and producers. It extends [the original Roboflow project](https://github.com/rvsin8/ufc-roboflow-stat-counter) and works from its own folder.

## Try it on a Mac

1. Clone the repository or extract the ZIP. Open the Fightcut folder in Terminal.
2. With Python 3.10 or newer, run `python3 studio.py`. No Python packages are needed for review.
3. Open [the local review screen](http://127.0.0.1:8765/) in a browser. The server stays on this computer. Press Control-C in Terminal to stop it.

Each browser and site address keeps its own edits. Export timeline JSON to move a project. Reattach the matching video from Fight library after reopening.

## A 90-second producer demo

- **Start on the dashboard.** Select a position to jump to matching clips. Choose the round number to cycle through the demo rounds. Use Home or Escape to return to the dashboard. The up and down arrows move through the menu and Enter opens the selected item.
- **Find the story.** The opening project uses fictional fighters, generated stills and example scores. Choose Fight review and search for `clinch to ground` in Round 1. Select the first result to jump to 00:42. Bookmark the first and third results. Open Saved clips to play the selections or download the list.
- **Check a call.** In Compare, try the sample comparison. Select a disagreement to jump to a disputed cut. Use Split, Edit segment and Undo. The example scores only illustrate the controls.
- **Show the data.** Select Detection replay on the dashboard. The 675 bounding-box frames are the original Roboflow detections. Playback reconstructs coordinates on a grid. This CSV does not include its video. At an assumed 30 rows per second it covers 22.5 seconds. The smoothed estimates are 0.7s standing, 5.1s clinch and 16.7s ground.
- **Bring in footage.** Choose Import footage with a local, browser-compatible MP4 and its matching JSON or CSV. Without a timeline the round starts unlabeled. Use a clip with an authorized source and the same start point and duration as its labels. Timecodes are elapsed media time. Breaks and replays require review.
- **Hand off a cut.** Export a timeline in CSV or JSON or create a video-only 30 fps CMX 3600 edit list for a compatible editing system. Check the edit list against the source frame rate before conforming. Bookmarks identify the segments to include in an MP4 reel.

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
node --test io.test.mjs
python3 demo.py
```

To check an actual MP4 or MOV locally, run `python3 check_media.py bout.mp4`. The check decodes the video, samples every sixth frame, exports the middle third as a single clip, and joins the outer thirds into a reel. It decodes both outputs and checks their lengths and frame counts for constant-rate sources. All test output video is temporary. This checks media handling only. It never sends frames to Roboflow or measures prediction quality.

Use Python 3.10+, FFmpeg with libx264 and AAC, and Node 20+ for full coverage. The offline suite covers variable-rate timestamps, conflict handling, the original CSV, file parsing, evaluation, clip export, highlight reels, request controls and simulated workflow responses. No UFC footage, customer validation, live credential test or human-labeled benchmark is included.

The font and Lucide icon licenses are in `web/`. The fighter artwork and illustrative stills are original synthetic images. Fightcut is an independent working title with no UFC affiliation.
