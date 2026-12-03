#!/usr/bin/env bash
# Re-run only the click-throughs that stopped in final-run.sh (after the tool's fixes),
# then petty cash once per set, one at a time, each on its own site's fund. LOCAL only.
set -u
cd "$(dirname "$0")/../.."
L="$LOCALAPPDATA/glass-build"
T=design/glass-tools
B=http://localhost:5235
export MSYS_NO_PATHCONV=1 PYTHONIOENCODING=utf-8

again() { # device only port
  for t in light dark; do
    node $T/appflows.mjs --base $B --devices $1 --themes $t --only $2 --port $3 --log appflows-retry-$1-$t.json > "$L/appflows-retry-$1-$t.log" 2>&1
  done
}
again phone incentives,encounters,events 9481 &
again ipad-port incentives,encounters 9482 &
wait
again ipad-land encounters 9483

n=0
for d in desktop phone ipad-land ipad-port; do
  for t in light dark; do
    n=$((n + 1))
    node $T/appflows.mjs --base $B --devices $d --themes $t --only petty-cash --fund $n --port 9484 --log appflows-petty-$d-$t.json > "$L/appflows-petty-$d-$t.log" 2>&1
  done
done

for f in "$L"/appflows-retry-*.log "$L"/appflows-petty-*.log; do grep -E "ok,|STOPPED" "$f" | sed 's/^ *//' | cut -c1-150; done
python $T/checked.py glass-shots > "$L/checked.md"
echo "retry run finished"
