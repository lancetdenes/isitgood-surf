#!/bin/bash
# Smoke test the same public URL, CORS policy and byte ranges used by the app.
# Pass --live after publication to also check the public manifest.
set -euo pipefail
run=$1
[[ $run =~ ^[0-9]{8}_(00|06|12|18)z$ ]] || exit 1
base=https://pub-97a48e761d40405a9d6d905bb62e3452.r2.dev
origin=https://isitgood-surf.vercel.app
dir="$base/data/gfs/$run"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

get() {
  curl -fsS --retry 3 --retry-delay 3 --connect-timeout 10 --max-time 45 \
    -H "Origin: $origin" -D "$work/headers" "$@"
  grep -Eiq "^access-control-allow-origin: ($origin|[*])[[:space:]]*$" "$work/headers" ||
    { echo "Missing app CORS on $1" >&2; exit 1; }
}

if [[ ${2:-} == --live ]]; then
  for i in {1..9}; do
    get "$base/manifest-gfs.json" -o "$work/manifest"
    if jq -e --arg run "$run" '.model == "gfs" and .run == $run and .path == ("/data/gfs/" + $run)' "$work/manifest" >/dev/null; then
      echo "Live GFS $run"
      exit 0
    fi
    sleep 10
  done
  echo "Public manifest did not advance to $run" >&2
  exit 1
fi

for grid in wind_f000 swell_f000 swellpart_f168 wind_f336 swell_f336; do
  get "$dir/$grid.bin" --compressed --max-filesize 33554432 -o "$work/grid"
  [[ $(head -c4 "$work/grid") == SRF2 ]] || { echo "Invalid $grid" >&2; exit 1; }
  echo "Readable $grid"
done
get "$dir/points.bin" --range 0-63 --max-filesize 64 -o "$work/header"
grep -Eq '^HTTP/[^ ]+ 206' "$work/headers"
[[ $(wc -c < "$work/header") -eq 64 && $(head -c4 "$work/header") == SCUB ]] ||
  { echo "Invalid points.bin header" >&2; exit 1; }
echo "Readable spot forecast (HTTP 206)"

for file in bight.json rankings.json; do
  get "$dir/$file" --compressed --max-filesize 16777216 -o "$work/$file"
  if [[ -f "data/gfs/$run/$file" ]]; then
    cmp "data/gfs/$run/$file" "$work/$file"
  else
    jq -e '(.hours | length) >= 57' "$work/$file" > /dev/null
  fi
  echo "Verified homepage $file"
done
