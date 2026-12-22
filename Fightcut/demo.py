"""Offline preview by default. Pass 'video file.mp4 --cloud' for fresh analysis."""

from pathlib import Path
import sys

from fight import main


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        fixture = Path(__file__).with_name("testVideoSwitch.csv")
        args = ["csv", str(fixture), "--fps", "30"]
    main(args)
