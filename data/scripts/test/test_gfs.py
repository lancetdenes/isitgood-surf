import struct
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import gfs

# GRIB2 section 0, identification section with a UTC reference time, terminator.
RUN = "20261226_06z"
MESSAGE = (b"GRIB\0\0\0\2" + struct.pack(">Q", 41) + b"\0\0\0\x15\x01" + bytes(7)
           + struct.pack(">HBBBBB", 2026, 12, 26, 6, 0, 0) + bytes(2) + b"7777")


class DownloadTests(unittest.TestCase):
    def test_cycle_uses_five_hour_delay_across_year_boundary(self):
        self.assertEqual(gfs.latest(datetime(2027, 1, 1, 4, 59, tzinfo=timezone.utc)), "20261231_18z")
        self.assertEqual(gfs.latest(datetime(2027, 1, 1, 5, tzinfo=timezone.utc)), "20270101_00z")

    def test_no_extended_partitions_and_correct_filter(self):
        files = list(gfs.requests_for(RUN))
        self.assertEqual(len(files), 227)
        urls = {name: url for name, url, _ in files}
        self.assertIn("gfs_wave_f336.grib2", urls)
        self.assertNotIn("gfs_swellpart_f174.grib2", urls)
        query = parse_qs(urlsplit(urls["gfs_swellpart_f168.grib2"]).query)
        self.assertEqual(query["dir"], ["/gfs.20261226/06/wave/gridded"])
        self.assertEqual(query["file"], ["gfswave.t06z.global.0p25.f168.grib2"])
        self.assertEqual(query["lev_3_in_sequence"], ["on"])

    def test_rejects_html_truncation_wrong_cycle_or_missing_fields(self):
        self.assertTrue(gfs.valid_grib(MESSAGE * 2, RUN, 2))
        for data in (b"<html>not ready</html>", MESSAGE, MESSAGE * 2 + b"x",
                     MESSAGE + MESSAGE[:-1], MESSAGE[:-4] + b"0000" + MESSAGE):
            self.assertFalse(gfs.valid_grib(data, RUN, 2))
        self.assertFalse(gfs.valid_grib(MESSAGE * 2, "20261226_00z", 2))

    def test_bad_cache_and_http_200_error_page_are_retried(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "wind.grib2"
            dest.write_bytes(b"error")
            with patch.object(gfs, "retrieve", side_effect=[b"html", MESSAGE * 2]), patch("time.sleep"):
                gfs.download_one(dest, "https://example.org", RUN, 2)
                self.assertEqual(dest.read_bytes(), MESSAGE * 2)
                gfs.download_one(dest, "https://example.org", RUN, 2)  # valid cache

    def test_failed_download_leaves_no_partial(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "wave.grib2"
            with patch.object(gfs, "retrieve", return_value=MESSAGE), patch("time.sleep"):
                with self.assertRaises(RuntimeError):
                    gfs.download_one(dest, "https://example.org", RUN, 3)
            self.assertEqual(list(Path(tmp).iterdir()), [])


class PublicationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        dims = struct.pack("<IIffff", 2, 2, 0, 90, .25, .25)
        hours = [*range(0, 169, 3), *range(174, 337, 6)]
        for h in hours:
            for field, count in (("wind", 2), ("swell", 3), ("swellpart", 12)):
                if field == "swellpart" and h > 168:
                    continue
                (self.root / f"{field}_f{h:03}.bin").write_bytes(
                    b"SRF2" + dims + struct.pack("<I", count) + bytes(16 * count))
        self.cube = self.root / "points.bin"
        self.cube.write_bytes(b"SCUB" + dims + struct.pack("<III", 85, 5, 1)
                              + bytes(24) + struct.pack("<85I", *hours) + bytes(40 + 4 * 85 * 10))

    def test_complete_and_missing_hours_with_same_file_count(self):
        gfs.validate(self.root)
        (self.root / "swell_f000.bin").rename(self.root / "extra.bin")
        with self.assertRaisesRegex(ValueError, "swell_f000"):
            gfs.validate(self.root)

    def test_truncated_partition(self):
        (self.root / "swellpart_f168.bin").write_bytes(b"SRF2")
        with self.assertRaisesRegex(ValueError, "swellpart_f168"):
            gfs.validate(self.root)

    def test_wrong_cube_timeline_or_short_body(self):
        data = self.cube.read_bytes()
        for corrupt in (data[:64] + b"abcd" + data[68:], data[:-1]):
            self.cube.write_bytes(corrupt)
            with self.assertRaisesRegex(ValueError, "points.bin"):
                gfs.validate(self.root)
