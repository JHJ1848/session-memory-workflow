#!/usr/bin/env python3
"""Read the legacy queue with the shared Node parser. For monthly reports use activity.js."""
import argparse
import json
from pathlib import Path
import subprocess


def get_statistics(project_root: str = ".") -> dict:
    script = Path(__file__).resolve().with_suffix(".js")
    return json.loads(subprocess.check_output(
        ["node", str(script), "--root", str(Path(project_root).resolve())], encoding="utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".")
    print(json.dumps(get_statistics(parser.parse_args().root), ensure_ascii=False, indent=2))
