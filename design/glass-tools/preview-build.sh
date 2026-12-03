#!/usr/bin/env bash
# A production build of the frontend, made in a copy outside the repo (the dev
# server keeps the repo's own .next), and served on port 5235 against the local
# backend. Screenshots run several times faster against it than against `next dev`.
#   bash design/glass-tools/preview-build.sh          build and (re)start
set -e
# robocopy and taskkill take their switches as //X here; with path conversion switched off they would get
# them unchanged and fail silently, leaving the copy stale.
unset MSYS_NO_PATHCONV
SRC="/c/Users/CollinFalkowski/Desktop/LCS_Forms-styles/frontend"
DST="$LOCALAPPDATA/glass-build/frontend"
DSTU="$(cygpath -u "$DST")"
mkdir -p "$DSTU"
# Stop the old preview server (whatever listens on 5235).
PID=$(netstat -ano | grep -E ":5235\s" | grep LISTENING | awk '{print $5}' | head -1)
[ -n "$PID" ] && taskkill //PID "$PID" //T //F >/dev/null 2>&1 || true
robocopy "$(cygpath -w "$SRC")" "$DST" //MIR //XD node_modules .next //NFL //NDL //NJH //NJS //NP >/dev/null || [ $? -lt 8 ]
[ -e "$DSTU/node_modules" ] || cmd //c mklink //J "$(cygpath -w "$DSTU/node_modules")" "$(cygpath -w "$SRC/node_modules")" >/dev/null
cd "$DSTU"
export BACKEND_URL=http://localhost:4233
node scripts/build-app-runtime.mjs | tail -1
npx next build --webpack 2>&1 | tail -25
(nohup npx next start -p 5235 > "$DSTU/server.log" 2>&1 &)
for i in $(seq 1 40); do
  curl -s -o /dev/null http://localhost:5235/ && break
  sleep 1
done
curl -s -o /dev/null -w "preview on 5235 -> %{http_code}\n" http://localhost:5235/
