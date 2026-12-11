"""Validate the WhatFliesWhere feed and build the static Hubiverse dataset."""
import argparse
from collections import defaultdict
import csv
from datetime import date, datetime, timezone
from http.client import HTTPException
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

SOURCE = "https://whatflieswhere.com/data"
AIRPORT_COLUMNS = "iata name city country_code latitude longitude as_of".split()
ROUTE_COLUMNS = """from_iata to_iata from_latitude from_longitude
                   to_latitude to_longitude distance_km as_of""".split()


class SnapshotMismatch(ValueError):
    """The two upstream files may have been read during an update."""


def download(url):
    request = Request(url, headers={"User-Agent": "Hubiverse/1.0", "Cache-Control": "no-cache"})
    with urlopen(request, timeout=30) as response:
        if response.status != 200 or urlsplit(response.url).scheme != "https":
            raise OSError(f"Unexpected response from {url}")
        return response.read()


def rows(content, required, label):
    reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
    fields = reader.fieldnames or []
    if not set(required).issubset(fields) or len(set(fields)) != len(fields):
        raise ValueError(f"{label}: unexpected CSV headers {fields}")
    for row in reader:
        if None in row or None in row.values():
            raise ValueError(f"{label}: malformed record at line {reader.line_num}")
        yield {key: value.strip() for key, value in row.items()}


def snapshot(value):
    parsed = date.fromisoformat(value)
    if value != parsed.isoformat() or parsed > datetime.now(timezone.utc).date():
        raise ValueError(f"Invalid snapshot date: {value}")
    return parsed


def coordinate(value, limit):
    number = float(value)
    if not -limit <= number <= limit:
        raise ValueError(f"Coordinate out of range: {value}")
    return number


def transform(airport_csv, route_csv):
    airports = {}
    airport_dates = set()
    for row in rows(airport_csv, AIRPORT_COLUMNS, "airports"):
        code = row["iata"].upper()
        country = row["country_code"].upper()
        if (not re.fullmatch(r"[A-Z]{3}", code) or code in airports
                or not re.fullmatch(r"[A-Z]{2}", country) or not row["name"]):
            raise ValueError(f"Invalid or duplicate airport: {code}")
        airports[code] = {"name": row["name"], "city": row["city"], "country": country,
                          "lat": coordinate(row["latitude"], 90),
                          "lng": coordinate(row["longitude"], 180)}
        airport_dates.add(snapshot(row["as_of"]))

    pairs = {}
    route_dates = set()
    duplicates = 0
    for row in rows(route_csv, ROUTE_COLUMNS, "routes"):
        origin, destination = row["from_iata"].upper(), row["to_iata"].upper()
        if origin not in airports or destination not in airports or origin == destination:
            raise ValueError(f"Invalid route: {origin} → {destination}")
        for endpoint in ("from", "to"):
            coordinate(row[f"{endpoint}_latitude"], 90)
            coordinate(row[f"{endpoint}_longitude"], 180)
        distance = float(row["distance_km"])
        if not 0 < distance <= 20040:
            raise ValueError(f"Invalid route distance: {distance}")
        route_dates.add(snapshot(row["as_of"]))
        pair = (origin, destination)
        kilometers = max(1, round(distance))
        if pair in pairs:
            if pairs[pair] != kilometers:
                raise ValueError(f"Conflicting duplicate route: {origin} → {destination}")
            duplicates += 1
        pairs[pair] = kilometers

    if not airports or not pairs:
        raise ValueError("Empty airport or route dataset")
    if len(route_dates) != 1 or airport_dates != route_dates:
        raise SnapshotMismatch(f"Snapshot dates disagree: airports={airport_dates}, routes={route_dates}")

    routes = defaultdict(list)
    connected = set()
    for (origin, destination), distance in sorted(pairs.items()):
        routes[origin].append([destination, distance])
        connected.update((origin, destination))
    if duplicates:
        print(f"Removed {duplicates} duplicate directional routes", file=sys.stderr)
    metadata = {
        "source": "WhatFliesWhere", "sourceUrl": f"{SOURCE}/routes",
        "license": "CC BY 4.0", "sourceAsOf": next(iter(route_dates)).isoformat(),
        "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "routeCount": len(pairs), "connectedAirportCount": len(connected), "schemaVersion": 1,
    }
    return airports, routes, metadata


