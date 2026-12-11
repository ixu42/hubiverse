#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  https://svs.gsfc.nasa.gov/vis/a000000/a002900/a002915/bluemarble-2048.png \
  -o "$staging/earth.png"
# HD is an enhancement, not a deployment gate. Keep the SD fallback available.
if ! curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x5400x2700.jpg' \
  -o "$staging/earth-hd.jpg"; then
  echo "HD Earth texture unavailable; using standard resolution" >&2
  rm -f "$staging/earth-hd.jpg"
fi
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
hd = directory / "earth-hd.jpg"
if hd.exists():
    with hd.open("rb") as stream:
        valid = stream.read(3) == b"\xff\xd8\xff"
    if not valid or hd.stat().st_size < 100_000:
        print("Invalid HD JPEG; using standard resolution", file=sys.stderr)
        hd.unlink()
if (directory / "globe.js").stat().st_size < 100_000:
    raise SystemExit("Globe.gl bundle is unexpectedly small")
PYTHON
mv "$staging"/{earth.png,globe.js,globe-LICENSE.txt} site/assets/
if [[ -f "$staging/earth-hd.jpg" ]]; then
  mv "$staging/earth-hd.jpg" site/assets/
else
  rm -f site/assets/earth-hd.jpg
fi
