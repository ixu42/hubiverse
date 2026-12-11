#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  https://svs.gsfc.nasa.gov/vis/a000000/a002900/a002915/bluemarble-2048.png \
  -o "$staging/earth.png"
curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  https://cdn.jsdelivr.net/npm/globe.gl@2.46.2/dist/globe.gl.min.js \
  -o "$staging/globe.js"
curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  https://cdn.jsdelivr.net/npm/globe.gl@2.46.2/LICENSE \
  -o "$staging/globe-LICENSE.txt"
python3 - "$staging" <<'PYTHON'
from pathlib import Path
import sys
directory = Path(sys.argv[1])
if not (directory / "earth.png").read_bytes().startswith(b"\x89PNG\r\n\x1a\n"):
    raise SystemExit("NASA download is not a PNG")
if (directory / "globe.js").stat().st_size < 100_000:
    raise SystemExit("Globe.gl bundle is unexpectedly small")
PYTHON
mv "$staging"/{earth.png,globe.js,globe-LICENSE.txt} site/assets/
