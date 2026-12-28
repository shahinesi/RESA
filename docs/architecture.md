# Decision 001 · one authority per channel

Run one Rust process per registry shard. A sorted, validated registry owns one non-cloneable start permit per enabled channel. Start at boot so the first viewer sees recent speech. Stop on SIGINT/SIGTERM. Restart to reload configuration. Never start pipelines on subscription. There is no distributed lock. Assign disjoint channel sets before scaling. Future relays can consume the v1 feed, deduplicate event IDs and fan out locally.

Use a blocking owner for each native recognizer. Keep the model there across source retries. Session borrows the model and never crosses thread boundaries. A bounded FIFO carries PCM with frame PTS, an epoch marker and a monotonic enqueue instant. Discard stale work on discontinuity. A lagging client reconnects to a snapshot. No database or video proxy.

Use public HTTPS HLS with stable audio/video timestamps only. Use FFmpeg copyts, fixed length audio frames and ashowinfo for timestamps. Anchor recognition offsets to the first audio frame. Reset on gaps. Map player time via hls.js initPTS for continuous MPEG-TS, otherwise use arrival with user adjustment. This cannot recover captions before they are recognized.

Protocol v1 sends partial revisions and terminal finals with a shared segment ID, monotonically increasing sequence and unique event IDs per process boot. History and subscription share a lock. Bound storage in events, audio duration and socket write time. Do not retain video, raw speech or transcripts on disk.

Target steady-state partial latency in seconds: source 1.5, PCM 0.1, recognition 0.65 including chunk wait, distribution 0.1, render 0.1. Allow another 1.5 for finalization. Measure before claiming 2–4 seconds. Source segmentation, long utterances and differences between playlist edges can dominate.
