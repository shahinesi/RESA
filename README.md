![RESA — a television showing Tehran beside an audio waveform](docs/media/resa.jpg)

<p align="center"><a href="README.fa.md">🇮🇷 راهنمای فارسی</a>　·　<strong>English</strong></p>

# رسا · RESA

**پیام، روشن برای همه.** Live Persian captions for authorized Iranian television. RESA serves a Persian RTL player and a read-only caption API. Speech recognition runs once per enabled channel. Video travels directly from the rights holder to the viewer.

**Local validation:** Native Persian TinyASR ran on 36 recorded ManaTTS clips. Streaming final text scored 22 word edits in 354 reference words (6.21% WER) and 1.23% CER. These numbers describe a short, single-speaker recording. The full server, browser and live TV path remain unverified. The example catalog contains eight discovery entries and **zero verified feeds**. Without an active worker, readiness returns 503 by design.

See the [Phase 2 report, reproducible commands and limitations](docs/benchmarks/README.md). Model files, recordings and local transcripts stay outside version control.

## How captions evolve

![Illustration of the Persian words for “Today it is raining in Tehran” appearing progressively before confirmation](docs/media/captions.gif)

This animation illustrates how a partial caption grows into a confirmed sentence. It uses example text and does not show measured recognition speed or a live broadcast.

## Design

```mermaid
flowchart TD
  A[Official public HLS] -->|Direct playback| B[Persian static player]
  A --> C[FFmpeg audio extraction]
  R[Validated TOML registry] --> S[Channel supervisor]
  S --> C
  C -->|8 frames max| D[Native TinyASR session]
  D --> E[Persian cue revisions]
  E --> F[Ring and recent history]
  F --> G[Axum WebSocket]
  F --> H[JSON and WebVTT]
  G --> B
  H --> B
```

One Rust 2024 application uses Tokio, Axum, Tower HTTP, Serde and structured tracing. Modules under src/ cover registry, pipeline, ASR, subtitle state and API. No database or video encoder. The static TypeScript site in apps/web uses Vite, CSS, local Vazirmatn and dynamically imported HLS.js. It needs no Node runtime after building. See [architecture](docs/architecture.md).

## Local setup

Use Rust 1.91 or a compatible newer stable toolchain with rustfmt and clippy, Git, FFmpeg with HTTPS/HLS, Node 22.22 and npm. Python 3 is only needed for evaluation. Docker Compose v2 is optional. Run commands from the repository root.

The initial source delivery lacks generated lockfiles. On a connected development machine generate them once, inspect the resolved graph and advisories, and commit reviewed lockfiles before a reproducible build. Do not regenerate them on normal installs.

```sh
cargo generate-lockfile
npm --prefix apps/web install --package-lock-only --ignore-scripts --no-audit --no-fund
cargo tree --locked
npm --prefix apps/web audit
```

After reviewing dependencies:

```sh
npm --prefix apps/web ci --ignore-scripts
npm --prefix apps/web run build
cargo run --locked --release --bin resa
```

Visit http://127.0.0.1:8080. For hot reload, leave Rust running and use `npm --prefix apps/web run dev` in a second terminal. Vite proxies /api including WebSocket upgrades. For separate static hosting serve apps/web/dist and reverse proxy /api on the same origin. Preserve Host. Never point RESA_WEB at the repository root.

| Variable | Default | Meaning |
| --- | --- | --- |
| RESA_BIND | 127.0.0.1:8080 | HTTP listener |
| RESA_CONFIG | configs/channels.example.toml | Trusted operator registry |
| RESA_MODELS | models | Uncompressed weights directory |
| RESA_WEB | apps/web/dist | Public static files only |

## Native Persian recognition

