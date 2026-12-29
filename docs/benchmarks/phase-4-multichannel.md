# Phase 4 · Multi-channel validation on Apple M1

The local Mac ran two independent RESA workers with native Persian TinyASR and one visible Chrome viewer. The channel directory also included ten official entries. The two test inputs were rolling HLS replays made from different portions of the CC0 ManaTTS fixture. The interface labels these as recordings. [Official source review](../channel-sources.md)

## Environment and checks

- Apple M1, arm64, 8 GiB. macOS 27.2.1, Rust 1.91.0, FFmpeg 7.1.1 and Chrome 159.
- Tested from GitHub main 76ea1cf, which includes the validated Phase 3.1 commit e1d1b31. The working tree began clean. The Phase 3.1 source, sentence grouping, timing helpers, subtitle recovery queue and protocol tests were included in regression validation.
- Release build and frontend production build passed. The Rust suite passed 15 tests, including startup admission, duplicate worker rejection and sequential WebSocket isolation. The 11 frontend timing and continuity tests passed.
- With a limit of one, the second enabled entry returned capacity status with no child PID. SIGTERM reaped both observed ingest children from a preceding two-worker run.

## Browser and fault recovery results

Chrome 159.0.8154.113 ran one visible viewer sequentially across the two sources. Both workers were live before the switch. Force-stopping B's ingest child put B in reconnecting state. The supervisor scheduled a 1.304-second backoff. B replaced its ingest PID, reset its recognizer session once and resumed final output. Its skipped-frame counter increased by 24. This counter also includes overlapping frames. A kept the same PID and recognizer session, reported zero reconnects and advanced its decoded audio from 41.3 to 71.1 seconds during the test.

The browser closed the A subscription and recorded one B subscriber. All 47 captured events on B's socket carried B's channel ID and the visible caption matched a final on that socket. WebSocket handshakes returned 101. At the final sample video had decoded 67 frames with zero drops. No failed HTTP responses or page exceptions were captured. The checks covered RTL and Persian page language, search by English ID, category filtering, visible keyboard focus, keyboard selection, settings dismissal with Escape, persistent subtitle font and final-only mode, fullscreen, and a 390 px layout without document overflow. VoiceOver was outside this browser test.

| Point-in-time measurement | Result |
| --- | ---: |
| Shared Rust process | 127.7% CPU / 183.1 MiB RSS |
| Ingest FFmpeg A | 0.6% CPU / 6.7 MiB RSS |
| Ingest FFmpeg B | 0.6% CPU / 7.7 MiB RSS |
| Chrome process tree | 69.3% CPU / 457.9 MiB summed RSS |
| Cumulative inference RTF A / B | 0.679 / 0.669 |
| Peak queue A / B | 16 / 23 frames out of 50 |

Process CPU uses 100% per logical core. These are point samples from ps. Chrome RSS can double-count shared pages. CPU/RSS excludes the two fixture producers. RTF includes each channel's inference counters since startup.

## Reproduce the local demonstration

Run from the repository root with the Persian model in models/ and the Phase 3 speech-only HLS fixture available. The first two commands create private rolling test sources. Run each producer in its own terminal. Use fresh output directories for each run.

```bash
mkdir -p target/phase4/media
ffmpeg -nostdin -protocol_whitelist file -ss 48 -i target/phase3/hls/index.m3u8 \
  -t 87 -c copy -f hls -hls_time 4 -hls_list_size 0 target/phase4/excerpt.m3u8
python3 scripts/rolling_hls.py target/phase4/media/demo-a
python3 scripts/rolling_hls.py target/phase4/media/demo-b --source target/phase4/excerpt.m3u8
```

After both playlists are available, build the release binary and web assets and start RESA. Allow about 40 seconds for recognition history before opening the viewer. On this Mac the Cargo builds used the previously verified local source replacement. See the [Phase 3.1 report](phase-3.1-local-browser.md).

```bash
cargo test --locked --all-targets
cargo build --locked --release --bin resa
npm --prefix apps/web run build
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs \
  --outDir target/phase4/js apps/web/timing.ts apps/web/continuity.ts
RESA_CONTINUITY_JS="$PWD/target/phase4/js/continuity.js" \
  RESA_TIMING_JS="$PWD/target/phase4/js/timing.js" node --test apps/web/*.test.cjs
RESA_MAX_ACTIVE_CHANNELS=2 target/release/resa --local-demo
```

Open [the local viewer](http://127.0.0.1:8080/?buffer=30) in Chrome and enable final-only captions. Use the category filter for the two replay entries. The status endpoint for each channel reports its worker. The existing observer script can sample each FFmpeg child and the shared Rust process without counting the Rust process twice.

## Coverage limits

The official Sepehr directory and TV1 and TV3 pages returned HTTP 200. No stable direct HTTPS playlist with verified rights and Chrome/FFmpeg compatibility was established for in-app use. The previous TV1 result remains documented under Phase 3.1. This phase validates the infrastructure with local replay and leaves the official entries unavailable in RESA.

New measurements cover one viewer and the controlled failure scenario. They do not establish maximum M1 capacity, long-session broadcast reliability or compatibility with every HLS rendition. Subtitle freshness reports elapsed time since a recognizer final, which can increase during silence. FFmpeg can omit local playlist reads from its diagnostic output. A missing attempt age means the request was not observed.
