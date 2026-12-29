# Phase 3.1 · Native macOS and browser validation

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
