"""Preview a user-selected camera with the configured Roboflow workflow."""

import argparse
import math

if __package__:
    from .fight import CloudConfig
else:
    from fight import CloudConfig


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", required=True, type=int, help="camera index, e.g. 0")
    parser.add_argument("--max-fps", type=float, help="optional maximum inference rate")
    parser.add_argument("--cloud", action="store_true", required=True,
                        help="authorize processing camera frames with Roboflow, which may incur charges")
    args = parser.parse_args(argv)
    if args.camera < 0:
        parser.error("choose a nonnegative camera index")
    if args.max_fps is not None and (not math.isfinite(args.max_fps) or args.max_fps <= 0):
        parser.error("--max-fps must be a positive number")
    try:
        config = CloudConfig.from_env()
    except ValueError as error:
        parser.error(str(error))
    try:
        import cv2
        from inference import InferencePipeline
    except ImportError:
        parser.error("install opencv-python and inference in a virtual environment for webcam mode")

    errors = []

    def show(result, video_frame):
        image = result.get("output_image") if isinstance(result, dict) else None
        if image is None:
            errors.append("the selected workflow needs an output_image output for webcam preview")
            pipeline.stop()
            return
        cv2.imshow("Workflow Image", getattr(image, "numpy_image", image))
        if cv2.waitKey(1) & 0xFF == ord("q"):
            pipeline.stop()

    try:
        pipeline = InferencePipeline.init_with_workflow(
            api_key=config.key,
            workspace_name=config.workspace,
            workflow_id=config.workflow,
            video_reference=args.camera,
            on_prediction=show,
            **({"max_fps": args.max_fps} if args.max_fps is not None else {}),
        )
        pipeline.start()
        pipeline.join()
    except KeyboardInterrupt:
        if "pipeline" in locals():
            pipeline.stop()
    except Exception:
        # Avoid exposing provider credentials from a transport exception.
        errors.append("camera preview failed. Check the camera, credentials and workflow settings.")
    finally:
        cv2.destroyAllWindows()
    if errors:
        parser.error(errors[0])


if __name__ == "__main__":
    main()
