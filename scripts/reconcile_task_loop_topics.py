#!/usr/bin/env python3
"""Compatibility entry point for the read-only Node.js implementation."""
import json
from pathlib import Path
import subprocess
import sys

SCRIPT = str(Path(__file__).resolve().with_suffix(".js"))


def reconcile_topics(project_root: str, manifest_path: str, registry_path: str) -> dict:
    args = ["--manifest", str(manifest_path), "--registry", str(registry_path)]
    result = subprocess.run(["node", SCRIPT, "--root", str(Path(project_root).resolve()), *args],
                            capture_output=True, encoding="utf-8")
    if result.returncode not in (0, 2):
        raise RuntimeError(result.stderr or "Node.js invocation failed")
    return json.loads(result.stdout)


if __name__ == "__main__":
    sys.exit(subprocess.call(["node", SCRIPT, *sys.argv[1:]]))
