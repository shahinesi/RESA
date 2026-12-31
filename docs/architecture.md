# RESA architecture

## Demand-driven live viewing

`--live` binds to 127.0.0.1:8080 by default. Each station has a watcher. An origin-checked caption socket requests a slot. The default limit is one. A slot reuses an isolated Chrome instance and creates a fresh publisher page for each activation. The browser handles the publisher’s redirects, headers and short-lived URLs. Only clear output of the playing video element goes to FFmpeg on stdin. The HLS window lives under a private temporary directory and expires with the session. A three-second grace period accommodates quick socket recovery. After 90 idle seconds the publisher browser exits.

Linux uses Chromium and a software H.264 encoder. Network binds require an exact `RESA_LIVE_ORIGIN` and an explicit `RESA_LIVE_CHANNELS` selection. An empty selection enables no sources. The selection records operator intent and does not establish redistribution rights. See [Linux deployment](staging.md).

A playlist must advance, the video clock and decoded audio counter must move and the local window must contain at least four seconds before recognition starts. The viewer waits for the selected buffer. All viewers of one channel use the same local HLS and timestamped PCM worker. Changing stations drops the old caption queue. An audio worker restart retains the existing overlap/PTS and caption continuity logic. A new publisher session gets a new media path.

The channel and status responses carry `status` and `redistribution` independently. `state` preserves detailed legacy health. `LIVE` requires recent processing. `CONNECTING` includes the capacity queue. `RECONNECTING` includes stale input. `RESTRICTED` records publisher denial or protected content, and `UNAVAILABLE` covers technical failure. `NOT_VERIFIED` is idle. A disabled verified source awaiting public rights reports `PENDING_AUTHORIZATION`. In local mode that distribution status can coexist with `LIVE`.

## Configured public channel lifecycle

The public directory is loaded from configs/catalog.toml. The optional RESA_CONFIG file overrides entries by channel ID and supplies reviewed playback settings. See [channel sources](channel-sources.md).

At startup, RESA admits up to RESA_MAX_ACTIVE_CHANNELS configured channels in ascending ID order. The default is one. Zero runs the catalog alone. Entries beyond the limit stay visible with a capacity status. Restart to reload configuration. Viewer subscriptions do not control the workers.

Each admitted channel owns one supervisor, one bounded PCM queue, its model and recognizer session, and its own feed. FFmpeg retries stay inside that channel. Backoff doubles up to 30 seconds with up to 999 milliseconds of jitter. Shutdown cancels supervisors, terminates and reaps FFmpeg, drains the bounded recognition queue, and closes sockets.

The channels endpoint includes public state. The channel status endpoint includes child PID, queue depth and peak, reconnects, audio and decoder progress, time since a recognizer final, and RTF. Where FFmpeg reports HLS reads, the API reports playlist and segment attempt ages. Recent advancing audio PTS is the success signal. Final age is advisory because silence may produce no subtitles. Run scripts/observe.py with the server PID and channel ID to sample Rust and FFmpeg CPU and RSS.

## Recognition and delivery

Run one Rust process per registry shard. A sorted, validated registry owns one non-cloneable start permit per enabled channel. Start at boot so the first viewer sees recent speech. Stop on SIGINT/SIGTERM. Restart to reload configuration. In this mode subscriptions do not start pipelines. There is no distributed lock. Assign disjoint channel sets before scaling. Future relays can consume the v1 feed, deduplicate event IDs and fan out locally.

Use a blocking owner for each native recognizer. Keep the model there across source retries. Session borrows the model and never crosses thread boundaries. A bounded FIFO carries PCM with frame PTS, an epoch marker and a monotonic enqueue instant. Discard stale work on discontinuity. A lagging client reconnects to a snapshot. No database or video proxy.

Use public HTTPS HLS with stable audio/video timestamps only. Use FFmpeg copyts, fixed length audio frames and ashowinfo for timestamps. Anchor recognition offsets to the first audio frame. Reset on gaps. Map player time via hls.js initPTS for continuous MPEG-TS, otherwise use arrival with user adjustment. This cannot recover captions before they are recognized.

Protocol v1 sends partial revisions and terminal finals with a shared segment ID, monotonically increasing sequence and unique event IDs per process boot. History and subscription share a lock. Bound storage in events, audio duration and socket write time. Avoid persistent storage of broadcast video, speech or transcripts.

Target steady-state partial latency in seconds: source 1.5, PCM 0.1, recognition 0.65 including chunk wait, distribution 0.1, render 0.1. Allow another 1.5 for finalization. Measure before claiming 2–4 seconds. Source segmentation, long utterances and differences between playlist edges can dominate.

## Product routes and monitoring

The home route renders a catalog without subscribing. The watch hash selects a channel by ID. Every selection has a generation counter. Leaving watch closes the socket, destroys HLS, releases the media element and clears the previous cue queue and transcript. Delayed clock mapping and caption handoff remain in the original player and timing helpers. Playback retries use increasing delays followed by a cooldown. Same-channel retries retain the caption queue, which checks clock continuity on the next cue. A manual restart is also available. Health polling removes stale live badges when the API fails. Preferences and the most recent successfully played channel ID stay in browser storage.

Local rolling sources must have a playlist modified within 30 seconds when opening. A stalled presentation timestamp or missing frame for 15 seconds ends the ingestion attempt. The status endpoint separates repeated overlap, late frames and enqueue timeouts. Recovery time measures from supervisor backoff to the first processed frame. The 100 ms PCM windows, bounded queues, recognizer, message sequence and caption history are unchanged. The film mode uses the same queue limits as the other local replays. Only the local process serves the film directory. The Linux configuration uses HTTPS sources reviewed by the operator.

## Liquid Cinema

The vanilla TypeScript shell uses hash routes for home, filtered directory, favorites and watch. Native buttons, links, dialog, range and select inputs keep keyboard semantics and avoid adding a framework. The icon paths are local SVG. HLS.js loads on the first watch action. CSS tokens cover the palette, typography, target size, spacing, focus, motion, elevation and TV scale. Layout changes at 700, 940, 1120, 1800 and 3000 CSS pixels. Reduced motion and reduced transparency use media queries.

GET `/api/v1/channels` returns the full catalog. Visible tabs poll `/api/v1/channels?view=states` every five seconds for enabled IDs only, and refresh the full list if that set changes. Restart and reload clients after editing source configuration, including URL changes for existing IDs. Only healthy enabled channels receive a watch action. Local recordings carry a replay label. The station initials, category photographs and homepage portrait are original fallback art. They do not represent program schedules or broadcaster marks.

A versioned service worker caches the built HTML, initial JS, stylesheet, font and public artwork on secure origins or loopback. It ignores remote requests, non-GET traffic, APIs, HLS.js and all media. Updates activate after older clients close. The shell can open offline and shows a connection notice. Use a dedicated origin. Favorites, up to six recent IDs and display preferences persist in local storage. Captions and broadcast media stay out of the shell cache.
