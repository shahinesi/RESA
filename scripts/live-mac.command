#!/bin/bash
# Double-click in Finder, or run from the project root.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null && [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi
for tool in node npm ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
for model in fa.tzf silero_vad.onnx; do
  [[ -s "${RESA_MODELS:-models}/$model" ]] || { echo "Missing $model. Run scripts/install-live-models.sh." >&2; exit 1; }
done
for model in en-es-it-pt.tzf ar.tzf; do
  [[ -s "${RESA_MODELS:-models}/$model" ]] || echo "Optional $model missing. Run scripts/install-live-models.sh to enable those captions." >&2
done
[[ -d scripts/live/node_modules/playwright-core ]] || npm --prefix scripts/live ci --ignore-scripts
if [[ ! -s apps/web/dist/index.html ]]; then
  npm --prefix apps/web ci --ignore-scripts
  npm --prefix apps/web run build
fi
if [[ ! -x target/release/resa ]]; then
  cargo build --locked --release --bin resa
fi
target/release/resa --live &
server=$!
trap 'kill -TERM "$server" 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM
for ((i=0;i<60;i++)); do
  kill -0 "$server" 2>/dev/null || { wait "$server"; exit 1; }
  if curl --silent --fail --max-time 1 http://127.0.0.1:8080/api/v1/health >/dev/null; then
    open -a 'Google Chrome' 'http://127.0.0.1:8080/#watch/tv1'
    wait "$server"
    exit
  fi
  sleep 0.25
done
echo 'RESA did not become ready on port 8080.' >&2
exit 1
