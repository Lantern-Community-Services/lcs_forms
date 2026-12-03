#!/usr/bin/env bash
# The last pass, hands off: wait for the full capture, rebuild the preview, re-take the
# screens changed since, run every click-through at every size and theme (two sizes at a
# time, so they don't trip over each other), measure contrast, and build the tables.
# LOCAL only: every tool refuses an address that isn't localhost.
set -u
cd "$(dirname "$0")/../.."
L="$LOCALAPPDATA/glass-build"
T=design/glass-tools
B=http://localhost:5235
export MSYS_NO_PATHCONV=1 PYTHONIOENCODING=utf-8

# 0. The full capture writes "done" at the end of each size's log.
for i in $(seq 1 240); do
  n=0
  for d in desktop ipad-land ipad-port phone; do grep -q "^done" "$L/shoot-$d.log" 2>/dev/null && n=$((n + 1)); done
  [ "$n" = 4 ] && break
  sleep 20
done
echo "capture finished ($n of 4 logs done)"

# 1. Rebuild with the last fixes, then re-take the screens they touch.
bash $T/preview-build.sh > "$L/build.log" 2>&1
tail -1 "$L/build.log"
p=9460
for d in desktop ipad-land ipad-port phone; do
  p=$((p + 1))
  node $T/shoot.mjs --base $B --devices $d --themes light,dark --port $p --report report-$d.json --only '^(roster-review|roster-attendance|roster)$' > "$L/reshoot-$d.log" 2>&1 &
done
wait
echo "re-took the Review screens"

# 2. Click-throughs. A different petty cash fund per set (--fund), so each has a report still to file.
run() { # device port fundLight fundDark
  d=$1; p=$2
  node $T/flows.mjs --base $B --devices $d --themes light,dark --port $p --log flows-$d.json --public-form glass-test-public --share-token ds-rTkwqHHW3pGk_7apCzo4V > "$L/flows-$d.log" 2>&1
  node $T/appflows.mjs --base $B --devices $d --themes light --fund $3 --port $((p + 10)) --log appflows-$d-light.json > "$L/appflows-$d-light.log" 2>&1
  node $T/appflows.mjs --base $B --devices $d --themes dark --fund $4 --port $((p + 20)) --log appflows-$d-dark.json > "$L/appflows-$d-dark.log" 2>&1
}
run desktop 9471 1 2 &
run phone 9472 3 4 &
wait
run ipad-land 9473 5 6 &
run ipad-port 9474 7 8 &
wait
echo "click-throughs finished"
for d in desktop ipad-land ipad-port phone; do
  for t in light dark; do
    echo "$d-$t: $(grep -c 'ok,' "$L/appflows-$d-$t.log") ok; $(grep 'STOPPED' "$L/appflows-$d-$t.log" | sed 's/^ *//' | cut -c1-110 | tr '\n' ';')"
  done
  grep -E "STOPPED|no pill|no Hide" "$L/flows-$d.log" | cut -c1-160
done

# 3. Text contrast on what is painted.
node $T/contrast.mjs --base $B --devices desktop,ipad-land,ipad-port,phone --themes light,dark > "$L/contrast.log" 2>&1
python $T/contrast.py glass-shots/contrast > "$L/contrast-result.txt" 2> "$L/contrast-err.txt"
head -30 "$L/contrast-result.txt" | cut -c1-200

# 4. The tables for the report.
python $T/checked.py glass-shots > "$L/checked.md"
head -3 "$L/checked.md" | cut -c1-200
echo "final run finished"
