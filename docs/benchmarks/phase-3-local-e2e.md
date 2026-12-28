# Phase 3 · Local validation on Apple M1

**Incomplete · 29 December 2026.** The recorded HLS test reached the native Persian worker, one in-process subscriber and WebVTT. There was no HTTP listener, WebSocket delivery or browser viewer. Do not use these measurements as whole-application results.

[Aggregate observations](phase-3-hls.json) · [Phase 2 dataset and model provenance](README.md) · [Setup](../guide.md)

## Environment and blockers

The starting remote main was fc74abb244da864871dd6bf324fcbbc7c3ac475a4908c1e2f9cf327a5d478e4d. Local main had no commits or remote and all source files were untracked. Checked the worker, Persian adapter, subtitle implementation and pipeline against remote main. No checkout or reset was performed. Same Apple M1 machine as Phase 2 (8 cores, 8 GB per previous inventory), Darwin arm64, macOS 27.2.1. Hardware sysctl and process listing were restricted this time.

- DNS failed for GitHub, crates.io, npm, Sepehr and IRIB Live. A [recorded Persian interview](https://commons.wikimedia.org/wiki/File:VOA_interview_with_Ketab_Corp%27s_founder.webm) was identified but its download also failed DNS. No authorized broadcast was ingested. All catalog entries remain disabled.
- Cargo lock generation, release build and test stopped fetching the pinned TinyASR Git revision. A scratch copy pointing to cached source failed offline resolution at tracing-subscriber. No substitute application lock was committed. The two cached compressed models matched both published Phase 2 checksums and decompressed local weights byte for byte.
- npm lock generation failed at hls.js. Normal build lacked vite/client. In a scratch copy TypeScript 5.9.3 passed and cached Vite 6.4.2 bundled the UI with hls.js 1.6.13 and Vazirmatn 33.0.3. The required Vite 7.3.6 install and distribution notices step remain unverified. Five Node timing tests passed, as did cargo fmt and three isolated release Rust tests covering Persian normalization, revisions and bounded lag. No full application test pass.
- A loopback bind probe returned EPERM. Chrome refused http://127.0.0.1:8080/ and browser automation disallowed local files. The standalone HTML was packaged, its module syntax checked and its embedded video probed. No browser screenshot, verified player URL, decoder stats, screen reader observation, wall-clock sync error or browser resource figures.
- A 30-minute full application run could not start. No evidence for idle load, memory growth, network throughput, reconnection, live-edge jumps or stability. Phase 2's interrupted soak is unrelated to this completed short recording.

## What ran

One trusted local VOD derived from the 36 HIGH ManaTTS recordings, in metadata order. Its generated waveform is a visual aid. FFprobe found H.264 at 640×360 and AAC mono 48 kHz in MPEG-TS, 40 four-second segments plus 1.68 s, ENDLIST, 161.68 s total. Audio started at 1.400 s, video at 1.421333 s. The 21.33 ms difference is a container start offset, not measured subtitle error.

FFmpeg paced this file with -re and the production audio filters. The benchmark read ashowinfo on stderr separately. The existing release recorded example received mono float32 PCM at 16 kHz, used one Persian TinyASR thread, the real subtitle feed and a single in-memory receiver. Its source matched the cached example and modules. It uses a relative sample clock, not the production supervisor's PTS anchoring or reconnect logic.

| Observation | Result |
| --- | ---: |
| FFmpeg first filter log after launch | 276 ms |
| Model and session setup in worker | 213 ms |
| First draft / first final since worker start | 468 / 6,897 ms |
| Worker elapsed / audio fed | 162.294 / 161.700 s |
| Recognition including publication and flush | 108.8937 s |
| Compute RTF / throughput | 0.6734 / 1.49 audio s per compute s |
| Frames / stale skips / PTS gaps | 1,617 / 0 / 0 |
| Mean / peak pending after dequeue, capacity 8 | 0.476 / 7 |
| Draft / final events | 368 / 43 |
| Median / p95 draft lag | 319 / 642 ms |
| Median / p95 final lag | 5,360 / 15,896 ms |

Worker launch followed FFmpeg launch by about 2 ms. First and last filter PTS were 22,400 and 2,608,000 ticks at 16 kHz, all steps 1,600. Log receipt includes process startup and pipe scheduling. Lag subtracts estimated cue end from worker elapsed at publication for nonempty text. Initial FFmpeg bursts and final flush affect this proxy. All 411 event IDs and sequences passed integrity checks with one epoch, ordered finals and 32 recent WebVTT cues.

| Process | Average CPU | Peak RSS |
| --- | ---: | ---: |
| Rust recorded example with TinyASR | 62.907% | 168.72 MiB |
| FFmpeg HLS demux and audio decode | 0.701% | 26.52 MiB |

Darwin wait4 user plus system CPU divided by elapsed observation (~162.92 s each), 100% per logical core. RSS is the individual high-water mark in bytes divided by 2²⁰. Neither mean RSS nor peak CPU was sampled. Peaks cannot be added to infer concurrent usage. No Axum or browser cost is included.

## Caption quality and playback

Using the pinned CSV reference and Phase 2 normalization (NFC, Persian kaf and yeh, punctuation to spaces, whitespace folding, preserving ZWNJ), final WER was **22/354 = 6.21%**, CER **23/1,877 = 1.23%** including spaces. The same edit counts as the earlier clean run do not imply identical hypotheses. Punctuation is excluded. This one reader includes formal language and names such as «دکتر کریمی». No new multi-speaker, news, conversational, numbers, music, noise or speed test. See Phase 2 for synthetic tempo and noise variants.

At 468 ms «این اتفاق» became «این اختلاس» at 767 ms and «این اختلال» at 1,087 ms. At 6,897 ms the worker finalized «این اختلال در زمره اختلالات خواب به شمار نمی‌رود.» for 240–4,280 ms of audio. The reference has a comma and semicolon. In clip 37-72 «او هر سال» became «او در سال». The ten-word grouping also left «از خدمات» attached to the preceding phrase. Sentence completeness needs more work.

| Player setting | Final available at cue start in offline projection |
| --- | ---: |
| Default live | Unknown. Zero-offset control 0/43 |
| 30 s | 43/43 |
| 60 s | 43/43 |

The compiled TypeScript selector replayed logged arrivals, retaining 33 events and using a perfect relative media origin. Default HLS latency is source-dependent. This projection uses no network, browser scheduling or playlist eviction. The separate retention check at 120 s missed one cue. Both server snapshot and browser history are count-bounded, so shorter sentences or reconnects can reduce coverage. Changing playback delay did not rerun recognition.

Try **30 seconds with final-only enabled** first on an authorized live feed with adequate history. No measured availability gain at 60 seconds here. No default changed. Delayed HLS.js playback now waits for a media offset before rendering or announcing captions, and warns on a short playlist. Approximate mode skips replay announcements. A stream without usable PTS may remain waiting. Native HLS does not implement this delay setting.

## Reproduce locally

Use the model and clean audio preparation in [Phase 2](README.md#reproduction) and the [developer guide](../guide.md#local-setup). Run from the project root with fresh output paths. The following commands target a fully provisioned machine. This run used the matching cached recorded executable via --worker and a scratch frontend via --dist.

```bash
set -euo pipefail
cargo build --locked --release --bin resa --example recorded
cargo test --locked
npm --prefix apps/web ci --ignore-scripts
npm --prefix apps/web run build
d=target/phase3
mkdir -p "$d/hls"
ffmpeg -nostdin -v error -f f32le -ar 16000 -ac 1 -i target/clean/audio.f32 \
  -filter_complex '[0:a]showwaves=s=640x360:mode=cline:colors=0x70eed1:scale=sqrt:r=25,format=yuv420p[v]' \
  -map '[v]' -map 0:a -c:v libx264 -preset ultrafast -g 100 -sc_threshold 0 \
  -c:a aac -ar 48000 -b:a 96k -hls_time 4 -hls_playlist_type vod -f hls "$d/hls/index.m3u8"
python3 scripts/hls_capture.py "$d/hls/index.m3u8" "$d/measurement"
python3 scripts/hls_results.py "$d/measurement" target/mana/metadata.csv
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs --outDir "$d/timing" apps/web/timing.ts
export RESA_TIMING_JS="$PWD/$d/timing/timing.js"
node --test apps/web/timing.test.cjs
node scripts/hls_timing.cjs "$d/measurement/events.tsv"
python3 scripts/replay.py "$d/measurement" --manifest "$d/hls/index.m3u8" --output "$d/resa.html"
```

Keep all raw data under ignored target/. For actual live validation, enable exactly one reviewed channel per the guide and run RESA_CONFIG=configs/local.toml target/release/resa. Use one tab sequentially at /, /?buffer=30 and /?buffer=60. Check the source window, actual live distance and PTS, compare WebSocket receipt and painted cue times against video frames, and collect browser process data separately. Use scripts/observe.py with the server PID and channel ID for server status. Repeat the selected mode continuously for at least 30 minutes, recording interruptions and elapsed time. These live steps remain pending.
