[← RESA](../README.md) · [راهنمای فارسی](guide.fa.md)

# Developer guide

## Design

```mermaid
flowchart TD
  A[Official public HLS] -->|Direct playback| B[Persian static player]
  A --> C[FFmpeg audio extraction]
  R[Validated TOML registry] --> S[Channel supervisor]
  S --> C
  C -->|bounded queue| D[Native TinyASR session]
  D --> E[Timed caption revisions]
  E --> F[Ring and recent history]
  F --> G[Axum WebSocket]
  F --> H[JSON and WebVTT]
  G --> B
  H --> B
```

One Rust 2024 application uses Tokio, Axum, Tower HTTP, Serde and structured tracing. Modules under src/ cover registry, pipeline, ASR, subtitle state and API. The local Mac producer uses VideoToolbox for HLS. The static TypeScript site in apps/web uses Vite, CSS, local Vazirmatn and dynamically imported HLS.js. The native live producer uses Node and installed Chrome at runtime. See [architecture](architecture.md).

## Local setup

Use Rust 1.91 or a compatible newer stable toolchain with rustfmt and clippy, Git, FFmpeg with HTTPS/HLS, Node 22.22 and npm. Python 3 is only needed for evaluation. Docker Compose v2 is optional. Run commands from the repository root.

For native live TV install Google Chrome, a macOS FFmpeg build with VideoToolbox, and the [recognition models](#native-persian-recognition). Run these commands on a new checkout and after source or dependency updates.

```sh
scripts/install-live-models.sh
npm --prefix apps/web ci --ignore-scripts
npm --prefix scripts/live ci --ignore-scripts
npm --prefix apps/web run build
cargo build --locked --release --bin resa
target/release/resa --live
```

Open [TV1](http://127.0.0.1:8080/#watch/tv1). For subsequent starts use `scripts/live-mac.command`. The shortcut uses the existing build when present. Stop with Ctrl+C. The default one-slot limit queues a different station if someone else is still watching. When switching, allow three seconds for the previous channel to release its slot. Chrome may require a click to enable sound.

To explore the directory without a producer, run the binary without flags. Visit http://127.0.0.1:8080. For hot reload, leave Rust running and use `npm --prefix apps/web run dev` in a second terminal. Vite proxies /api including WebSocket upgrades. For separate static hosting serve apps/web/dist and reverse proxy /api on the same origin. Preserve Host. Never point RESA_WEB at the repository root.

| Variable | Default | Meaning |
| --- | --- | --- |
| RESA_BIND | 127.0.0.1:8080 | HTTP listener |
| RESA_CONFIG | configs/channels.example.toml | Trusted operator registry |
| RESA_MODELS | models | Uncompressed weights directory |
| RESA_WEB | apps/web/dist | Public static files only |

<a id="native-persian-recognition"></a>

## Native speech recognition

Run `scripts/install-live-models.sh` from the repository root. It retrieves the [pinned TinyASR packs](https://huggingface.co/TelegramMessenger/TinyASR/tree/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models), checks SHA-256 before and after decompression and installs into `RESA_MODELS` (default `models/`). Existing files are verified and never overwritten. Use a fresh directory for a different revision. Keep weights out of Git.

| Source language | Channel IDs | Pack |
| --- | --- | --- |
| `en` | `presstv`, `ifilmen` | `en-es-it-pt.tzf` |
| `ar` | `alalam`, `alalam-syria`, `alkosar`, `ifilmarabic` | `ar.tzf` |
| `es` | `hispan` | `en-es-it-pt.tzf` |
| `fa` | All remaining channels by default | `fa.tzf` |

The server also needs `silero_vad.onnx`. Each active station loads one pack and selects one language from `[channels.source].language` in the TOML catalog. The [pinned Rust runtime](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) receives 16 kHz mono float PCM on one inference thread. A replacement recognition session uses the same language. Programme language changes are not detected automatically. Transcription can be inaccurate on mixed or unsupported speech.

The list exposes `channel.source.language`. Status, WebSocket events and JSON history expose `language`. The overlay and transcript use that language's direction. If an optional pack cannot load, local video continues and `metrics.caption_error` reports `model_unavailable`. Install the pack and reopen the channel after the last viewer leaves and releases the session. [Live checks](benchmarks/live-languages.md)

## Enabling a source

The steps below are for separately licensed public sources. The native `--live` mode always binds to loopback, ignores public overrides and gets fresh player sessions on demand. See the [channel inventory](live-inventory.csv) and [validation report](benchmarks/native-live.md).

1. Obtain permission for direct playback, audio ingestion, transcription and caption publication. Verify geography, terms, CORS on every resource, TLS, rendition timelines and a continuous audio track. Record reviewer, date, scope, expiry and evidence in a private register.
2. Copy the example with `cp -n configs/channels.example.toml configs/local.toml`. In one entry set reference to the reviewed official page, playback to its authorized direct public HTTPS HLS URL and evidence to a non-secret review identifier. Set protocol to hls. Signed, query-bearing, private and DRM inputs are outside this version.
3. Set availability, authorization and compatibility independently. Allowed values are verified, unavailable, requires_authorization, unsupported and unverified. Only set enabled to true when all three are verified. Disabled entries must omit playback. Add further entries with unique lowercase ASCII IDs containing letters, digits or hyphens, Persian names and categories.
4. Start with `RESA_CONFIG=configs/local.toml cargo run --locked --release --bin resa`. Restart after changes. Remove playback and disable on expiry. These declarations are operator attestations, not automatic license verification.

## Contract v1

| Method and path | Result |
| --- | --- |
| GET /api/v1/channels | Array of {channel, live} with registry fields except evidence |
| GET /api/v1/channels/{id} | One directory entry |
| GET /api/v1/channels/{id}/status | Phase, frame time, model load, inference and subtitle totals, queue and socket counters, RTF |
| GET /api/v1/channels/{id}/subtitles | At most 32 finals and the current partial in presentation order |
| GET /api/v1/channels/{id}/subtitles?format=vtt | UTF-8 WebVTT snapshot of finalized cues on source PTS, not a segmented HLS playlist |
| WS /api/v1/channels/{id}/live | Read-only text frames with snapshot then live updates |
| GET /api/v1/health | Process liveness, HTTP 200 |
| GET /api/v1/ready | HTTP 200 if any worker processed a frame within five seconds and is live, otherwise 503 |

Unknown IDs return 404. Unsupported history formats return 400. An inconsistent browser Origin returns 403. Disabled channels expose metadata and empty history. A subscription alone never starts a worker. Example schema with illustrative data:

```json
{"version":1,"event_id":"tv1-100-8","channel_id":"tv1","event_type":"partial","text":"سلام","start_ms":83500,"end_ms":83900,"is_final":false,"sequence":8,"segment_id":4,"epoch":1}
{"version":1,"event_id":"tv1-100-9","channel_id":"tv1","event_type":"final","text":"سلام ایران","start_ms":83500,"end_ms":84500,"is_final":true,"sequence":9,"segment_id":4,"epoch":1}
```

Replace an open segment by segment_id. An empty partial clears it. Finals are immutable. Sequence increases within a channel boot. Snapshot frames add replay=true. Deduplicate by event_id, reset on boot or epoch changes, and tolerate gaps after lag. The event ID suffix is the sequence after the last hyphen. Broadcast capacity is 64 events. Lag or a two-second send timeout disconnects the reader. Reconnect with backoff. No durable replay.

## Timing and accessibility

FFmpeg -copyts and ashowinfo pair 100 ms frames with 16 kHz sample ticks. Cue times are source milliseconds from the first PTS plus estimated word offsets grouped into segments. They are not wall time. A jump over 50 ms from the expected next frame starts another session. Short repeated reconnect windows are skipped up to 30 seconds. The direct-source queue discards frames older than 850 ms. Local TV allows 100 frames and 10 seconds of queue age. A full local queue can wait up to one two-second segment to admit the next frame. Silence is processed by the native VAD.

HLS.js maps currentTime through initPTS/timescale per discontinuity with MPEG-TS wrap handling. This requires aligned renditions. Native playback without a reference uses arrival timing and skips historical overlays. Different live edges, pauses, missing PTS, alternate renditions or late recognition can produce gaps or drift. FFmpeg metadata format changes or missing timestamps can cause a restart. Validate every feed. No frame-accurate or word-accurate guarantee.

Search by name, filter by category, toggle captions and transcript, change type size, color, background opacity, placement, contrast and delay. Preferences stay in the browser. The transcript announces final lines. Keyboard controls and reduced motion are supported in the source. See [manual accessibility checks](validation.md).

## Checks and performance

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked --all-targets
cargo build --locked --release --bin resa --examples
npm --prefix apps/web run build
docker compose config
docker compose build
```

For a local test, follow the [recorded single-input workflow](benchmarks/README.md). Multi-user testing is deferred. The 2–4 second latency goal has not been verified end to end.

Use the final-only setting to hide drafts. For HLS.js, append `?buffer=30`, `?buffer=60` or `?buffer=120` to request a live-edge distance in seconds. This requires a long enough upstream playlist, aligned timestamps and sufficient caption history. Native HLS may ignore this. The default target is 30 seconds. Put the query before the route, as in [TV1 with the default delay](http://127.0.0.1:8080/?buffer=30#watch/tv1). Changing playback delay does not change model context.

When live playback starts, the status below the video distinguishes waiting for TinyASR to produce a final line from waiting for the picture to reach an already prepared line. The CC control hides the overlay while the transcript stays available. A connection alone cannot establish that a line appeared. [The 46-channel follow-up](benchmarks/captions-30.md) checks visible lines against final events during moving video.

After the last viewer leaves and the local worker stops, the next session starts without any previous audio or caption timestamps. Counters such as `metrics.audio_ms` are cumulative for the server process. Use the difference between samples to measure new audio.

## Single-host deployment

Generate and review both locks first. The multi-stage build requires them. The default Compose settings expose loopback only. The sample catalog can run with an empty models directory. Supply real weights before enabling a channel.

```sh
mkdir -p models
docker compose up --build
# For a reviewed registry in a later run:
RESA_CHANNELS=./configs/local.toml RESA_WEIGHTS=./models RESA_PORT=8080 docker compose up
```

Mount inputs readable by UID 65532. Check /api/v1/health and /api/v1/ready independently. SIGTERM stops ingestion and drains workers. Use a single owner per channel. Configure HTTPS, origin checks, egress filtering and resource limits as described in [SECURITY.md](../SECURITY.md) before exposing any service.

## Rights and contributions

RESA-authored code uses [GPL v3 only](../LICENSE). See the [dependency inventory](dependencies.md) for separate engine, model, font, frontend and FFmpeg obligations. Complete the locked review before redistribution. See [CONTRIBUTING.md](../CONTRIBUTING.md).
