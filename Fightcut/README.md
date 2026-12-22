# Fightcut

Fightcut helps a producer find and export exchanges from MMA footage. The timeline records one position at a time, with optional red or blue corner control and production notes. A fresh browser opens an empty workspace. Progress, totals, rounds and bookmarks come from your projects.

## Open the studio

From the `Fightcut` folder, run the following command with Python 3.10 or newer.

```sh
python3 studio.py
```

Open [the local studio](http://127.0.0.1:8765/) in a recent browser. The review server needs only the Python standard library. If the port is busy, use `python3 studio.py --port 8766` and open the printed address. Press Control-C to stop the server.

## Start with your footage

1. Select **Choose footage** or drop a file on **Open a fight**. Use **Import video** from Home for subsequent projects. Choose a playable MP4, MOV or WebM, a JSON or CSV timeline, or a video with its matching timeline. H.264 MP4 is a useful fallback if your browser cannot decode the source.
2. A video alone starts with one unlabeled segment. For a timeline CSV, supply `start`, `end` and `state` columns. For Roboflow prediction rows, enter the number of rows per second. If predictions came from every sixth frame of a 30 fps recording, enter 5. Use a timestamped timeline for variable-rate footage.
3. Use **Fight details** to identify the corners and **Add round** to group another recording with the fight. Switch between imported rounds with the controls above the video.
4. The browser stores timelines separately from source media. You can opt to retain media on the device if storage is available. Otherwise, use **Fight library** to reattach the file when you return. Match the start, duration and camera edit. Two files of equal duration can contain different footage.

**Open recorded detections** loads the repository's [prediction CSV](testVideoSwitch.csv) only when requested. Enter a sampling rate to reconstruct its timing. The CSV lacks timestamps and source video. At an assumed 30 rows per second, 675 rows span 22.5 seconds. This is a replay of model output without human reference labels.

Local storage is specific to the browser and site address, including the port. Clearing site data or running out of storage can remove local work. Keep your source files and export timeline JSON before switching devices.

## Review an exchange

- Scrub or zoom the filmstrip. Pause on a transition and choose **Split**. A split clears the old confidence and review status on both resulting segments. **Undo** restores the previous edit.
- Select the position dropdown to apply a label. Open **Selected segment**, **In** or **Out** to refine the boundaries, add a note, identify the controlling corner or mark a review. **Save & play** previews the updated interval. Changing a boundary also changes its neighboring segment.
- **Search footage** finds labels, notes, timecodes and transitions such as `clinch to ground`. Click a position bar to narrow the results. Bookmark exchanges and open **Saved clips** to play them or export a timecoded list.
- Select the octagon symbol to return Home. Review progress counts reviewed segments. Position totals measure elapsed source time, which can include breaks or replays.

## Analyze video on this device

Choose **Analyze video** with the video attached. The browser samples decoded frames locally. Use a shorter clip or a lower sample frequency for large jobs.

- **Find visual cuts** looks for abrupt changes relative to surrounding frames. A camera cut can occur without a change in fighting position. Review the proposed boundaries and label the action yourself.
- **Suggest positions** needs reviewed examples of at least two different positions with their matching footage attached. For example, mark standing and ground exchanges as reviewed, leave some footage unlabeled, then run suggestions. The browser compares color, contrast and edge patterns against those examples. Use footage from a similar camera setup. A different camera or lighting can change the result.

Only untouched, unlabeled intervals are eligible. The scan protects existing labels, reviews, notes, control assignments and bookmarks. Uncertain matches stay unlabeled. Suggestions need human review. A similarity score measures how closely a frame resembles the supplied examples. Its accuracy on new fights is unverified.

**Compare** measures agreement against a fully labeled reference timeline for the same edit. Use an independent reviewer and footage outside the training examples to evaluate suggestions. Save the unedited predictions first. Corrected timelines measure agreement after review. See [evaluation guidance](ENGINE.md#human-benchmark) for position definitions and timing metrics.

## Export video

In **Export**, choose the current clip or bookmark several segments from the same recording for a highlight reel. Supported browsers record locally in real time and choose WebM or MP4 according to encoder support. Keep the tab visible through completion. Encoding speed and frame scheduling can affect the boundaries. Use FFmpeg and ffprobe for precision, long exports or browsers without the necessary recording support.

You can also export timeline JSON for reopening, CSV for a spreadsheet or a video-only CMX 3600 non-drop-frame edit list. Choose the correct frame rate before creating the edit list. Keep the matching source video separately.

For local MP4 rendering, export the full timeline as JSON. Replace the input names below with your source and timeline. Choose a new output filename for each command.

```sh
python3 fight.py clip fight.mp4 timeline.json --segment 2 -o exchange.mp4
python3 reel.py fight.mp4 timeline.json highlights.mp4
python3 fight.py preview fight.mp4 timeline.json
```

Segment numbers begin at one. The reel combines bookmarks in source order and uses source audio when present. Multi-segment reels use the source average frame rate or derive it from decoded presentation times when metadata is missing or invalid. If the resulting rate falls outside 1–240 fps, the renderer rejects it. The optional preview requires FFplay with subtitle support and displays position clocks derived from the timeline.

## Optional Roboflow workflow

The local Python integration is separate from browser analysis. Follow [ENGINE.md](ENGINE.md) to configure `ROBOFLOW_API_KEY`, `ROBOFLOW_WORKSPACE` and `ROBOFLOW_WORKFLOW`. Revoke any previously exposed key. Keep the new key in your local environment. Running `python3 studio.py --cloud` enables an opt-in cloud import. The selected stride and upload limits come from the studio. Sending samples to Roboflow may incur charges.

The offline tests use simulated provider responses. A live hosted workflow and physical camera have not been verified. Use a short authorized recording and confirm the provider's output before relying on cloud analysis.

## Reproduce the checks

Use Python 3.10+, Node 20+, FFmpeg with libx264 and AAC, and ffprobe. Run from the `Fightcut` folder.

```sh
python3 -B -m unittest discover -v
node --test *.test.mjs
python3 demo.py csv testVideoSwitch.csv --fps 30
```

To check your own video, run `python3 check_media.py bout.mp4`. It decodes the recording, samples frames, renders the middle third as a clip, combines the outer thirds as a reel and checks the outputs. It deletes its temporary media and sends no frames to a provider. This verifies media processing only.

Fightcut is an independent project with no UFC affiliation. It reports media time and review annotations. It does not determine official fight statistics, damage, winners or judging scores.
