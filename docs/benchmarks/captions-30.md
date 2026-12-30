# Delayed captions on the 46 previously unconfirmed channels

30 December 2026 UTC · Apple M1 with 8 GiB · macOS 27.3.1 · Google Chrome 159.0.8154.113 · FFmpeg 7.1.1 · native Persian TinyASR

[All attempts](captions-30.csv) · [Original 68-channel inventory](../live-inventory.csv) · [Earlier playback checks](native-live.md)

**All 46 channels had at least one visible final match across the two rounds.** The first 90-second pass covered all 46. We ran 180-second checks on the one channel without a match, both channels with only one distinct match, and TV1 as a control. Across 51 attempts, 50 completed the playback interval. The CSV retains the interrupted attempt.

## What changed in the test

The original sweep sampled 4–12 seconds of playback and used zero delay for 65 stations. We selected all 46 rows with zero visible matches, including TV1 despite its separate stability run. We kept the original CSV intact. The follow-up used the official live feeds through RESA, two independent channel slots, fresh desktop Chrome pages and an explicit 30-second delay. Each 90-second measurement began **after** the player had received a local window of at least 30 seconds. Median startup was 38.76 seconds, including the upstream connection.

| First pass | Result |
| --- | ---: |
| Completed 90 seconds of playback with decoded audio, measured signal and new ASR input | 46 |
| At least one visible final line | 45 |
| First visible line later than 12 seconds | 11 |
| No final event in this interval | 1 |
| Foreign channel events, session replacements or late ASR frames | 0 |
| Presented frames / reported drops | 103,641 / 33 |

UHD first matched at 65.48 seconds and Mahabad at 68.21 seconds. The former short check could easily miss a line. Both the programme and the test conditions changed between runs, so these results cannot isolate the effect of the buffer alone.

## Longer checks on the rebuilt release

| Channel | First pass distinct lines | Seconds repeated | Final events with Arabic-script letters | Distinct visible matches | Matched samples / moving samples |
| --- | ---: | ---: | ---: | ---: | ---: |
| Education | 0 | 180.16 | 62 | 57 | 676 / 709 |
| Quran | 1 | 180.21 | 52 | 48 | 682 / 696 |
| Press TV | 1 | 180.12 | 1 | 1 | 18 / 707 |
| TV1 | 34 | 180.08 | 63 | 57 | 683 / 707 |

Education had signal in 343 of 356 first-pass samples and 117.9 seconds of ASR input, but no matching draft or final. Its first repeat stopped before the first moving sample with `player_reset`. The page and server session stayed the same. The original check did not log the size of the clock change, so the exact cause remains unknown. The checker now logs backward clock movement. It permits a single correction of at most one second on the first sample if audio and frame counters do not regress, then requires the full requested interval. A later backward jump fails the attempt. The completed Education repeat did not need this allowance.

Press TV's transcript held 32 entries at the end of the repeat. Only one final event contained an Arabic-script letter. A single visible match provides little evidence of usable Persian coverage on an English-language programme.

## What the counters mean

* Every 250 ms, the check compares the actual caption span with final WebSocket events for the selected channel. It requires a letter in the Arabic script, the final-only option, CSS visibility, a visible document, overlap with the video and viewport, and advances in playback time, presented frames and decoded audio bytes. Text stays in memory. No speech or video is stored in this report.
* `matched` counts sampling instants. `distinct` counts different visible strings per attempt. `firstMatch` is elapsed video time in seconds. A blank means no observed match. `history` is the final transcript length at the end, capped at 32 entries. New live events can arrive for speech still ahead of the delayed picture.
* `window` measures available playlist seconds at startup. `buffer` is the requested live-edge distance. `audioMs` is the increase in the native recognition counter, including warm-up. `signal` counts Web Audio readings above 0.0001 RMS before a silent output gain. This verifies signal in Chrome without relying on the Mac's speaker volume.
* A visible line demonstrates delivery. The model recognizes Persian and cannot translate other languages. In particular, output in Persian script on an international station can be incorrect. We did not score word accuracy or continuous speech coverage.

## Fixes and scope

The initial UI could say the socket was connected before any final line existed. It now distinguishes waiting for a final, waiting for its presentation time and disabled captions. On iFilm Persian we observed a queued final, toggled captions and then saw the transcript advance. A second viewer used the same audio worker. The server previously reported the last caption and audio times from a closed session. It now clears those timestamps once the worker drains. Lifetime counters and recognition epochs remain monotonic. After the last viewers left each of the four retested channels, the status API returned null for the audio, recognition and final ages, the subtitle snapshot was empty and cumulative audio remained positive. A new Education connection also started with null ages.

The 90-second pass used the original release server. The first four pages preceded the UI rebuild. The longer repeats used the rebuilt server and UI. No recognition, segmentation, clock synchronization or overlap recovery settings changed. Public redistribution remains pending. The server was restored to the default one-channel limit after testing.

The two Rust test suites passed 24 cases in total. The web tests passed 15, the manifest tests passed three and the report tests passed two. Clippy with warnings denied and the release build used the same locked local TinyASR source as the [earlier run](native-live.md). The web production build passed with the existing HLS chunk size warning.

## Reproduce

Run the [native server](../guide.md#local-setup) first. The default admits one channel. In another terminal, run from the project root using Bash. The list comes from the original CSV.

```bash
read -r -a ids <<< "$(python3 scripts/live/caption_report.py)"
node scripts/live/captions.cjs "${ids[@]}" > target/captions-90.jsonl
WATCH_SECONDS=180 node scripts/live/captions.cjs amoozesh quran presstv tv1 > target/captions-180.jsonl
python3 scripts/live/caption_report.py target/captions-{90,180}.jsonl > target/captions.csv
```

For the two-slot schedule used here, launch the server with `RESA_MAX_ACTIVE_CHANNELS=2` and divide the IDs across two invocations with separate output files. Supply every log to the report command. It keeps unsuccessful attempts and exits with an error for missing IDs. Live programming changes, so repeats can differ.
