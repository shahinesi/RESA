#!/bin/bash
# User-invoked macOS launcher, only for the local --mana workspace.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export PATH="$HOME/.nvm/versions/node/v22.23.3/bin:$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
fail() { printf '%s\n' "$*" >&2; exit 1; }
for tool in rustc cargo node npm python3 ffmpeg curl; do
  command -v "$tool" >/dev/null || fail "Missing $tool"
done
grep -q -- '--mana' src/main.rs || fail "This workspace lacks the local --mana changes. Stopping."
[[ -f target/phase3/hls/index.m3u8 ]] || fail "Missing Phase 3 ManaTTS VOD."
python3 - <<'PY'
from pathlib import Path
import hashlib
for name, expected in {
 'fa.tzf':'a80a02ad9ebf8d07b44ab748f7117a76406dab060b4db24d919095e4aab18d8e',
 'silero_vad.onnx':'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31',
}.items():
    if hashlib.sha256((Path('models') / name).read_bytes()).hexdigest() != expected:
        raise SystemExit('Model mismatch: '+name)
print('Local Persian model and VAD verified')
PY
if [[ "${1:-}" == --check-files ]]; then exit 0; fi
[[ $# == 0 ]] || fail "Usage: scripts/start-mac.command [--check-files]"
stream=target/phase31/stream
[[ ! -e "$stream" && ! -L "$stream" ]] || fail "Stream directory already exists. Preserve it and check for a running producer before retrying."
python3 - <<'PY'
import socket
with socket.socket() as s:
    s.bind(('127.0.0.1',8080))
    s.listen()
try:
    with socket.socket(socket.AF_INET6) as s:
        s.bind(('::1',0))
        s.listen()
except OSError as e:
    print('IPv6 unavailable:',e)
for host in ('github.com','index.crates.io','registry.npmjs.org'):
    socket.getaddrinfo(host,443)
PY
for url in https://github.com https://index.crates.io/config.json https://registry.npmjs.org/hls.js; do
  curl -fsSL --connect-timeout 8 --max-time 25 -o /dev/null "$url"
done
mkdir -p target/phase31
run=$(mktemp -d "$PWD/target/phase31/mac.XXXXXXXX")
echo "Private logs: $run"
echo "Build started: $(date -u)"
node -v; npm -v; rustc -V; df -h .
[[ -f Cargo.lock ]] || cargo generate-lockfile
[[ -f apps/web/package-lock.json ]] || npm --prefix apps/web install --package-lock-only --ignore-scripts --no-audit --no-fund
# Isolate npm ci and Vite outputs to preserve the original working copy.
mkdir "$run/web"
cp apps/web/*.{js,ts,html,css,json,mjs,cjs} "$run/web/"
npm --prefix "$run/web" ci --ignore-scripts --no-audit --no-fund
npm --prefix "$run/web" run build
"$run/web/node_modules/.bin/tsc" --target es2022 --strict --skipLibCheck --module commonjs --outDir "$run/timing" apps/web/timing.ts
RESA_TIMING_JS="$run/timing/timing.js" node --test apps/web/timing.test.cjs
cargo test --locked --all-targets
cargo build --locked --release --bin resa
export RESA_WEB="$run/web/dist" RESA_MODELS="$PWD/models"
url=http://127.0.0.1:8080
cleanup() {
  trap - EXIT INT TERM
  if [[ -n "${producer:-}" ]] && kill -0 "$producer" 2>/dev/null; then
    # The producer waits for its own FFmpeg child. Stop the child before its parent.
    pkill -TERM -P "$producer" -x ffmpeg 2>/dev/null || true
  fi
  for pid in "${monitor:-}" "${server:-}" "${producer:-}"; do
    if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; fi
  done
  if [[ -n "${producer:-}" ]]; then wait "$producer" 2>/dev/null || true; fi
  if [[ -n "${server:-}" ]]; then wait "$server" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
python3 scripts/rolling_hls.py "$stream" >"$run/source.log" 2>&1 &
producer=$!
for i in {1..45}; do
  kill -0 "$producer" 2>/dev/null || fail "Source stopped: $run/source.log"
  if [[ -f "$stream/index.m3u8" ]] && [[ $(grep -c '^#EXTINF' "$stream/index.m3u8") -ge 2 ]]; then break; fi
  sleep 1
done
[[ -f "$stream/index.m3u8" ]] && [[ $(grep -c '^#EXTINF' "$stream/index.m3u8") -ge 2 ]] || fail "Missing two complete segments"
target/release/resa --mana >"$run/server.log" 2>&1 &
server=$!
echo "Axum PID $server, source PID $producer"
get() { curl --noproxy 127.0.0.1 -fsS --max-time 4 "$url$1"; }
for i in {1..45}; do
  kill -0 "$server" 2>/dev/null || fail "Server stopped: $run/server.log"
  if get /api/v1/ready >"$run/ready.json" 2>/dev/null; then break; fi
  sleep 1
done
get /api/v1/health
get /api/v1/ready
get /api/v1/channels >"$run/channels.json"
python3 - "$run/channels.json" <<'PY'
import sys,json
with open(sys.argv[1]) as f: rows=json.load(f)
if len(rows)!=1 or rows[0]['channel']['playback']!='/mana/index.m3u8' or not rows[0]['live']:
    raise SystemExit('Expected one active recording')
PY
get /mana/index.m3u8 >"$run/window.m3u8"
get / >"$run/index.html"
grep -q 'dir="rtl"' "$run/index.html" || fail 'Missing Persian frontend'
python3 scripts/observe.py "$server" mana --samples 3600 >"$run/status.jsonl" 2>"$run/observer.log" &
monitor=$!
echo "Opening one Chrome tab at $url . Press Play if required. Keep this terminal open. Ctrl+C stops the run."
open -a "Google Chrome" "$url/"
wait "$server"
