# Live ingest failure fingerprint

The initial controlled native runs exposed repeated stalls in the same operation.

- Operation: timestamped PCM extraction from the rolling local HLS playlist.
- Tool and version: FFmpeg 7.1.1 on macOS arm64, supervised by Rust 1.91.0.
- Error: the 15-second paired metadata/PCM read timed out with `deadline has elapsed`.
- Evidence: the first multi-channel run logged repeated timeouts with `-re`. A second run with `-readrate 2` also logged repeated timeouts. A third observed recovery and another timeout while the publisher playlist continued advancing. The source and recognition code were otherwise unchanged.
- Review: increasing input pacing alone did not resolve the paired pipe read. FFmpeg buffers output I/O by default. The [FFmpeg 7.1 API documentation](https://ffmpeg.org/doxygen/7.1/structAVFormatContext.html) describes flushing after each packet. The [CLI documentation](https://ffmpeg.org/ffmpeg-all.html) describes `flush_packets=1` for reducing output latency.
- Controlled half-open attempt: enable `-flush_packets 1` for the live PCM output, retain timestamps and run the bounded native Chrome test. The result is recorded in the [hardening audit](production-hardening.md). No further retries of this operation should be made if the same failure recurs.

The buffering explanation is a hypothesis until validated by the controlled attempt.

## Result

The half-open run passed TV1 playback and recovered from an intentional FFmpeg interruption in 5,349 ms. With TV2 active, the same 15-second timeout recurred. The run stopped before four channels. The experimental input flags were reverted. The circuit remains open pending guidance on the next investigation. The paired metadata/PCM reader needs further investigation before a production release.

## CI checkout fingerprint

The initial GitHub Actions checkout failed with Git exit 128 and `couldn't find remote ref` for a 64-character merge object ID. The checkout action retried three times. The runner reported Git 2.56.1 and initialized the default repository format. The [checkout v4 source](https://github.com/actions/checkout/blob/v4/src/input-helper.ts) recognizes 40-character explicit SHA inputs, and the [Git documentation](https://git-scm.com/docs/git-init) describes the separate SHA-1 and SHA-256 formats. A single local half-open fetch succeeded after initializing a SHA-256 repository. The workflow now selects the format from the event ID and verifies the fetched revision.
