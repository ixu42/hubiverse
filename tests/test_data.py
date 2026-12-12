from argparse import Namespace
from pathlib import Path
import tempfile
import json
from contextlib import redirect_stderr
import io
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from scripts import update_data as data

AIRPORTS = b"""iata,name,city,country_code,latitude,longitude,as_of
HEL,Helsinki Airport,Helsinki,FI,60.3172,24.9633,2025-01-03
ARN,Stockholm Arlanda,Stockholm,SE,59.6519,17.9186,2025-01-03
"""
ROUTES = b"""from_iata,to_iata,from_latitude,from_longitude,to_latitude,to_longitude,distance_km,as_of
HEL,ARN,60.3172,24.9633,59.6519,17.9186,399.1,2025-01-03
"""


class DataTests(unittest.TestCase):
    def test_direction_duplicates_and_metadata(self):
        airports, routes, metadata = data.transform(AIRPORTS, ROUTES + ROUTES.splitlines(keepends=True)[1])
        self.assertEqual(routes, {"HEL": [["ARN", 399]]})
        self.assertEqual(airports["ARN"]["city"], "Stockholm")
        self.assertEqual(metadata["routeCount"], 1)
        self.assertEqual(metadata["connectedAirportCount"], 2)
        self.assertEqual(metadata["sourceAsOf"], "2025-01-03")
        self.assertEqual(metadata["outboundCounts"], {"HEL": 1})

    def test_reverse_direction_requires_own_record(self):
        reverse = b"ARN,HEL,59.6519,17.9186,60.3172,24.9633,399.1,2025-01-03\n"
        _, routes, _ = data.transform(AIRPORTS, ROUTES + reverse)
        self.assertEqual(routes["ARN"], [["HEL", 399]])

    def test_invalid_feeds(self):
        cases = [
            (AIRPORTS.replace(b"latitude", b"lat"), ROUTES),
            (AIRPORTS.replace(b"60.3172", b"nan"), ROUTES),
            (AIRPORTS, ROUTES.replace(b",ARN,", b",XXX,")),
            (AIRPORTS, ROUTES.replace(b"399.1", b"-1")),
            (AIRPORTS, ROUTES.replace(b"24.9633", b"181")),
            (AIRPORTS, ROUTES.replace(b"399.1", b"399.1,extra")),
            (AIRPORTS, ROUTES.splitlines(keepends=True)[0]),
            (AIRPORTS, ROUTES + ROUTES.splitlines(keepends=True)[1].replace(b"399.1", b"450")),
        ]
        for airports, routes in cases:
            with self.subTest(airports=airports, routes=routes), self.assertRaises(ValueError):
                data.transform(airports, routes)

    @patch.object(data.time, "sleep")
    @patch.object(data, "download")
    def test_retries_network_and_mismatched_pair(self, download, sleep):
        download.side_effect = [
            URLError("temporary"), AIRPORTS.replace(b"2025-01-03", b"2025-01-02"),
            ROUTES, AIRPORTS, ROUTES,
        ]
        self.assertEqual(data.acquire()[2]["routeCount"], 1)
        self.assertEqual(download.call_count, 5)
        self.assertEqual(sleep.call_count, 2)

    @patch.object(data.time, "sleep")
    @patch.object(data, "download")
    def test_aborts_after_three_attempts(self, download, sleep):
        download.side_effect = URLError("offline")
        with self.assertRaises(URLError):
            data.acquire()
        self.assertEqual(download.call_count, 3)

    def test_replacement_gates(self):
        previous = {"sourceAsOf": "2025-01-03", "routeCount": 100, "connectedAirportCount": 100, "schemaVersion": 1}
        candidate = {**previous, "routeCount": 80, "connectedAirportCount": 90}
        data.validate_replacement(candidate, previous, 80, 90)
        for changed in ({"routeCount": 79}, {"connectedAirportCount": 89}, {"sourceAsOf": "2025-01-02"}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                data.validate_replacement({**candidate, **changed}, previous, 1, 1)
        with self.assertRaises(ValueError):
            data.validate_replacement(candidate, None, 81, 12)

    @patch.object(data.time, "sleep")
    @patch.object(data, "download")
    def test_only_explicit_bootstrap_accepts_published_404(self, download, sleep):
        args = Namespace(previous_url="https://example.com/data/metadata.json",
                         previous_metadata=None, bootstrap=False)
        download.side_effect = HTTPError(args.previous_url, 404, "missing", None, None)
        with self.assertRaises(HTTPError):
            data.previous_metadata(args)
        args.bootstrap = True
        self.assertIsNone(data.previous_metadata(args))
        download.side_effect = HTTPError(args.previous_url, 503, "unavailable", None, None)
        with self.assertRaises(HTTPError):
            data.previous_metadata(args)
        self.assertEqual(download.call_count, 5)

    def test_rejected_ingestion_preserves_output(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            marker = output / "metadata.json"
            marker.write_text("existing", encoding="utf-8")
            arguments = ["update_data.py", "--bootstrap", "--output", directory]
            with patch("sys.argv", arguments), patch.object(data, "acquire") as acquire:
                acquire.return_value = data.transform(AIRPORTS, ROUTES)
                with self.assertRaises(SystemExit) as result:
                    data.main()
            self.assertEqual(result.exception.code, 1)
            self.assertEqual(marker.read_text(encoding="utf-8"), "existing")
            self.assertEqual(list(output.iterdir()), [marker])

    def test_minimums_apply_after_bootstrap(self):
        current = {"schemaVersion": 1, "routeCount": 79, "connectedAirportCount": 90, "sourceAsOf": "2025-01-03"}
        previous = {**current, "routeCount": 80}
        with self.assertRaisesRegex(ValueError, "configured minimum"):
            data.validate_replacement(current, previous, 80, 80)
        with self.assertRaisesRegex(ValueError, "configured minimum"):
            data.validate_replacement(current, previous, 70, 91)

    def test_configurable_airport_drop(self):
        previous = {"schemaVersion": 1, "routeCount": 100, "connectedAirportCount": 100, "sourceAsOf": "2025-01-03"}
        current = {**previous, "connectedAirportCount": 85}
        with self.assertRaisesRegex(ValueError, "Connected airport count"):
            data.validate_replacement(current, previous, 1, 1)
        data.validate_replacement(current, previous, 1, 1, max_airport_drop=15)

    def test_hub_drop_warns_without_blocking(self):
        previous = {"schemaVersion": 1, "routeCount": 100, "connectedAirportCount": 100, "sourceAsOf": "2025-01-03", "outboundCounts": {"HEL": 60}}
        current = {**previous, "outboundCounts": {"HEL": 30}}
        output = io.StringIO()
        with redirect_stderr(output):
            data.validate_replacement(current, previous, 1, 1)
        self.assertIn("HEL outbound connectivity dropped", output.getvalue())

    def test_network_snapshot_matches_legacy_and_metadata(self):
        transformed = data.transform(AIRPORTS, ROUTES)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            data.write_snapshot(path, transformed)
            combined = json.loads((path / "network.json").read_text())
            for field in ("airports", "routes", "metadata"):
                self.assertEqual(combined[field], json.loads((path / (field + ".json")).read_text()))
            self.assertEqual(combined["metadata"]["routeCount"], sum(map(len, combined["routes"].values())))

    @patch.object(data.time, "sleep")
    @patch.object(data, "download")
    def test_previous_metadata_retry(self, download, sleep):
        args = Namespace(previous_url="https://example.com/data/metadata.json", previous_metadata=None, bootstrap=False)
        download.side_effect = [URLError("temporary"), b'{"schemaVersion":1}']
        self.assertEqual(data.previous_metadata(args), {"schemaVersion": 1})
        self.assertEqual(sleep.call_count, 1)

    def test_previous_missing_airport_count_rejected(self):
        current = {"schemaVersion": 1, "routeCount": 100, "connectedAirportCount": 100, "sourceAsOf": "2025-01-03"}
        previous = {k: v for k, v in current.items() if k != "connectedAirportCount"}
        with self.assertRaisesRegex(ValueError, "connectedAirportCount"):
            data.validate_replacement(current, previous, 1, 1)
