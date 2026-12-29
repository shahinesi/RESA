# Phase 3.1 · Persian captions in Chrome on Apple M1

## Live TV1 reconnect test · 29 December 2026

**Chrome kept displaying Persian captions through a controlled server restart.** One viewer watched TV1 with final-only enabled and a 30 s buffer target. The WebSocket reconnected in **2.022 s**. A buffered caption appeared **820 ms** after the restart signal, while the socket was still disconnected. [Timing data for all 14 transitions](phase-3.1-tv1-reconnect.csv)

| Measurement | Result |
| --- | ---: |
| Restart signal, Mac local time (UTC+03:30) | 11:21:21.408 |
| First to last of 41 post-restart player samples | 40.126 s |
| Samples playing with readyState 4 and nonempty text | 41/41 |
| Finals displayed from the pre-restart queue / new session | 6 / 8 |
| Displayed lines matching the latest transcript row | 14/14 |
| Median / maximum display lag from the model timestamp | 98.5 / 299 ms |
| Transcript rows at first / last sample | 28 / 32 |
| Dropped video frames during this window | 0 |

One playlist request failed with connection refused 153 ms after the signal. Buffered video continued playing. The first final received from the new session appeared at +18.857 s. The player subsequently logged pauses, seeks and waits outside the measurement window. This short recovery test does not establish uninterrupted viewing over a full program.

### Source and measurement