Review [TinyASR source](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) and [the model repository](https://huggingface.co/TelegramMessenger/TinyASR/tree/main/models). Select a compatible immutable model revision, read its terms and obtain the SHA-256 values for the compressed objects from a trusted source. Set MODEL_REV, FA_SHA256 and VAD_SHA256 before running this Bash block in a fresh directory under the project. It refuses to overwrite an existing model directory.

```bash
set -euo pipefail
: "${MODEL_REV:?}" "${FA_SHA256:?}" "${VAD_SHA256:?}"
[[ "$MODEL_REV" =~ ^[0-9a-f]{40}$ ]]
mkdir models
(
  cd models
  for f in fa.tzf silero_vad.onnx; do
    curl -fLSs --proto '=https' --proto-redir '=https' \
      "https://huggingface.co/TelegramMessenger/TinyASR/resolve/$MODEL_REV/models/$f.gz" -o "$f.gz"
  done
  printf '%s  %s\n' "$FA_SHA256" fa.tzf.gz "$VAD_SHA256" silero_vad.onnx.gz | shasum -a 256 -c -
  gzip -dk fa.tzf.gz silero_vad.onnx.gz
)
```

The pinned rlib exposes Models::load_file and Session::new with language fa. A dedicated blocking owner sets one inference thread, feeds mono f32 at 16 kHz and receives Partial (open plus tail) and Commit words. The optional paragraph formatter is off. No local unsafe code, C bindings, LLM or browser weights. The session borrows its model and is recreated after input discontinuities. File compatibility and inference speed require verification with the selected artifacts.

## Enabling a source

The research targets [Sepehr](https://sepehr.irib.ir/) and [IRIB Live](https://www.live.irib.ir/) could not be inspected from the implementation environment. The shared portal reference is a research lead. It is neither a verified per-channel page nor a media manifest. No private endpoints were used.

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

FFmpeg -copyts and ashowinfo pair 100 ms frames with 16 kHz sample ticks. Cue times are source milliseconds from the first PTS plus estimated word offsets grouped into segments. They are not wall time. A jump over 50 ms from the expected next frame starts another session. Short repeated reconnect windows are skipped up to 30 seconds. Audio older than 850 ms in the queue is discarded. Silence is processed by the native VAD.

HLS.js maps currentTime through initPTS/timescale per discontinuity with MPEG-TS wrap handling. This requires aligned renditions. Native playback without a reference uses arrival timing and skips historical overlays. Different live edges, pauses, missing PTS, alternate renditions or late recognition can produce gaps or drift. FFmpeg metadata format changes or missing timestamps can cause a restart. Validate every feed. No frame-accurate or word-accurate guarantee.

Search by name, filter by category, toggle captions and transcript, change type size, color, background opacity, placement, contrast and delay. Preferences stay in the browser. The transcript announces final lines. Keyboard controls and reduced motion are supported in the source. See [manual accessibility checks](docs/validation.md).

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

For a local test, follow the [recorded single-input workflow](docs/benchmarks/README.md). Multi-user testing is deferred. The 2–4 second latency goal has not been verified end to end.

Use the final-only setting to hide drafts. For HLS.js, append `?buffer=30`, `?buffer=60` or `?buffer=120` to request a live-edge distance in seconds. This requires a long enough upstream playlist, aligned timestamps and sufficient caption history. Native HLS may ignore this. The default keeps the player's timing. Changing playback delay does not change model context.

## Single-host deployment

Generate and review both locks first. The multi-stage build requires them. The default Compose settings expose loopback only. The sample catalog can run with an empty models directory. Supply real weights before enabling a channel.

```sh
mkdir -p models
docker compose up --build
# For a reviewed registry in a later run:
RESA_CHANNELS=./configs/local.toml RESA_WEIGHTS=./models RESA_PORT=8080 docker compose up
```

Mount inputs readable by UID 65532. Check /api/v1/health and /api/v1/ready independently. SIGTERM stops ingestion and drains workers. Use a single owner per channel. Configure HTTPS, origin checks, egress filtering and resource limits as described in [SECURITY.md](SECURITY.md) before exposing any service.

## Rights and contributions

RESA-authored code uses [GPL v3 only](LICENSE). See the [dependency inventory](docs/dependencies.md) for separate engine, model, font, frontend and FFmpeg obligations. Complete the locked review before redistribution. See [CONTRIBUTING.md](CONTRIBUTING.md).
