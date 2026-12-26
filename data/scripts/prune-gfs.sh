#!/bin/bash
# Print safe deletion candidates only. An incomplete upload can sort ahead
# of the previous published run, so sorting and keeping two is unsafe.
set -euo pipefail
current=$1
previous=$2
pattern='^[0-9]{8}_(00|06|12|18)z$'
[[ $current =~ $pattern && $previous =~ $pattern && $previous < $current ]] || exit 1
while read -r prefix; do
  run=${prefix%/}
  if [[ $run =~ $pattern && $run < $current && $run != "$previous" ]]; then
    echo "$run"
  fi
done
