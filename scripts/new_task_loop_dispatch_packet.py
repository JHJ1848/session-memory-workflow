#!/usr/bin/env python3
"""Legacy Python entry point. Both clients use the same Node dispatch rules."""
import argparse
import json
from pathlib import Path
import subprocess
import sys


def create_dispatch_packet(project_root: str, run_id: str, target_thread_id: str) -> dict:
    script = Path(__file__).resolve().with_suffix(".js")
    try:
        result = subprocess.run(
            ["node", str(script), "--root", str(Path(project_root).resolve()),
             "--run-id", run_id, "--target-thread-id", target_thread_id],
            stdout=subprocess.PIPE, encoding="utf-8", check=False,
        )
    except FileNotFoundError as err:
        raise RuntimeError("Legacy dispatch requires Node.js. Install Node.js 20+ or use the native host.") from err
    if result.returncode not in (0, 2):
        raise RuntimeError("Dispatch failed. Check the task and lease before retrying.")
    return json.loads(result.stdout)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".")
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--target-thread-id", required=True)
    args = parser.parse_args()
    packet = create_dispatch_packet(args.root, args.run_id, args.target_thread_id)
    print(json.dumps(packet, ensure_ascii=False))
    sys.exit(2 if packet["action"] == "INVALID" else 0)
