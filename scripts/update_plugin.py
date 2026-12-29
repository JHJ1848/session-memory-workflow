"""Use the same Node update checks and transactional AGY installer."""
import subprocess
import sys
from pathlib import Path


if __name__ == "__main__":
    sys.exit(subprocess.call(["node", str(Path(__file__).with_suffix(".js")), *sys.argv[1:]]))
