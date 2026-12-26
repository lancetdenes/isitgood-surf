"""Download a GFS cycle from NOMADS and check processed files before publication."""
import argparse
import os
import struct
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

DATA = Path(__file__).resolve().parents[1]
BASE_END = 168
RUN_FORMAT = "%Y%m%d_%Hz"
NOMADS = "https://nomads.ncep.noaa.gov/cgi-bin"
# Filter name, variables, levels, expected GRIB2 messages / SRF2 parameters.
FIELDS = {
    "wind": ("gfs_0p25", "UGRD VGRD", "10_m_above_ground", 2),
    "wave": ("gfswave", "HTSGW DIRPW PERPW", "", 3),
    "swellpart": ("gfswave", "SWELL SWDIR SWPER WVHGT WVDIR WVPER",
                  "surface 1_in_sequence 2_in_sequence 3_in_sequence", 12),
}


def forecast_hours():
    """Mirror public/js/hours.js for both download and processing."""
    return list(range(0, BASE_END + 1, 3)) + list(range(174, 337, 6))


def latest(now):
    available = now.astimezone(timezone.utc) - timedelta(hours=5)
    return available.replace(hour=available.hour // 6 * 6).strftime(RUN_FORMAT)


def requests_for(run):
    day, cycle = run[:8], run[9:11]
    for h in forecast_hours():
        for kind, (cgi, variables, levels, count) in FIELDS.items():
            if kind == "swellpart" and h > BASE_END:
                continue
            if kind == "wind":
                folder, name = "atmos", f"gfs.t{cycle}z.pgrb2.0p25.f{h:03}"
            else:
                folder, name = "wave/gridded", f"gfswave.t{cycle}z.global.0p25.f{h:03}.grib2"
            query = {"dir": f"/gfs.{day}/{cycle}/{folder}", "file": name}
            query.update({f"var_{v}": "on" for v in variables.split()})
            query.update({f"lev_{lev}": "on" for lev in levels.split()})
            yield f"gfs_{kind}_f{h:03}.grib2", f"{NOMADS}/filter_{cgi}.pl?{urlencode(query)}", count


def valid_grib(data, run, count):
    # A 200 can be an HTML error or just a subset of the requested messages.
    dt = datetime.strptime(run, RUN_FORMAT)
    reference = struct.pack(">HBBBBB", dt.year, dt.month, dt.day, dt.hour, 0, 0)
    pos = 0
    for _ in range(count):
        if data[pos:pos+4] != b"GRIB" or data[pos+7:pos+8] != b"\x02":
            return False
        size = int.from_bytes(data[pos+8:pos+16], "big")
        if size < 41 or data[pos+28:pos+35] != reference:
            return False
        pos += size
        if pos > len(data) or data[pos-4:pos] != b"7777":
            return False
    return pos == len(data)


def retrieve(url):
    # Bound each transfer. Capture curl's diagnostic, including HTTP status.
    result = subprocess.run(["curl", "-fsS", "--connect-timeout", "10", "--max-time", "60",
                             "--max-filesize", "33554432", url], capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace").strip() or f"curl exit {result.returncode}")
    return result.stdout


def download_one(path, url, run, count):
    if path.exists():
        if valid_grib(path.read_bytes(), run, count):
            return "cached"
        path.unlink()
    for attempt in range(4):
        try:
            data = retrieve(url)
            if not valid_grib(data, run, count):
                raise RuntimeError(f"expected {count} complete {run} GRIB2 messages, got {len(data)} bytes")
        except RuntimeError as error:
            if attempt == 3:
                raise RuntimeError(f"{path.name}: {error} after 4 attempts") from error
            print(f"{path.name}: {error}, retrying", flush=True)
            time.sleep(3 * 2**attempt)
            continue
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)
        return f"{len(data)} bytes"


def validate(root):
    """Require the full 14-day timeline and matching SRF2/SCUB geometry and sizes."""
    hours = forecast_hours()
    geometry = None
    for h in hours:
        for field, count in (("wind", 2), ("swell", 3), ("swellpart", 12)):
            if field == "swellpart" and h > BASE_END:
                continue
            path = root / f"{field}_f{h:03}.bin"
            if not path.is_file():
                raise ValueError(f"{path.name} missing")
            with path.open("rb") as f:
                header = f.read(32)
            if geometry is None and len(header) == 32:
                geometry = header[4:28]
                nx, ny = struct.unpack_from("<II", geometry)
                cells = nx * ny
            if (not geometry or not cells or header != b"SRF2" + geometry + struct.pack("<I", count)
                    or path.stat().st_size != 32 + count * (8 + cells * 2)):
                raise ValueError(f"{path.name} has invalid header, dimensions or length")
    cube = root / "points.bin"
    with cube.open("rb") as f:
        header = f.read(64)
        timeline = f.read(len(hours) * 4)
    if (header[:40] != b"SCUB" + geometry + struct.pack("<III", len(hours), 5, 1)
            or timeline != struct.pack(f"<{len(hours)}I", *hours)
            or cube.stat().st_size != 64 + len(timeline) + 40 + cells * len(hours) * 10):
        raise ValueError("points.bin has invalid header, hours or length")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("date", nargs="?")
    parser.add_argument("cycle", nargs="?", choices=["00", "06", "12", "18"])
    args = parser.parse_args()
    run = latest(datetime.now(timezone.utc))
    if args.date:
        if not args.cycle:
            parser.error("specify both YYYYMMDD and cycle")
        run = f"{args.date}_{args.cycle}z"
        if datetime.strptime(run, RUN_FORMAT).strftime(RUN_FORMAT) != run:
            parser.error("expected YYYYMMDD")
    root = DATA / "grib" / "gfs" / run
    root.mkdir(parents=True, exist_ok=True)
    files = list(requests_for(run))
    print(f"Downloading GFS {run}", flush=True)
    for i, (name, url, count) in enumerate(files, 1):
        result = download_one(root / name, url, run, count)
        print(f"[{i}/{len(files)}] {name} {result}", flush=True)
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"run_id={run}", file=output)
    print(f"Next: python3 data/scripts/process-grib.py gfs {run}")


if __name__ == "__main__":
    main()
