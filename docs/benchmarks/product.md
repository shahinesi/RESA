# RESA product validation · 29 December 2026

Apple M1, 8 GiB, arm64, macOS 27.2.1, Chrome 159, FFmpeg 7.1.1 and Rust 1.91.0. Started at GitHub main 78b2a78. [Source investigation and attribution](../channel-sources.md) · [181 samples](product-m1.csv) · [Private staging](../staging.md).

## Playback and isolation

One visible Chrome viewer played a rolling 960 × 540 H.264/AAC replay of Wikitongues and Tushar Rakheja's Daniel speaking Farsi. A second worker ingested the ManaTTS excerpt from the [Phase 4 test](phase-4-multichannel.md). Both used the local Persian TinyASR model and the original synchronization, segmentation and queue code. Neither was a live TV station. No broadcast or recorded speech was added to the repository.

Chrome switched A → B → directory → A. Each subscription upgraded with 101. The transcript cleared on exit, captions matched finals for the selected channel and the previous subscriber count returned to zero. Search by ID, categories, keyboard focus, shortcut controls, fullscreen, settings persistence and RTL passed. The home page had no document overflow at 1440, 1250, 1024, 768, 390 and 360 CSS pixels. The player also passed at 768, 390 and 360. Axe-core 4.14.1 reported no violations on home, light mode, settings and the player. Screen reader announcements were not tested with VoiceOver. Narrow screens were Chrome viewport tests on the Mac.

## Continuous sample

The 361.656-second window began after switching back to A. Chrome used the default 30-second HLS target with final-only enabled. All 181 two-second samples had a single subscriber on A, none on B, playback unpaused and readyState 4. The overlay had text at 161 samples and 91 distinct consecutive nonempty values were observed. These observations cannot establish complete speech coverage. The transcript reached 32 rows and stayed bounded. Video frame counters advanced from 19 to 9,055 with two drops. No browser exceptions, console errors or HTTP error responses were recorded.

| Process group | Mean CPU | Peak sampled CPU | Mean RSS (MiB) | Peak sampled RSS (MiB) |
| --- | ---: | ---: | ---: | ---: |
| Rust, both workers | 123.1% | 181.6% | 175.8 | 238.1 |
| Ingest FFmpeg children combined | 0.8% | 1.7% | 11.9 | 26.1 |
| Dedicated Chrome process tree | 7.3% | 59.0% | 311.8 | 563.3 |

CPU uses ps with 100% per logical core. Summed resident pages can be shared. The fixture producers and test runner are excluded. Rust RSS changed from 157.63 to 187.39 MiB over the window. A six-minute run does not rule out slow leaks.

| Metric | A | B |
| --- | ---: | ---: |
| Interval inference RTF from counter deltas | 0.659 | 0.700 |
| Peak queue counter (100 ms frames, capacity 50) | 18 | 16 |
| Maximum sampled queue wait (ms) | 1,533 | 776 |
| Late frames / overlap skips / enqueue timeouts | 0 / 0 / 0 | 0 / 0 / 0 |
| Reconnects | 0 | 1 |

A SIGTERM to B's ingestion process did not produce an observed exit. After checking its PID and parent again, SIGKILL forced it to exit. Recovery from the supervisor's retry entry to the first newly decoded audio took 1,900 ms including 1,686 ms of backoff. B's recognizer reset once. A stayed on the same worker and advanced 361.6 seconds of processed audio. Counters do not include media never delivered during the interruption. On server shutdown both ingest children exited and both workers logged a stop.

Estimated final generation lag from 47 sampled final updates on A had median 2,734 ms, range 1,954–10,689 ms. On a changed last-final timestamp the probe read the newest final, converted the latest input PTS to milliseconds, subtracted the final end PTS and corrected for wall time since final emission. This assumes steady ingestion and may miss intermediate finals. The CSV holds the latest estimate between updates. This is neither viewer delay nor an annotated synchronization error. No claim is made about word accuracy. The release was rebuilt after this window for a Clippy cleanup, optional second fixture detection and updated catalog references.

## Reproduction and quality gates

Use the model setup in the [guide](../guide.md). Run the second local producer described in Phase 4 before the film launcher for the switching test. Use fresh output directories. The original film was converted with h264_videotoolbox, and the portable launcher uses libx264 if no converted MP4 is cached.

~~~sh
npm --prefix apps/web ci --ignore-scripts
npm --prefix apps/web run build
npm --prefix apps/web audit
cargo test --locked --all-targets
cargo clippy --locked --all-targets -- -D warnings
cargo build --locked --release --bin resa
RESA_MAX_ACTIVE_CHANNELS=2 scripts/film-demo.sh
~~~

On this Mac Cargo used the existing verified local source substitution at target/validation/source.toml with --config for the pinned TinyASR revision. The test runner needs Chrome and optional test tools only. Use a separate terminal with no other viewer.

~~~sh
npm install --prefix target/product --ignore-scripts playwright-core@1.66.1 axe-core@4.14.1
NODE_PATH="$PWD/target/product/node_modules" RESA_AXE=1 node scripts/acceptance.cjs
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs --outDir target/product/js apps/web/timing.ts apps/web/continuity.ts
RESA_CONTINUITY_JS="$PWD/target/product/js/continuity.js" RESA_TIMING_JS="$PWD/target/product/js/timing.js" node --test apps/web/*.test.cjs
~~~

18 Rust and 11 frontend tests passed. Release, Clippy with warnings denied and the frontend build passed. Vite still warns about the separately loaded HLS bundle size. npm audit initially reported a critical dev-server issue. After Vite 7.3.8 the audit returned zero findings. An OSV batch query covering 168 public Cargo package versions and Git revision entries returned no matches. Neither audit assesses native binaries, operating system packages or model files.

Docker Compose 5.0.1 validated the staging environment with docker-compose --env-file deploy/staging.env.example config -q. Docker Engine was unavailable on the default socket. Image build, Linux container execution and rollback remain untested. Nginx 1.27.5 passed nginx -t and served the host application via a temporary loopback certificate with curl --cacert. Home, health and readiness returned 200, channel status returned 403. The proxy was stopped after testing. No deployment took place.
