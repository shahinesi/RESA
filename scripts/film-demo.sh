#!/bin/sh
# Wikitongues and Tushar Rakheja, CC BY-SA 4.0. See docs/channel-sources.md.
set -eu
cd "$(dirname "$0")/.."
dir=target/product
mkdir -p "$dir"
test -x target/release/resa && test -f apps/web/dist/index.html || {
    echo 'Build the UI and release server first.' >&2
    exit 1
}
if [ -e "$dir/daniel" ]; then
    echo 'Existing output. If the producer is running, start only target/release/resa --local-film. Otherwise move the old output aside first.' >&2
    exit 1
fi
if [ ! -f "$dir/daniel.mp4" ]; then
    if [ ! -f "$dir/daniel.webm" ]; then
        tmp=$(mktemp "$dir/download.XXXXXX")
        curl -fsSL --proto '=https' --max-time 300 --max-filesize 30000000 \
            https://upload.wikimedia.org/wikipedia/commons/5/5f/WIKITONGUES-_Daniel_speaking_Farsi.webm \
            -o "$tmp"
        mv -n "$tmp" "$dir/daniel.webm"
    fi
    ffmpeg -nostdin -n -v error -protocol_whitelist file -i "$dir/daniel.webm" \
        -vf scale=960:-2,fps=25 -c:v libx264 -preset fast -b:v 1600k -g 50 -bf 0 \
        -c:a aac -ar 48000 -b:a 96k "$dir/daniel.mp4"
fi
mkdir "$dir/daniel"
ffmpeg -nostdin -v error -protocol_whitelist file -stream_loop -1 -re -i "$dir/daniel.mp4" \
    -map 0:v:0 -map 0:a:0 -c copy -f hls -hls_time 4 -hls_list_size 24 \
    -hls_flags delete_segments+omit_endlist+temp_file "$dir/daniel/index.m3u8" &
producer=$!
cleanup() {
    if [ -n "${server:-}" ]; then
        kill -TERM "$server" 2>/dev/null || true
        wait "$server" || true
    fi
    kill -TERM "$producer" 2>/dev/null || true
    for n in 1 2 3; do
        kill -0 "$producer" 2>/dev/null || break
        sleep 1
    done
    kill -KILL "$producer" 2>/dev/null || true
    wait "$producer" || true
    mv -n "$dir/daniel" "$dir/daniel-$(date +%s)-$$"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
echo 'Preparing 36 seconds of replay…'
until [ -f "$dir/daniel/index.m3u8" ] && [ "$(grep -c ^#EXTINF "$dir/daniel/index.m3u8")" -ge 9 ]; do
    kill -0 "$producer" || exit 1
    sleep 1
done
target/release/resa --local-film &
server=$!
wait "$server"
server=