def acquire():
    for attempt in range(1, 4):
        try:
            return transform(download(f"{SOURCE}/airports.csv"), download(f"{SOURCE}/routes.csv"))
        except (OSError, HTTPException, SnapshotMismatch) as error:
            if attempt == 3:
                raise
            print(f"Attempt {attempt}/3 failed: {error}", file=sys.stderr)
            time.sleep(2 ** attempt)


def previous_metadata(args):
    if args.previous_metadata:
        return json.loads(args.previous_metadata.read_text(encoding="utf-8"))
    if args.previous_url:
        if urlsplit(args.previous_url).scheme != "https":
            raise ValueError("Previous metadata URL must use HTTPS")
        try:
            return json.loads(download(args.previous_url))
        except HTTPError as error:
            if error.code != 404 or not args.bootstrap:
                raise
    if not args.bootstrap:
        raise ValueError("Provide previous metadata or explicitly enable --bootstrap")
    return None


def validate_replacement(current, previous, min_routes, min_airports):
    if previous is None:
        if current["routeCount"] < min_routes or current["connectedAirportCount"] < min_airports:
            raise ValueError("Dataset is below the first-deployment minimum")
        return
    if not isinstance(previous, dict) or previous.get("schemaVersion") != 1:
        raise ValueError("Previous metadata has an unsupported schema")
    count = previous.get("routeCount")
    if type(count) is not int or count < 1:
        raise ValueError("Previous metadata has an invalid route count")
    if snapshot(current["sourceAsOf"]) < snapshot(previous["sourceAsOf"]):
        raise ValueError("Source snapshot is older than deployed data")
    if current["routeCount"] * 5 < count * 4:
        raise ValueError("Route count decreased by more than 20%")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("site/data"))
    baseline = parser.add_mutually_exclusive_group()
    baseline.add_argument("--previous-url")
    baseline.add_argument("--previous-metadata", type=Path)
    parser.add_argument("--bootstrap", action="store_true")
    parser.add_argument("--min-routes", type=int, default=40000)
    parser.add_argument("--min-airports", type=int, default=2500)
    parser.add_argument("--airport-csv", type=Path)
    parser.add_argument("--route-csv", type=Path)
    args = parser.parse_args()
    if bool(args.airport_csv) != bool(args.route_csv):
        parser.error("Provide both CSV files for explicit offline recovery")
    if args.min_routes < 1 or args.min_airports < 1:
        parser.error("Bootstrap minimums must be positive")

    try:
        previous = previous_metadata(args)
        if args.airport_csv:
            data = transform(args.airport_csv.read_bytes(), args.route_csv.read_bytes())
        else:
            data = acquire()
        validate_replacement(data[2], previous, args.min_routes, args.min_airports)
        args.output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=args.output) as staging:
            for name, value in zip(("airports", "routes", "metadata"), data):
                filename = f"{name}.json"
                (Path(staging) / filename).write_text(
                    json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True),
                    encoding="utf-8",
                )
            for path in sorted(Path(staging).iterdir(), key=lambda path: path.name == "metadata.json"):
                path.replace(args.output / path.name)
        print(f"Validated {data[2]['routeCount']:,} routes as of {data[2]['sourceAsOf']}")
    except (ValueError, KeyError, TypeError, OSError, HTTPException, csv.Error) as error:
        parser.exit(1, f"Hubiverse update rejected: {error}\n")


if __name__ == "__main__":
    main()
