"""Optional local webcam smoke test for the original Roboflow Inference pipeline."""

import argparse
import os

from fight import WORKSPACE, WORKFLOW


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", required=True, type=int, help="camera index, e.g. 0")
    args = parser.parse_args()
    key = os.getenv("ROBOFLOW_API_KEY")
    if not key:
        parser.error("set ROBOFLOW_API_KEY first")
    try:
        import cv2
        from inference import InferencePipeline
    except ImportError:
        parser.error("install opencv-python and inference in a virtual environment for webcam mode")

    def show(result, video_frame):
        image = result["output_image"]
        cv2.imshow("Workflow Image", getattr(image, "numpy_image", image))
        if cv2.waitKey(1) & 0xFF == ord("q"):
            pipeline.stop()

    pipeline = InferencePipeline.init_with_workflow(
        api_key=key,
        workspace_name=os.getenv("ROBOFLOW_WORKSPACE", WORKSPACE),
        workflow_id=os.getenv("ROBOFLOW_WORKFLOW", WORKFLOW),
        video_reference=args.camera,
        max_fps=30,
        on_prediction=show,
    )
    try:
        pipeline.start()
        pipeline.join()
    finally:
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