The Mac ran one [Sepehr TV1](https://sepehrtv.ir/live/tv1) source in headless Chrome and one visible RESA viewer. The local collector passed the playing element's audio and video through MediaRecorder to FFmpeg. It produced 768 × 432 H.264/AAC at 25 fps in a rolling playlist of 36 two-second segments. A separate FFmpeg process supplied PCM to native Persian TinyASR. No station was enabled in the shared channel registry. Rights for redistribution remain unverified. The local collector, session URLs, broadcast media and transcripts are excluded from Git.

The viewer stayed open as Axum was stopped and relaunched against the same rolling source. The CSV measures time from the restart signal to each caption DOM change. The first downloaded video segment had PTS 577.400 s and started 42 s into the initial playlist. Add 535.400 s to the browser media clock to obtain display PTS, then subtract the matching final's start time. The lag includes the configured caption handoff. It measures scheduling against TinyASR timestamps. There was no independently annotated speech reference for broadcast recognition accuracy or word-level synchronization.

### Failures and changes

- Before recovery handling, two gaps of approximately 35 and 34 seconds coincided with ingestion overload and a server restart. The player cleared queued finals when the recognizer session changed.
- Delayed playback now retains up to 128 cues on a compatible timeline, discards stale drafts and suppresses overlapping replay. Channel selection starts a fresh queue. The visible transcript still holds 32 lines. The recovery patch preserved the earlier phrase splitting, caption handoff and recognizer configuration.
- In a separate input interruption at 11:20:34, the supervisor restarted FFmpeg after a 1.995 s backoff. The recognizer reset count stayed at one, its initial session. The skipped-frame counter rose by 64 while replaying overlapping audio. This counter includes duplicate frames, so it cannot independently measure lost speech. The local TV reader starts six segments back and reads eight seconds immediately. Long outages can exhaust the retained media or caption queue.
- The final restart test followed a regression fix for slightly different end timestamps on replay. The first restart trial recovered in 2.484 s. It is excluded from the table above.

### Local verification

With a permitted, continuously updated local TV1 playlist at `target/live/hls/index.m3u8`, run the release binary with `--local-tv` and open one Chrome tab at `http://127.0.0.1:8080/?buffer=30`. Select final-only and allow history to accumulate. Restart only the local server while keeping the source and viewer running. The flag serves the supplied local playlist on loopback. It does not fetch the station on a fresh checkout.

The Mac used the temporary Cargo source configuration described below. A normal checkout can use the pinned Git dependency directly. The release build, formatting check, frontend build, 14 Rust tests and 11 frontend tests passed.

```bash
cargo fmt --check
cargo test --locked --all-targets
cargo build --locked --release --bin resa
npm --prefix apps/web ci --ignore-scripts --no-audit
npm --prefix apps/web run build
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs \
  --outDir target/continuity/js apps/web/timing.ts apps/web/continuity.ts
RESA_CONTINUITY_JS="$PWD/target/continuity/js/continuity.js" \
  RESA_TIMING_JS="$PWD/target/continuity/js/timing.js" node --test apps/web/*.test.cjs
target/release/resa --local-tv
```

## Earlier 30-minute benchmark · ManaTTS replay

**Completed 29 December 2026, 10:19:02–10:49:03 UTC+03:30.** One local ManaTTS channel, one Chrome viewer, 1,800.699 seconds of continuous observation and 1,800.595 seconds of video progress. All 480 eligible final captions appeared and matched the latest history row. [Minute-by-minute measurements](phase-3.1-minutes.csv)

Use **`?buffer=30` with final-only enabled** for this replay. It preserved every measured final and kept the viewer closer to the live edge. The setting is a target. The median distance to the latest playlist end was **37.68 s** in the long run. Leave broadcast defaults unchanged until an authorized live channel is tested.

The source was the [Phase 3 recording](phase-3-local-e2e.md), a 161.68 s Persian speech waveform video looped through a rolling 24-segment H.264/AAC playlist. FFmpeg remuxed the source and a second FFmpeg process supplied mono 16 kHz PCM to native Rust TinyASR. Chrome decoded 640 px wide video with the element muted. No broadcast station, mock transcript, external inference service or additional load was used for the measured run.

## Player evidence

| Setting | Observation | Median distance to playlist end | Eligible finals displayed | Median / p95 display lag | Video drops |
| --- | ---: | ---: | ---: | ---: | ---: |
| 30 s | 1,800.699 s | 37.68 s | 480/480 | 100 / 238 ms | 33/45,015 |
| 60 s | 65.006 s | 60.45 s | 16/16 | 114 / 251 ms | 3/1,624 |

[30-second setting and transcript](phase-3.1-30.png) · [60-second setting and transcript](phase-3.1-60.png)

![Chrome showing the Persian waveform, caption and RTL transcript](phase-3.1-30.png)

- Axum returned 200 for the UI, health, readiness, channel list, status and HLS playlist. Chrome recorded HTTP 101 for each sequential connection. All 854 HTTP responses inside the long measurement window were 200. No console errors, failed requests, playback waits after startup, socket reconnects or sequence gaps occurred in that window.
- All 1,787 video samples showed active playback, readyState 4, RTL caption direction and final-only enabled. History reached its 32-row limit. The socket delivered 4,003 partial and 476 final events during the window. Already buffered finals can display during the run, and newer ones can be scheduled beyond its end. Snapshot sequence numbers omit superseded drafts.
- The first nonempty partial appeared **0.971 s** and first final **18.564 s** after starting the rebuilt server. The first processed audio was observed at 0.759 s. Model initialization took 211 ms. These are startup observations from polling status and subtitles roughly every 25 ms, before the delayed viewer joined. They depend on the speech at join time.
- For synchronization, match each nonempty caption DOM mutation to the nearest received final with identical text. Compare video.currentTime plus the MPEG-TS origin with start_ms. The first fetched video PTS was 9,608.541 s in segment 2401, 64 s into the initial playlist. Across 480 starts, mean lag was 107 ms and maximum 265 ms. Count starts from the first playing sample with text and history through 300 ms before the last video position. This measures scheduling against model timestamps, without independent phonetic annotations or a physical screen latency measurement.
- Playlist edge estimates sum EXTINF durations through each latest segment and extrapolate the nearest following video sample back to receipt within 1.05 s. The long run had 403 estimates spanning 34.71–39.54 s. The shorter comparison used 10 estimates. Neither measures capture-to-screen delay.

## Resource use

360 samples at approximately five-second intervals. Process CPU uses 100% per logical core. Process memory is RSS in MiB. Growth compares the last 12 samples with the first 12. Chrome includes descendants of the dedicated visible browser. The process sum can count shared pages multiple times and excludes monitoring tools and the Python launcher. System figures include all other Mac activity and use whole-machine CPU and top's used memory.

| Component | Mean / peak CPU % | Mean / peak MiB | Change MiB |
| --- | ---: | ---: | ---: |
| Rust including ASR | 63.95 / 92.5 | 109.62 / 188.83 | −7.27 |
| FFmpeg ingestion | 0.40 / 0.8 | 5.37 / 5.97 | −0.21 |
| FFmpeg rolling source | 0.29 / 1.3 | 6.36 / 10.31 | −1.62 |
| Chrome | 6.42 / 62.8 | 306.90 / 601.08 | −144.01 |
| Application process sum | 71.05 / 126.0 | 428.25 / 749.36 | −153.10 |
| Whole Mac | 40.86 / 99.28 | 7,513.62 / 7,568 | +10.08 |

Inference RTF **0.688** from counter deltas over 1,796.9 s of processed audio. Mean sampled queue depth 1.30 frames, p95 4, sampled maximum 22 of 50. Queue wait p95 183 ms, sampled maximum 1,050 ms. All status samples reported one client. Audio skips, resets and reconnects increased by zero. Lifetime counters including the interrupted run stayed at 18, 11 and 5 respectively. Drops are video playback quality counter differences. RSS decreased overall, which cannot rule out a slower leak.

## Execution and reproduction

The shell ran under ChatGPT's bundled Codex on macOS 27.2.1 arm64, Apple M1, 8 GiB. GitHub DNS resolved, HTTPS returned 200 from GitHub, index.crates.io and registry.npmjs.org, and IPv4 and IPv6 loopback listeners succeeded. No permission, firewall or CLI changes were necessary. Rust/Cargo 1.91.0, FFmpeg 7.1.1, Python 3.12.4, Node 22.23.3, npm 10.9.9, Vite 7.3.6 and Chrome 159.0.8154.113.

The original Git metadata was empty SHA-1. Compared GitHub blob IDs against main 753057d, two commits after a2544fb. Backed up metadata and local work, configured SHA-256 for the empty repository, fetched the verified shahinesi/RESA origin, then populated only the index and branch reference. Preserved local edits in src/main.rs, src/pipeline.rs and apps/web/main.ts and the local launcher.

The full TinyASR Git fetch included unrelated model assets and was stopped. The previous source cache differed from upstream. For this build, fetched the 25 package files from the pinned revision, verified Git blob IDs against its recursive GitHub tree, and used a temporary Cargo directory source replacement. Seeded the lock with the pinned Git package and let Cargo resolve the remainder. The committed lock retains the upstream Git URL and revision. The local source override and benchmark collectors remain under ignored target/validation. On a clean machine with normal Git access omit the two Cargo --config arguments to use the declared upstream source. The model hashes verified against the historical table below.

```bash
bash scripts/start-mac.command --check-files  # original Mac only
npm --prefix apps/web install --package-lock-only --ignore-scripts --no-audit
npm --prefix apps/web ci --ignore-scripts --no-audit
npm --prefix apps/web run build
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs --outDir target/validation/timing apps/web/timing.ts
RESA_TIMING_JS="$PWD/target/validation/timing/timing.js" node --test apps/web/timing.test.cjs
cargo fmt --check
cargo --config target/validation/source.toml build --locked --release --bin resa --example recorded
cargo --config target/validation/source.toml test --locked --all-targets
```

12 Rust tests and five browser timing unit tests passed. Vite warned about the 521 kB HLS chunk. With the local model files and Phase 3 VOD available, use separate terminals, a fresh stream directory and only one viewer. Wait for two complete segments before launching Axum and allow about 90 seconds of history before joining.

```bash
python3 scripts/rolling_hls.py target/phase31/stream
target/release/resa --mana
curl -fsS http://127.0.0.1:8080/api/v1/ready
curl -fsS http://127.0.0.1:8080/api/v1/channels/mana/status
```

The Mac-only startup collector wrapped the same release command. The visible Chrome collector used playwright-core 1.66.1, Chrome network events, a MutationObserver and getVideoPlaybackQuality. It selected final-only in settings. The resource collector used ps, top and the status API. These are the local commands with run-specific PIDs. To view manually instead, open http://127.0.0.1:8080/?buffer=30 in Chrome and select «فقط متن نهایی را نشان بده».

```bash
npm --prefix target/validation install --no-audit --ignore-scripts playwright-core
python3 target/validation/start.py
echo 60-check >target/validation/command
node target/validation/browser.cjs
# Later, in the same tab for the initial comparison
echo 30-soak >target/validation/command
# After the interrupted browser closed, start a fresh measurement
echo 30-ac >target/validation/command
node target/validation/browser.cjs
caffeinate -i -t 1900 python3 target/validation/resources.py 40731 38997 66615
python3 target/validation/analyze.py 30-ac
python3 target/validation/minutes.py
```

## Failures and limits

During the first build under load, three late audio frames caused recognizer resets and lost history. The local recording now permits 50 queued 100 ms frames and a 5 s wait. The HTTPS path keeps its eight frames and 850 ms threshold. An inline icon fixed the initial favicon 404.

The first long attempt was discarded. macOS logged clamshell sleep at 07:49:28 and wake at 08:11:08. A 635.5 s sample gap, source retries, an expired segment 404 and a transient two-client status were observed. No concurrent viewer test was launched. After the browser closed and clients returned to zero, a new single viewer ran on AC power. The successful interval excludes all earlier samples. The setup tests local replay only. Broadcast authorization, live network behavior, recognition accuracy on TV and screen-reader behavior remain unverified.

---

## Historical attempts before native execution

The following earlier notes are preserved as recorded. Their startup blockers and pending checks have been superseded by the measurements above.

**Blocked before server startup.** Full application observation time was **0 of 1,800 seconds**. No working browser URL, screenshot, WebSocket exchange or end-to-end performance measurement is available. The results below describe a separate recorded-input test.

## Environment and dependency recovery

On 29 December 2026, GitHub main was 04f14f4bcad1e41d06bef3106da4e26a59db42a68ba5513f8f4d5c72edd391e3. Local Git reported an unborn main with untracked files and no remote. No reset or checkout was used.

- macOS 27.2.1 arm64. Apple M1 and 8 GB from prior inventory. Hardware sysctl failed with EPERM. vm_stat initially reported 3,916 free and 81,763 inactive 16 KiB pages. Free pages alone do not measure available memory. Disk space started at 5.0 GiB available.
- Rust and Cargo 1.91.0, FFmpeg 7.1.1, Python 3.12. Default Node 20.20.0 and npm 10.8.2. Retried with installed Node 22.23.3 and npm 10.9.9.
- Both official portals, github.com, index.crates.io and registry.npmjs.org failed address resolution from the execution context. This does not diagnose the Mac's global DNS configuration. Cargo generate-lockfile, release build and all-target tests stopped fetching pinned TinyASR. Offline resolution with a scratch manifest using the cached source stopped at tracing-subscriber. The 336 MiB Cargo registry and 342 MiB npm cache were insufficient. npm reported ENOTFOUND online and ENOTCACHED for hls.js offline. The regular UI build lacked vite/client. No app lockfiles were generated.
- In scratch, TypeScript 5.9.3 checked the UI and Vite **6.4.2** bundled it with Vazirmatn 33.0.3 and hls.js 1.6.13. This excludes the notices step and does not validate the declared Vite **7.3.6** build. No dependency versions were changed. Five timing tests, three isolated release Rust tests (Persian text, revisions, bounded lag), one FFmpeg input isolation test and cargo fmt passed.
- The two compressed files matched the [Phase 2 hashes](README.md#reproduction). Decompression compared byte-for-byte with both local files. No weights were downloaded.

| Local file | SHA-256 |
| --- | --- |
| fa.tzf | a80a02ad9ebf8d07b44ab748f7117a76406dab060b4db24d919095e4aab18d8e |
| silero_vad.onnx | f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31 |

## Browser and server boundary

Binding 127.0.0.1:8080, 127.0.0.1:0, [::1]:8080 and [::1]:0 returned EPERM even in an independent socket probe. This fails before accepting traffic, independently of Axum or a port collision. No firewall, permissions or DNS settings were changed. Chrome returned ERR_CONNECTION_REFUSED. Health, readiness, catalog and WebSocket upgrade probes failed at TCP connection, without an HTTP status or 101 response.

The intended frontend and API share http://127.0.0.1:8080/ and http://127.0.0.1:8080/api/v1/ respectively. No live UI, console, network trace, player controls, captions, history, screenshots, decoding or accessibility behavior could be verified. The process listing was denied as well. CPU, RSS, total app cost, message rate, paint latency, drift, live-edge jumps, reconnects and long-run memory growth remain unmeasured. Native inference runs inside Rust. Do not add a second process RSS for TinyASR.

## What the recorded test established

No official TV stream was authorized or activated. The permitted [Phase 3 ManaTTS waveform VOD](phase-3-local-e2e.md) is a 161.68 s H.264/AAC recording. Its static ENDLIST cannot test a moving live edge. The new local fixture remuxes without re-encoding and writes a rolling MPEG-TS playlist with atomic updates. A paced 116 s source run completed. The media sequence advanced from 0 to 5 and the final window held 24 readable segments of 4 s each, totaling 96 s. This is fixture retention, not an observed player delay. Neither the default nor 30 s nor 60 s was measured in a browser. The 30 s preference is still provisional.

A separate 38 s audio capture during that run used the Rust FFmpeg argument builder, one cached native recorded worker and one in-process subscriber. The worker, adapter and subtitle sources matched the repository. No Axum supervisor, browser or WebSocket participated. FFmpeg began two segments behind the then-current edge. The source had only five segments when sampled just before starting extraction.

| Recorded path only | Observation |
| --- | ---: |
| Worker elapsed / input | 38.686 / 38.000 s |
| Session startup / first partial / first final from worker start | 204 / 401 / 19,532 ms |
| Compute including publication and flush / RTF | 24.5446 s / 0.646 |
| Frames / skipped | 380 / 0 |
| Mean / peak queued after dequeue | 0.316 / 5 |
| Draft / final events | 98 / 12 |
| First / last audio PTS at 16 kHz | 214,912 / 821,312 |

All 379 PTS increments were 1,600 ticks. All 110 event sequences were consecutive. The first final covered 160–4,320 ms relative to the extracted audio and read «اینکه رابطه هر مادر و کودکی با این حال هر». One commit may produce multiple ten-word cues. First audio PTS is a media coordinate, not wall-clock startup latency. No initial filter receipt time was sampled. These figures do not establish synchronization with video.

## Reproduction on a permitted Mac

Use the repository root, a writable Cargo/npm cache, network access and loopback bind permission. Use Node 22.23.3 if available. Generate lockfiles only when absent, then review changes before installing.

```bash
set -euo pipefail
test -f Cargo.lock || cargo generate-lockfile
test -f apps/web/package-lock.json || npm --prefix apps/web install --package-lock-only --ignore-scripts
npm --prefix apps/web ci --ignore-scripts
npm --prefix apps/web run build
cargo test --locked --all-targets
cargo build --locked --release --bin resa --example recorded
apps/web/node_modules/.bin/tsc --target es2022 --strict --skipLibCheck --module commonjs --outDir target/phase31/timing apps/web/timing.ts
RESA_TIMING_JS="$PWD/target/phase31/timing/timing.js" node --test apps/web/timing.test.cjs
```

**Official mode.** Follow the [source guide](../guide.md#enabling-a-source) with exactly one reviewed, enabled source. With the default disabled catalog, readiness 503 is expected. Start the server in one terminal.

```bash
RESA_BIND=127.0.0.1:8080 RESA_CONFIG=configs/local.toml target/release/resa
```

**Recorded mode.** Use only the trusted VOD generated by the Phase 3 commands. Start with a fresh output directory. Move prior test output aside after stopping its producer. Start this in a separate terminal and leave it running. Stop with Ctrl+C after testing.

```bash
python3 scripts/rolling_hls.py target/phase31/stream
```

For the isolated 38 s check, run the following after five complete segments appear. Timing depends on the starting segment. This replaces, rather than accompanies, the server test.

```bash
set -eo pipefail
rustc --edition 2024 --test scripts/rolling_audio.rs -o target/phase31/test-input
target/phase31/test-input
rustc --edition 2024 scripts/rolling_audio.rs -o target/phase31/audio
target/phase31/audio 2>target/phase31/filter.log | target/release/examples/recorded target/phase31/end.vtt >target/phase31/out.tsv
```

**Pending local integration.** The original Mac workspace also contains uncompiled changes to src/main.rs and src/pipeline.rs for a loopback-only `target/release/resa --mana` mode. They are withheld from main pending full build and runtime verification. Do not use that flag on a clean checkout. The normal server accepts only reviewed HTTPS streams. In the local workspace, build the changes first, start the rolling source, start the server with that flag after two segments and allow both media and transcript history to accumulate for at least 90 seconds before opening one tab. Do not run the separate recorded worker alongside it.

```bash
curl -fsS http://127.0.0.1:8080/api/v1/health
curl -fsS http://127.0.0.1:8080/api/v1/ready
curl -fsS http://127.0.0.1:8080/api/v1/channels
```

Use the same tab sequentially at /, /?buffer=30 and /?buffer=60. Inspect the existing browser WebSocket in DevTools for status 101, drafts, finals and sequence continuity. Avoid a second subscriber. Compare actual live edge minus currentTime with the requested delay and rendered cue PTS with the player media origin. Check final-only, contrast, history and recovery. Record server and FFmpeg status via scripts/observe.py and browser metrics separately. Track the remux producer separately from the application. Start the 30-minute timer only after one viewer has working video and captions. These steps remain pending.

## Recovery attempt · 29 December 2026

The workspace is on arm64 macOS, but the command context remains restricted. Host identity alone does not establish unrestricted execution. The permission request for a single loopback probe was rejected by the session's approval policy (sandbox approval disabled). No security controls were changed.

The local Git directory has an unborn main, no remote and no tracked files. The GitHub connector confirmed the repository identity and the supplied main commit. Comparing 55 text files against GitHub main identified differences in src/main.rs, src/pipeline.rs and apps/web/main.ts. The local files and earlier benchmark artifacts were preserved. Local Git metadata is read-only in this session.

### Commands and results

- DNS and HTTPS probes for github.com, index.crates.io and registry.npmjs.org failed at name resolution.
- Independent IPv4 and IPv6 loopback bind/listen probes on ephemeral ports returned EPERM.
- `cargo build --offline --release --bin resa` failed because the pinned TinyASR Git source was not cached.
- `npm --prefix apps/web install --package-lock-only --ignore-scripts --offline` failed with ENOTCACHED for hls.js.
- `cargo fmt --all -- --check` passed.
- Standalone Rust tests for scripts/rolling_audio.rs and src/pipeline/input.rs each passed.
- The five timing tests passed after compiling timing.ts with the available TypeScript compiler.
- A fresh scratch copy of the current UI passed TypeScript checking and bundled with cached Vite 6.4.2. This does not validate the declared Vite 7.3.6 toolchain. The notices step failed because the scratch hls.js package lacks LICENSE.

### Remaining validation

No full backend build, application startup, browser playback, WebSocket upgrade or live caption synchronization was verified in this attempt. No screenshots were captured. The 30-minute application soak has not started. CPU, RSS, browser metrics, synchronization error and memory growth remain unmeasured. The earlier recorded-input results above remain separate from end-to-end results.

Use the supported local Codex permission controls to allow the required network and loopback operations, or start a local session that permits them. Then generate the lockfiles, build and test the real application, and follow the recorded-mode procedure above with one viewer. Confirm 30-second and 60-second playback delays before choosing a default. Start the soak only after successful playback with real captions.

### Native launch preparation · 29 December 2026

Compared all 65 GitHub blobs at 2b1d441e255f7aae6320795bf387fd5a358a97b3ad6aaad68d9c89d819e758a8 against the Mac working directory using Git SHA-256 blob IDs. Only the two Rust files and browser module named above differed. The local Git metadata uses SHA-1, has no commits or remotes and is read-only in this session. No origin, checkout or history changes were made.

The Mac app contains a working bundled CLI even though the bare command was absent from PATH. The bundled entry point reported version 0.180.0-alpha.5.1. Its help lists workspace-write and on-request for new sessions. It cannot change the active parent process policy. The session does not allow sandbox approval requests, and controlling ChatGPT settings through the UI was denied. No system protections or permission settings were changed.

A local-only launcher for the unmerged ManaTTS code passed Bash syntax checking and its file-only preflight, including both model checksums. The native run requires a user-started Terminal on this Mac with ordinary DNS, HTTPS and loopback access. The launcher is intentionally absent from a clean checkout pending native execution.

```bash
bash -n scripts/start-mac.command
bash scripts/start-mac.command --check-files
# Pending native launch from the original Mac workspace
bash scripts/start-mac.command
```

The launcher is designed to build the declared dependency versions, serve the UI from an isolated output directory and open one Chrome tab after HTTP checks. The status log is a diagnostic trace. It does not time visible captions or establish a successful 30-minute run. No new browser or application measurements are claimed.
