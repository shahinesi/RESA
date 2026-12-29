# Local validation · Persian recordings · 28–29 December 2026

**Recommendation:** Keep native streaming with its existing full-context revisions. For a quality-first trial on an authorized HLS source with a long enough playlist, try final-only display with `?buffer=30`. Longer inference windows did not consistently reduce errors. See [Phase 3.1](phase-3.1-local-browser.md) for the live TV1 reconnect test and the separate 30-minute ManaTTS replay in Chrome.

## Scope and evidence

- Apple M1, arm64, 8 cores (4 performance and 4 efficiency), 8 GB RAM. macOS 27.2.1, Rust 1.91.0, FFmpeg 7.1.1, Python 3.12. Single model thread, one input at a time, no other viewers or fan-out tests.
- Official portal requests to [Sepehr](https://sepehr.irib.ir/) and [IRIB Live](https://www.live.irib.ir/) failed from this environment. No feed was activated. The tests below used permitted recordings only.
- Native [TinyASR source revision](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) was retrieved through GitHub and built locally in release mode. Verified the compressed Git blobs for Persian and Silero against the same revision. No model weights are in this repository.
- [ManaTTS sample data](https://github.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset/tree/5ee92110143b01cdf46ee27e0df1cb7ebb39a7f0/sample_data), CC0 as stated by the publisher. All 36 HIGH rows in metadata order, concatenated without added pauses. 161.62 seconds, 354 words, 1,877 normalized characters. The CSV reference matches 34 of 36 accompanying text files after trimming. Listening to the starts of 48-76 and 379-46 supported the CSV over the text files, which had an extra leading word each. No exhaustive independent manual transcript audit.
- This is read speech by one speaker with some colloquial phrases, names, accessibility terminology and financial language. Unrelated clip boundaries can merge into unnatural sentences. No representative news, spontaneous conversation, overlapping speakers, ads, music or number-specific evaluation. Speed and noise variants are deterministic transformations of the same material. They are not independent samples.

## Quality and context

Each cell gives **WER / CER in percent**. Each mode ran once, in sequence. Results include final confirmed words only. Raw counters, CPU, peak RSS and timing are in [clean.json](clean.json), [fast.json](fast.json) and [noise.json](noise.json).

| Input | Streaming | 30 s blocks | 60 s blocks | 120 s blocks |
| --- | ---: | ---: | ---: | ---: |
| Original | 6.21 / 1.23 | 6.78 / 1.70 | 6.50 / 1.44 | 6.21 / 1.23 |
| 1.25× tempo | 6.78 / 1.44 | 7.63 / 2.29 | 6.78 / 1.81 | 6.50 / 1.60 |
| Added pink noise | 5.93 / 0.80 | 6.50 / 1.44 | 6.21 / 1.28 | 5.93 / 1.07 |

Differences are only a few edits. On the original, 30 s added two word edits and 60 s added one. The 120 s result tied streaming. The one-word gain at 1.25× with 120 s came with three more character edits. The small improvement on noisy audio is not evidence that adding noise helps.

The [normalizer](../../scripts/evaluate.py) applies NFC, maps ي and ك to ی and ک, changes Unicode punctuation to spaces and folds whitespace. ZWNJ and digits are preserved. WER uses whitespace tokens, CER includes spaces and ZWNJ. Both use Levenshtein edit count divided by reference length. They do not score punctuation or semantic coherence. Percentages are rounded from counts.

[Session](https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/src/session.rs) uses streaming chunks, periodically re-decodes the open region with left context and uses silence, end-of-turn and punctuation to commit. Each Partial replaces the open text. Commit is final. The optional paragraph formatter can emit Replace at finish and retains committed words. It was disabled. There is no independent always-on Persian grammar corrector in this setup. [Transcription](https://github.com/dkaraush/tinyasr/blob/39021c5372df3d311c9968583c60331e03ab097b/src/file.rs) processes pieces capped at about 20 seconds from first speech. The block experiments reset this decoder at each 30/60/120 s boundary, use beam 4 and include a final short block. They test a different decoder schedule and boundary effects. A 120 s block does not grant a 120 s attention window.

**Observed revision** on the original stream, in input time, from the same open segment:

| Input fed | Event | Text |
| ---: | --- | ---: |
| 0.9 s | Partial | این اختلاف |
| 1.2 s | Partial | این اختلال |
| 1.9 s | Partial | این اختلال در زمستان |
| 3.2 s | Partial | این اختلال در زمره اختلالات خواب |
| 6.7 s | Commit | این اختلال در زمره اختلالات خواب به شمار نمی‌رود. |

The final sentence matches the reference after normalization. In another passage, the reference «او هر سال» became «او در سال». The finalizer can correct unstable drafts but can also merge adjacent clips, drop words or substitute plausible phrases.

### What happens when each clip ends abruptly?

For the [separate EOF experiment](isolated.json), each WAV received a fresh Persian session. At the last input frame, we joined already committed words with the latest non-final hypothesis. We then called finish and scored all final words. This is the observable provisional result, which can already contain full-context revisions. It is not the model’s uncorrected internal token stream. No reference was used to choose how much text to retain.

| Stage | Word edits / 354 | Character edits / 1,842 |
| --- | ---: | ---: |
| Before forced flush | 36 (10.17%) | 52 (2.82%) |
| After forced flush | 41 (11.58%) | 64 (3.47%) |

The 35 inter-clip spaces from the continuous experiment are absent. On 74-83.wav, finalization removed a trailing «و» correctly. On 517-56.wav it added «در» to «به تولید محتوای فرهنگی هنری». End-of-file behavior on abrupt fragments does not predict normal end-of-turn behavior. Preserve natural context and avoid periodic forced session resets. The continuous score is suggestive, but the tasks differ in segmentation and edit-distance alignment.

## Performance

| Original recording | Streaming | 30 s | 60 s | 120 s |
| --- | ---: | ---: | ---: | ---: |
| Model and session startup, ms | 214.9 | 192.7 | 116.2 | 201.5 |
| Native compute, s | 104.43 | 7.76 | 8.27 | 7.48 |
| Compute RTF | 0.646 | 0.048 | 0.051 | 0.046 |
| Peak worker RSS, MiB | 216.23 | 177.52 | 159.45 | 182.70 |
| Median input frontier minus final word end, s | 2.62 | 7.82 | 24.59 | 34.25 |

The isolated Rust quality harness feeds mono 16 kHz f32le as fast as possible. RTF is elapsed time inside recognition and flush divided by audio duration, excluding model load, FFmpeg and output. Original streaming throughput was about 1.55 audio seconds per compute second. The file decoder avoids repeatedly recognizing the open region. Its lower RTF comes with a wait for each block. Streaming partial input lag was 360 ms median and 660 ms p95. Final input lag was 2.62 s median and 15.86 s p95. These are model-relative media estimates, not user-perceived latency.

### Paced single-subscriber run

[Process measurements](processes.json) and [event analysis](paced.json) cover a **completed 60-second** local replay. FFmpeg read PCM with -re. A bounded eight-frame queue fed the actual RESA Persian adapter and subtitle feed with one in-process subscriber. This exercises the core, not the Axum network path. FFmpeg and the worker both exited successfully. 600 frames, no skipped frames, 0.352 frames pending on average immediately after dequeue, peak 7. The stream produced 146 partial and 16 final events. Sequence, event IDs, final ordering and segment integrity were checked. WebVTT contained 16 cues.

| Process | Average CPU, one logical core = 100% | Peak RSS |
| --- | ---: | ---: |
| Rust + native engine | 61.648% | 163.73 MiB |
| FFmpeg, local raw audio | 0.319% | 19.25 MiB |

Unix wait4 measures user plus system time over a 60.528 s observation and Darwin process high-water RSS in bytes converted to MiB. This FFmpeg cost excludes HLS demux, network and broadcast codec decoding. Worker load was 211 ms, first event 251 ms after worker start and compute including subtitle publication 38.268 s (RTF 0.638). FFmpeg may feed an initial burst. Worker-clock minus source-relative word end has startup bias, so the event lag in paced.json is diagnostic only.

In an **idealized replay** of event arrival times with the 33-entry browser buffer, 4/16 finals were present at their estimated start with 5 s delay, 11/16 at 10 s, 15/16 at 20 s and 16/16 at 30, 60 and 120 s. The short sample cannot establish retention over a real 120 s live window. Long delayed playback may exhaust the upstream playlist or the local history. No proxy or video transcoding was added to the live path.

A separate 30-minute attempt was interrupted. The last surviving event was at worker time 439.702 s (1,159 events, epoch 10). Epoch changes indicate that the recorded harness reset after stale input. There was no clean completion, reliable clock alignment, memory trend or drop total. Do not infer sustained stability from the shorter run.

### Interrupted source

A separate FFmpeg child reading the same raw PCM at real-time speed did not exit within five seconds of a SIGTERM request. A second child limited to nine seconds was killed after four seconds using SIGKILL. Its return code was -9. The single recorded worker consumed 4.288 seconds, reported 12 partials and one final, wrote the closing cue into WebVTT and exited with code 0 in 4.411 seconds. The standalone worker flushes on EOF. The live supervisor follows a different reset and retry path, so this does not establish reconnection.

## What was not established

Terminal DNS failed for GitHub, crates.io, npm and the official sites. The sandbox also rejected binding 127.0.0.1. Full lock generation, full Rust server build, server tests, HTTP/WebSocket playback, network fault recovery and a continuously running URL remain blocked. Isolated Rust tests passed for Persian normalization, revision sequencing, slow-consumer lag and epoch isolation. The frontend type-checked with TypeScript 5.9.3 and built in a temporary directory using cached Vite 6.4.2, Vazirmatn 33.0.3 and hls.js 1.6.13 from cdnjs. Vite 7.3.6 from the manifest was unavailable. Four timing tests passed. The local replay contains a waveform video derived from speech and the first two final captions. FFprobe verified H.264 and AAC, both 10.88 s. Browser launch and local-file automation were blocked. There are no browser screenshots, screen reader results, visual sync error, browser CPU/RAM, network throughput, whole-app idle CPU or mean RSS measurements. No official channel or end-to-end latency claim.

## Reproduction

On a connected machine, follow the root README to create reviewed lockfiles, install the two model files and build the web UI. Use a new directory for private results. Both .gz files were sourced from the pinned TinyASR models directory. Compressed SHA-256 values:

- fa.tzf.gz — `aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514`
- silero_vad.onnx.gz — `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`

```bash
set -euo pipefail
mkdir -p target/mana
base=https://raw.githubusercontent.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset/5ee92110143b01cdf46ee27e0df1cb7ebb39a7f0/sample_data
for file in data.zip metadata.csv; do
  curl -fsSL --proto '=https' --proto-redir '=https' "$base/$file" -o "target/mana/$file"
done
echo '1c3bedc0c65fd20d0d1c885293beba2d7ab5dcd4281e50d6e81698fa7f0a6c7b  target/mana/data.zip' | shasum -a 256 -c -
echo '0d93bd899dae8f238364a3c490056e578f32edc51956e66b0870be53c5428a12  target/mana/metadata.csv' | shasum -a 256 -c -
cargo build --locked --release --example quality --example recorded
for variant in clean fast noise; do
  python3 scripts/quality.py target/mana --variant "$variant" --out "target/$variant"
done
python3 scripts/compare_eof.py target/mana > target/eof.json
python3 scripts/soak.py target/clean/audio.f32 --out target/minute --seconds 60
python3 scripts/analyze_soak.py target/minute
python3 scripts/replay.py target/clean --output target/resa.html
apps/web/node_modules/.bin/tsc --target es2022 --strict --module commonjs --outDir target/timing apps/web/timing.ts
RESA_TIMING_JS="$PWD/target/timing/timing.js" node --test apps/web/timing.test.cjs
python3 scripts/soak.py target/clean/audio.f32 --out target/soak --seconds 1800
python3 scripts/analyze_soak.py target/soak
```

For the isolated run, the quality executable was compiled directly against the pinned release rlib with rustc --edition 2024 -O -C panic=abort. The paced harness used a temporary offline Cargo package containing the unmodified asr.rs, subtitle.rs and recorded.rs modules with serde, serde_json, tokio sync, thiserror and the local TinyASR source. The test package lock is not a valid application lock. Compare results on a fully provisioned build before release.
