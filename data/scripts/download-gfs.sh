#!/bin/bash
# Keep the local and scheduled entry points identical. Optional args: YYYYMMDD HH.
set -euo pipefail
exec python3 "$(dirname "$0")/gfs.py" "$@"
