# Production hardening audit

## Scope and evidence

The development host was a MacBookPro17,1, Apple arm64, 8 GiB RAM, 8 logical CPUs, macOS 27.3.1. Rust 1.91.0 and Node 22.23.3 were used. Tests used the native release server, Google Chrome, real publisher streams and native TinyASR. No recognition quality benchmark or model retraining was performed.

The catalog and publisher mapping contain 68 unique matching IDs. The [publisher page check](benchmarks/hardening-registry-pages.csv) returned HTTP 200 for all 68 pages through the system curl trust store. This establishes page reachability only. The [previous per-channel playback evidence](live-inventory.csv) and [native playback report](benchmarks/native-live.md) cover the earlier implementation. Current representative runs are described below. Rights remain a separate review for each deployment.

The [fresh publisher-player scan](benchmarks/hardening-source-evidence.csv) also observed advancing HLS manifests for all 68 catalog entries. FFprobe identified H.264 video and AAC audio in each sample. FFmpeg decoded at least 64,000 bytes of 16 kHz mono float PCM for every entry, and the publisher player's video clock and audio counters advanced. The extra `ifilm-direct` row is an alternate source. These are point-in-time publisher checks, and do not establish continuous RESA playback.

## Repository and merge history

PR #3 merged into `design/resa-broadcast` as commit `4436276`. The native live branch and the earlier Liquid Cinema branch are ancestors of that commit. PR #2 is an open draft targeting `main` from `design/resa-broadcast`. The hardening branch starts at the merged PR #3 commit. Preserve these branches and their historical work. The hardening PR targets the PR #2 head so the changes can be reviewed together. No unverified changes are merged into main.

## Findings and changes

- The previous container started the default server mode, omitted the live browser runtime and did not provide Linux encoding. The multi-stage image now includes Chromium, FFmpeg and Node, and starts `--live` as a non-root user. Linux uses software H.264 and macOS retains VideoToolbox.
- Network binding previously relied on loopback-only origin checks. Network binds now require a canonical configured origin and an explicit channel selection. An empty selection enables no sources. The selection is not evidence of rights. Selected language models must exist before a network-bound server starts.
- Repeated publisher failures could leave a connected viewer waiting for a disconnect. The producer now retries after a bounded cooldown. Restricted content remains stopped. Audio ingest retries also have a cooldown after repeated failures.
- Live rolling HLS audio ingest showed repeated 15-second stalls during concurrent testing. Experiments with faster input pacing and packet flushing did not resolve the fault. The experimental input flags were reverted. The approved recognition and segmentation code is unchanged. See the [failure fingerprint](production-hardening-failures.md).
- Browser shutdown now closes stdin, waits for exit and kills an unresponsive child after a timeout. Pooled browsers close concurrently at shutdown. Node clears its idle timer when shutting down.
- Compose uses a read-only root, bounded temporary and shared memory, PID and resource limits, an init process, bounded logs and restart policy. Models are read-only external mounts.
- Added origin and channel-selection regression tests, native Chrome measurement and layout scripts, a registry check and Linux CI build and Chromium smoke tests.

## Validation

Rust formatting, tests, Clippy, release build, frontend tests, frontend production build, Node tests and Compose configuration validation were executed successfully on the Mac. The native Rust build used the locally cached pinned TinyASR revision. The CI workflow is configured to build the image on Linux when GitHub Actions is available.

Docker Engine was unavailable on the Mac. The local build failed to connect to `unix:///var/run/docker.sock` with `no such file or directory`. The standalone `docker-compose config -q` succeeded. The [Linux CI run](https://github.com/shahinesi/RESA/actions/runs/52907606771) passed Rust and web checks, built the production image, and launched Chromium in a read-only container with the configured isolation options. The smoke test opened a blank page. Live publisher capture, server startup with provisioned models, resource limits under load, and ARM64 builds remain unverified. Real publisher access from the deployment network also needs validation.

The first CI checkout failed before any build step. This repository uses 64-character SHA-256 Git object IDs, and checkout initialized a SHA-1 repository. A controlled local SHA-256 initialization and fetch of the PR merge ref succeeded. The workflow now initializes the matching object format and verifies the event revision before running checks. See the [failure fingerprint](production-hardening-failures.md).

## Resource and recovery results

The controlled half-open trial used native Chrome with a 30-second buffer. TV1 and TV2 both played video and decoded audio, and final captions were observed on screen. The planned TV1 audio-process interruption recovered in 5,349 ms. The two-channel phase then encountered an unplanned TV2 ingest timeout. The test stopped before the four-channel phase. This is an open release blocker.

The measurements below describe the experimental build with faster pacing and packet flushing. Those input changes were reverted after the failure. They are not measurements of the final code. Each phase sampled every five seconds for up to 60 seconds. CPU is summed macOS process percentage, with 100% representing one logical core. Viewer Chrome is included in the total.

| Channels | Samples | Process | Mean CPU % | Mean RSS MiB | Peak RSS MiB | RSS change MiB |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 12 | rust | 39.1 | 61.2 | 89 | -37 |
| 1 | 12 | ffmpeg | 8.9 | 63.5 | 76 | +7 |
| 1 | 12 | browser | 91.9 | 512.0 | 576 | +87 |
| 1 | 12 | other | 1.0 | 33.0 | 41 | +5 |
| 1 | 12 | viewer | 6.2 | 478.9 | 508 | -34 |
| 1 | 12 | total | 147.1 | 1148.7 | 1259 | +28 |
| 2 | 10 | rust | 32.7 | 105.9 | 174 | +61 |
| 2 | 10 | ffmpeg | 14.0 | 115.3 | 148 | +46 |
| 2 | 10 | browser | 343.3 | 1020.7 | 1120 | +215 |
| 2 | 10 | other | 2.2 | 61.8 | 67 | +12 |
| 2 | 10 | viewer | 14.0 | 501.4 | 525 | -2 |
| 2 | 10 | total | 406.0 | 1805.1 | 2015 | +332 |

| Channels | Live channel samples | Caption matches | Foreign cues | First / last audio ms |
| ---: | ---: | ---: | ---: | --- |
| 1 | 11/12 | 5 | 0 | 19600 / 85900 |
| 2 | 18/20 | 8 | 0 | 124500,26100 / 178500,62100 |

The browser process group contains publisher Chrome. The Rust group includes native TinyASR. The status metrics report inference wall time, so separate TinyASR CPU and resident memory were not measured. Four-channel resource usage remains unmeasured.

Chrome layout checks passed at 390 × 844, 1440 × 900 and 3840 × 2160. The home and directory had no horizontal overflow, and the directory contained 68 cards at each size. The isolated test server and its two direct publisher children exited after SIGTERM. A full switching, browser offline recovery and longer stability acceptance run remain blocked by the ingest fault.

Do not deploy or merge this branch as production-ready until the ingest fault is resolved and the full 1/2/4-channel run passes.

## Limitations and operations

TinyASR runs in the Rust process. Its model memory cannot be isolated from the Rust heap by process RSS. The status API provides measured inference wall time and audio duration, not separate TinyASR CPU time. Browser and FFmpeg child CPU and RSS are sampled separately. RSS sums can double-count shared pages. CPU percentages are the operating system's `ps` values and can exceed 100% across cores. Results exclude unrelated processes and do not establish server capacity.

Public redistribution permission has not been established by technical tests. The default deployment selection is empty. Follow the [deployment guide](staging.md) for origin, rights, model mounts, network isolation and rollback. Publisher changes, geographic restrictions and protected streams can still prevent playback.
