"""Exercise the real publish script with local substitutes for AWS and public HTTP."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
RUN = "20261226_06z"
PREVIOUS = "20260928_06z"

# Work with a local manifest. Reject unrecognized operations.
AWS = r'''#!/bin/bash
set -eu
shift 3 # --endpoint-url ENDPOINT s3
case "$*" in
  "cp s3://fixture/manifest-gfs.json -") cat manifest ;;
  "cp - s3://fixture/manifest-gfs.json "*) cat > manifest ;;
  "cp --recursive "*) gzip -t data/gfs/*/gzip/*.bin ;;
  "cp "*"json.gz "*"json") gzip -t "${@: -2:1}" ;;
  "cp "*"points.bin") [[ $FAIL != upload ]] || exit 1 ;;
  "ls s3://fixture/data/gfs/") printf 'PRE 20261226_06z/\nPRE 20260928_06z/\nPRE 20260928_00z/\n' ;;
  "rm --recursive "*) echo "${!#}" >> deleted ;;
  *) exit 2 ;;
esac
'''

CURL = r'''#!/bin/bash
set -eu
while [[ "$1" != "-D" ]]; do shift; done
headers=$2
url=$3
while [[ "$1" != "-o" ]]; do shift; done
case "$url" in
  */manifest-gfs.json) cp manifest "$2" ;;
  */bight.json|*/rankings.json) cp "data/gfs/20261226_06z/${url##*/}" "$2"; if [[ $FAIL == homepage ]]; then echo stale > "$2"; fi ;;
  */points.bin) printf 'HTTP/2 206\n' > "$headers"; printf 'SCUB%060d' 0 > "$2"; if [[ $FAIL == cube ]]; then echo short > "$2"; fi ;;
  */*.bin) [[ $FAIL != public ]] || exit 22; printf 'SRF2' > "$2" ;;
  *) exit 2 ;;
esac
printf 'Access-Control-Allow-Origin: *\n' >> "$headers"
'''


class Publisher(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name, body in (('aws', AWS), ('curl', CURL)):
            path = self.root / name
            path.write_text(body)
            path.chmod(0o700)
        self.manifest = self.root / "manifest"
        self.manifest.write_text(json.dumps({"run": PREVIOUS}))
        self.deletions = self.root / "deleted"
        folder = self.root / "data" / "gfs" / RUN
        folder.mkdir(parents=True)
        for kind in ("wind", "swell", "swellpart"):
            (folder / f"{kind}_f000.bin").write_bytes(b"SRF2")
        for product in ("bight.json", "rankings.json"):
            (folder / product).write_text("{}")
        (folder / "points.bin").write_bytes(b"SCUB")

    def publish(self, fail=""):
        env = dict(PATH=f"{self.root}:{os.environ['PATH']}", FAIL=fail,
                   AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test",
                   R2_BUCKET="fixture", R2_ACCOUNT_ID="fixture")
        return subprocess.run(["bash", SCRIPTS / "publish-gfs.sh", RUN],
                              cwd=self.root, env=env, capture_output=True, text=True)

    def test_upload_or_public_read_failure_preserves_last_good_run(self):
        for stage in ["upload", "public", "cube", "homepage"]:
            with self.subTest(stage=stage):
                self.assertNotEqual(self.publish(stage).returncode, 0)
                self.assertEqual(json.loads(self.manifest.read_text())["run"], PREVIOUS)
                self.assertFalse(self.deletions.exists())

    def test_publishes_before_pruning_and_only_removes_superseded_run(self):
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(self.manifest.read_text())["run"], RUN)
        self.assertEqual(self.deletions.read_text().splitlines(), ["s3://fixture/data/gfs/20260928_00z/"])
