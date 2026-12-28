#!/bin/bash
# Called only after process-grib.py has validated the whole run.
set -euo pipefail
run=$1
[[ $run =~ ^[0-9]{8}_(00|06|12|18)z$ ]] || exit 1
: "${R2_ACCOUNT_ID:?}" "${R2_BUCKET:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
endpoint="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
bucket="s3://${R2_BUCKET}"
dest="$bucket/data/gfs/$run"
root="data/gfs/$run"
scripts=$(dirname "$0")
export AWS_DEFAULT_REGION=auto AWS_RETRY_MODE=standard AWS_MAX_ATTEMPTS=6
s3() { aws --endpoint-url "$endpoint" s3 "$@"; }

# Read the origin, not the cached public manifest. Fail closed on missing
# production state. Never overwrite already published immutable objects.
previous=$(s3 cp "$bucket/manifest-gfs.json" - | jq -er '.run')
[[ $previous =~ ^[0-9]{8}_(00|06|12|18)z$ ]] || exit 1
if [[ $run < $previous ]]; then
  echo "Refusing to replace newer GFS $previous with $run" >&2
  exit 1
fi
# Add the two homepage products to each run before exposing its manifest.
# A repeated run can supply missing products during rollout, but must leave
# already published objects alone.
existing=""
if [[ $run == "$previous" ]]; then
  existing=$(s3 ls "$dest/")
fi
for file in bight.json rankings.json; do
  if awk '{print $4}' <<< "$existing" | grep -Fxq "$file"; then continue; fi
  gzip -6 -c "$root/$file" > "$root/$file.gz"
  s3 cp --only-show-errors --content-type application/json --content-encoding gzip \
    --cache-control 'public, max-age=31536000, immutable' "$root/$file.gz" "$dest/$file"
done

if [[ $run == "$previous" ]]; then
  echo "Already published $run. Checking public data."
  bash "$scripts/check-gfs.sh" "$run"
  exec bash "$scripts/check-gfs.sh" "$run" --live
fi

# Grids are transparently decoded by the browser. The point cube MUST
# remain raw so HTTP byte ranges line up with the SCUB offsets.
mkdir -p "$root/gzip"
for path in "$root"/{wind,swell,swellpart}_f*.bin; do
  gzip -6 -c "$path" > "$root/gzip/${path##*/}"
done
headers=(--only-show-errors --cache-control 'public, max-age=31536000, immutable' --content-type application/octet-stream)
s3 cp --recursive "${headers[@]}" --content-encoding gzip "$root/gzip/" "$dest/"
s3 cp "${headers[@]}" "$root/points.bin" "$dest/points.bin"
bash "$scripts/check-gfs.sh" "$run"

# Publish last. Short caching lets open clients discover the new run.
printf '{"model":"gfs","run":"%s","path":"/data/gfs/%s"}\n' "$run" "$run" |
  s3 cp - "$bucket/manifest-gfs.json" --content-type application/json \
    --cache-control 'public, max-age=60, s-maxage=60'
bash "$scripts/check-gfs.sh" "$run" --live

# Failure here is distinct from a failed publication. Protect the previous
# known-good run even if incomplete upload prefixes are present.
echo "Cleaning up after successful publication of $run"
s3 ls "$bucket/data/gfs/" | awk '$1 == "PRE" {print $2}' |
  bash "$scripts/prune-gfs.sh" "$run" "$previous" |
  while read -r old; do
    echo "Removing superseded GFS $old"
    s3 rm --recursive --only-show-errors "$bucket/data/gfs/$old/"
  done
