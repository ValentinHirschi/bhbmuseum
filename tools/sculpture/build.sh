#!/usr/bin/env bash
# Recreate the two editions of Couple. Python helpers use an isolated local directory.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../.."
export TMPDIR="$PWD/.local/sculpture/temp"
mkdir -p "$TMPDIR"
export UV_CACHE_DIR="$TMPDIR/uv"
export UV_PYTHON_INSTALL_DIR="$TMPDIR/python"
export XDG_CACHE_HOME="$TMPDIR/cache"
export PYTHONDONTWRITEBYTECODE=1
python="$(command -v "${PYTHON:-python3}")"
uv pip install --python "$python" --target "$TMPDIR/python-libs" \
  numpy==2.4.2 scipy==1.16.0 scikit-image==0.26.0 embreex==4.4.0.post1 Pillow==13.0.0
run_helper() {
  PYTHONPATH="$TMPDIR/python-libs" "$python" -s "$here/$1.py" "${@:2}"
}
run_blender() {
  blender -b --factory-startup --python-exit-code 1 -P "$here/$1.py" -- "${@:2}"
}
run_helper carve .40
run_helper stone
run_blender reduce
run_helper gallery
run_helper audit tour
run_blender studio web
run_blender studio final
