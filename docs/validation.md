# Validation protocol

## Runtime

See the [recorded-input benchmark](benchmarks/README.md) for the offline workflow. Keep exactly one viewer for local checks. Do not run the fan-out harness during this phase.

Use a test host, a licensed feed and one enabled channel. Start the server with the release binary. Record OS, CPU, core count, memory, model hashes, FFmpeg flags, source segment duration, test window, Rust version and lockfile revisions.

```sh
cargo build --locked --release --examples
python3 scripts/observe.py "$(pgrep -x resa | head -1)" tv1 --samples 150
# Observe one browser tab subscribed to the authorized channel.
```

Compare idle process with zero channels, one channel without subscribers, then one subscriber. Repeat after warm-up. Measure FFmpeg separately. ps gives process RSS (KiB) and platform-specific CPU percentages. Report the single-channel minus idle process delta as an estimate, never as private thread RSS. Multiple threads share the heap. Use a profiler for exact attribution. Compare cumulative inference_us / (audio_ms × 1000), queue peak in frames, last wait, subtitle_us, websocket sends/sec (includes replay), client counts, disconnects and retries. Require sustained RTF < 1 and target < 0.7 with production load. Watch for drift over several hours. Count sent events separately from messages received. Do not extrapolate from one viewer to server capacity.

For latency use an authorized reference feed containing a visible synchronized clock and a known speech onset. Capture origin, first audio PTS at ingest, enqueue/dequeue, first partial and commit, send, browser receipt and first painted video frame containing text. Use a common recorded reference for end-to-end delay, monotonic clocks for each process and never subtract unrelated machine timestamps. Report p50/p95 and missing cues, stratified by program. See architecture.md for budgets. Test blocked input, PTS jumps, silence, socket throttling, browser suspend and restoration. Interrupt the controlled source, check backoff and automatic recovery, then stop the service and check for orphan FFmpeg children.

## Recognition evaluation

Use your own consenting Persian speaker recording or a sample with documented license permitting processing. For a reproducible smoke sample, record the speaker reading «امروز هوا آفتابی است و ساعت هشت به خانه می‌روم». Keep a lossless WAV and a UTF-8 verbatim reference outside Git, including any deviations. Record consent, source, speaker, duration, SHA-256, locale and noise conditions in a private manifest. Never use unauthorized broadcast excerpts.

```sh
cargo build --locked --release --example listen
python3 scripts/evaluate.py /path/to/consented.wav /path/to/reference.txt
```

The evaluator feeds 100 ms chunks, flushes the native session, and reports model/session load time, decode RTF (including final text writes), word and character edit distance divided by reference length. NFC, Arabic kaf/yeh mapping, punctuation-to-space and whitespace folding apply to both sides. CER counts spaces and ZWNJ. Use short clips, aggregate edit counts weighted by reference lengths, and keep held-out broadcast samples with music, cross-talk, dialects, noise, ads and silence separate. For silence count hallucinations per minute instead. No corpus is bundled. A read sentence or published FLEURS score cannot establish TV performance.

## Accessibility

Test keyboard-only entry, tab order, skip link, channel selection, captions, transcript, dialog close and focus return, Escape from fullscreen, 200% zoom, 320px width and TV viewing distance. Verify VoiceOver and NVDA announce final lines without reading every partial. Check mixed Persian/Latin names, ZWNJ, dark and bright footage, contrast mode, large type, reduced motion, autoplay denial and connection errors. Check Safari native player fullscreen separately. Native OS fullscreen can hide HTML overlays. The custom stage control keeps captions in browsers supporting element fullscreen. No WCAG conformance claim has been made.
