# Live captions in four languages

30 December 2026 UTC · Apple M1, 8 GiB · macOS 27.3.1 · Chrome 159.0.8154.113 · FFmpeg 7.1.1

[Channel measurements](live-languages.csv) · [Earlier Persian-only checks](captions-30.md) · [Setup and mapping](../guide.md#native-speech-recognition)

## Method

The app selected one TinyASR session per active station using the source language in the catalog. We verified the [official model files](https://huggingface.co/TelegramMessenger/TinyASR/tree/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models) against the publisher's SHA-256 digests, opened them with the locked Rust runtime and repeated installation in an empty directory. All four extracted files matched the installed files byte for byte. English and Spanish share a pack but select different session languages. Arabic uses the general `ar` session. The Persian model and recognition parameters were unchanged.

We measured two channels at a time in desktop Chrome. For each channel the player buffered at least 30 seconds, then played for 120 seconds. The check sampled visible text over moving video every 250 ms, compared it to final WebSocket events and checked the language and computed text direction on both the overlay and transcript. It also checked the audio signal and the increase in ASR input. The original check required Arabic-script letters even for English. The new check requires a Latin letter for English and Spanish and an Arabic-script letter for Arabic and Persian.

A match verifies that the recognizer's text reached the screen. The configured language is per station, and individual programmes can switch languages. No translation or word accuracy scoring was performed. Live programmes differed between checks.

## First language pass

| Station | Language | Final events | Distinct visible text | Matched samples |
| --- | --- | ---: | ---: | ---: |
| TV1 | fa | 40 | 35 | 338 |
| Press TV | en | 24 | 21 | 203 |
| iFilm English | en | 14 | 13 | 109 |
| Al Alam | ar | 34 | 32 | 442 |
| Al Alam Syria | ar | 34 | 32 | 466 |
| iFilm Arabic | ar | 52 | 46 | 424 |
| Al Kawthar | ar | 36 | 31 | 383 |
| HispanTV | es | 44 | 39 | 474 |

We used a second Chrome viewer to switch TV1 → Press TV → TV1 and iFilm English → Al Alam → iFilm English. The completed checks reused the current media session and audio worker on every selection. No text from the previous station appeared in the overlay or transcript. Some ten-second return visits had no visible match.

## Recovery and failure checks

During the first pass, the 100-frame audio queue filled once for Press TV and once for TV1. Enqueuing a frame timed out after 400 ms. The audio readers recovered in 1.223 and 1.604 seconds respectively, with no change of video session. An initial viewer-sharing assertion failed around the first restart. We recorded worker identity and session continuity on the repeated check. Local HLS now allows up to one two-second segment for queue admission. The queue capacity, maximum frame age, recognition timestamps and overlap handling are unchanged. Direct remote sources retain the 400 ms timeout.

We also ran the rebuilt server with a separate directory containing only the Persian and voice activity models. On Press TV, Chrome reported 180 frames and 90,682 decoded audio bytes after seven seconds. The UI identified the unavailable English model. The server reported `model_unavailable`, zero recognition input and no subtitle messages. We then restored all packs.

## Repeats on the final release build

The last four CSV entries used the revised admission timeout and punctuation handling. Each ran for another 120 seconds with a 30-second buffer.

| Station | Distinct visible text | Matched / moving samples | Peak queue depth |
| --- | ---: | ---: | ---: |
| TV1 | 41 | 451 / 473 | 75 |
| Press TV | 26 | 367 / 473 | 76 |
| Al Alam | 32 | 448 / 474 | 76 |
| HispanTV | 36 | 465 / 475 | 76 |

The four repeats had zero queue timeouts, late audio frames or reconnections. The queue stayed below its 100-frame limit, so these repeats did not recreate full saturation. We saw no wrong channel IDs or language mismatches across all 12 completed checks. The server returned to its normal single active channel limit after the tests.

The release used the previously verified local Cargo mirror for the locked TinyASR revision. All 28 Rust tests, 16 web tests, four live script tests and three report tests passed. Clippy passed with warnings denied. The production web build retained its HLS chunk size warning.

## Reproduction

Run the [native server](../guide.md#local-setup) first. Use Bash in another terminal from the repository root. The default one-slot configuration works sequentially.

```bash
read -r -a ids <<< "$(python3 scripts/live/caption_report.py --languages)"
WATCH_SECONDS=120 node scripts/live/captions.cjs "${ids[@]}" > target/languages.jsonl
python3 scripts/live/caption_report.py --languages target/languages.jsonl > target/languages.csv
```

For two slots, start the server with `RESA_MAX_ACTIVE_CHANNELS=2` and split the IDs across two invocations. Pass both logs to the report command. The CSV retains repeat attempts. No media, transcripts or session URLs are included.
