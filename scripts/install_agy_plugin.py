"""Compatibility CLI. Share the transactional Node installer with the AGY hooks."""
import subprocess
import sys
from pathlib import Path


if __name__ == "__main__":
    sys.exit(subprocess.call(["node", str(Path(__file__).with_suffix(".js")), *sys.argv[1:]]))
