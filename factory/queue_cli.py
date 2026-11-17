"""Inspect and operate the independent frame factory."""
import argparse
import json
from pathlib import Path
import sys

from .provider import OpenAIImageProvider
from .queue import Queue


def make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="Initialize the held frame plan")
    status = commands.add_parser("status", help="Inspect the persisted queue")
    status.add_argument("--full", action="store_true")
    commands.add_parser("recover", help="Reconcile workers that stopped")
    commands.add_parser("export", help="Write the current JSONL ledger")
    work = commands.add_parser("work", help="Make real paid API calls for eligible frames")
    work.add_argument("--live", action="store_true", required=True)
    work.add_argument("--limit", type=int, default=1)
    work.add_argument("--frame")
    work.add_argument("--action")
    references = commands.add_parser("local-references", help="List verified reference paths and SHA-256 digests")
    references.add_argument("frame")
    ingest = commands.add_parser("import-local", help="Submit one local PNG for formal review")
    ingest.add_argument("frame")
    ingest.add_argument("png", type=Path)
    ingest.add_argument("--provenance", type=Path, required=True)
    cancel = commands.add_parser("cancel", help="Cancel unfinished work for one frame or the queue")
    selection = cancel.add_mutually_exclusive_group(required=True)
    selection.add_argument("--all", action="store_true")
    selection.add_argument("--frame")
    resolve = commands.add_parser("resolve", help="Record a charge verified outside the factory")
    resolve.add_argument("frame")
    resolve.add_argument("--charged-usd", required=True)
    resolve.add_argument("--note", required=True)
    resolve.add_argument("--retry", action="store_true")
    retry = commands.add_parser("retry", help="Restart a failed or cancelled frame after checking its previous attempts")
    retry.add_argument("frame")
    retry.add_argument("--reason", required=True)
    review = commands.add_parser("review", help="Record a decision on a generated image")
    review.add_argument("frame")
    review.add_argument("--decision", required=True, choices=["approve", "rework", "reject"])
    review.add_argument("--note", required=True)
    review.add_argument("--sha256", required=True)
    rework = commands.add_parser("rework", help="Queue a new attempt while preserving the previous image")
    rework.add_argument("frame")
    rework.add_argument("--defect", required=True)
    rework.add_argument("--sha256", required=True)
    return parser


def main(argv=None) -> int:
    parser = make_parser()
    args = parser.parse_args(argv)
    queue = Queue(args.root)
    if args.command == "work" and not 1 <= args.limit <= 600:
        parser.error("--limit must be from 1 through 600")
    try:
        match args.command:
            case "init":
                result = {"initialized": queue.initialize()}
            case "status":
                result = queue.snapshot()
                if not args.full:
                    result = {key: result[key] for key in ("counts", "billing", "local_completed_attempts")}
            case "recover":
                result = {"recovered": queue.recover()}
            case "export":
                result = {"exported": str(queue.export())}
            case "work":
                queue.require_live()
                queue.initialize()
                provider = OpenAIImageProvider()
                attempted = []
                for _ in range(args.limit):
                    frame = queue.process_one(provider, frame_id=args.frame, action_id=args.action)
                    if frame is None:
                        break
                    attempted.append(frame)
                    if queue.frame_state(frame) in {"failed", "uncertain"}:
                        break
                result = {"attempted": attempted, "counts": queue.snapshot()["counts"]}
            case "local-references":
                queue.initialize()
                references = queue.local_references(args.frame)
                result = {"frame_id": args.frame, "references": references,
                          "reference_sha256": {ref["role"]: ref["sha256"] for ref in references}}
            case "import-local":
                queue.initialize()
                result = queue.import_local(args.frame, args.png, args.provenance)
            case "cancel":
                result = {"cancelled_or_requested": queue.cancel(args.frame)}
            case "resolve":
                result = queue.resolve(args.frame, args.charged_usd, args.note, retry=args.retry)["billing"]
            case "retry":
                result = queue.retry(args.frame, args.reason)["counts"]
            case "review":
                result = queue.review(args.frame, args.decision, args.note, expected_output_sha256=args.sha256)["counts"]
            case "rework":
                result = queue.rework(args.frame, args.defect, expected_output_sha256=args.sha256)["counts"]
    except (ValueError, OSError, KeyError) as error:
        print(f"queue error: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("worker interrupted; use recover to reconcile submitted attempts", file=sys.stderr)
        return 130
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
