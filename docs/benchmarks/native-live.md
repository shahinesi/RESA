# Native live television on Apple M1

30 December 2026 · Apple M1, 8 GiB, macOS 27.3.1 · Chrome 159.0.8154.113 · Playwright Core 1.66.1 · FFmpeg and FFprobe 7.1.1 · Rust 1.91.0

The [30-second caption follow-up](captions-30.md) retested the 46 stations without a visible match in the original sweep below. The [follow-up CSV](captions-30.csv) records each attempt separately.

## What played

[Channel inventory](../live-inventory.csv) · [Player pages](../../scripts/live/pages.json) · [Brand credits](../../apps/web/public/ARTWORK-LICENSES.md)

| Evidence from this Mac | Stations |
| --- | ---: |
| Official player loaded, live media sequence advanced | 68 |
| FFprobe identified video and audio, FFmpeg returned 16 kHz mono float PCM | 68 |
| RESA Chrome video clock, frames and decoded audio bytes advanced | 68 |
| Native TinyASR consumed audio | 68 |
| At least one Persian-script final event in the short check | 45 |
| A visible caption matched a final event in the short check | 22 |
| Verified public redistribution grant | 0 |

All 68 station links were internal, with 68 distinct, decoded logo files. The links and marks were checked in Chrome against the directory IDs. West Azerbaijan’s original URL showed an undefined title. The [provincial list](https://sepehrtv.ir/live) links both TV and radio to [one slug](https://sepehrtv.ir/live/radioazarbayjangharbi). Chrome received TV ID 15673 and radio ID 15794. The page title, EPG and video rendition identified the TV broadcast. RESA requires the observed TV rendition for this station.

The CSV is a point-in-time record, not a guarantee of geographic coverage or continuous availability. The short checks sampled 4.01–12.04 seconds of moving picture each. TV1, TV2 and West Azerbaijan used the default 30-second buffer. For the other 65 station checks we selected the existing `?buffer=0` option so Chrome could start before the full delay accumulated. Two independent channel slots were used for that sweep. Each viewer switched stations within RESA. No foreign channel IDs appeared on the subscribed sockets. A zero in a caption column means no observation in that interval. Music, silence, non-Persian audio and recognition latency can all affect this test. Matching a final event checks delivery, not speech accuracy. TinyASR does not translate Arabic, Kurdish, English or other languages.

## Source and recovery evidence

Commit `e1d1b31` preserved sentence boundaries and the reconnect queue. The earlier untracked producer opened [TV1](https://sepehrtv.ir/live/tv1), recorded clear Chrome playback with MediaRecorder and passed WebM into VideoToolbox/FFmpeg. Commit `41e3ea5` consumed that rolling window but did not restart its producer. The old playlist stopped updating at 09:46 local time. Reusing the folder could not recover a live broadcast. The old second worktree also shared a build directory with a differently configured binary. We rebuilt the actual branch, reproduced TV1 with the recovered producer, then ran the managed implementation.

The official pages for [TV1](https://www.tv1.ir/live), [TV2](https://www.tv2.ir/live), [Tehran](https://www.tv5.ir/live), [Sport](https://www.varzeshtv.ir/live), [Children](https://pooyatv.ir/live) and [Education](https://tv7.ir/live) returned Sepehr frames. The provincial Urmia site timed out. [Sepehr’s app page](https://sepehrtv.ir/app) linked mobile and television apps without publishing a direct manifest. The observed Chrome requests included the channel lookup, categories, schedules, a 302 from the load balancer and query-bearing HLS. The player supplies its own headers and handles renewal. The exact lifetime and mandatory header subset are unknown. No session URL was retained. No DASH source was observed. The browser bridge can inspect dynamic MPDs but DASH playback is untested.

The scan inspected actual master and media responses and piped a clear segment consumed by the official browser into FFprobe and FFmpeg. Each had H.264 and AAC. Namayesh and Abadan each had two AAC streams in that sample. RESA captures the player’s selected track. One second of 16 kHz mono float audio yielded 64,000 bytes. Rendition dimensions in the inventory describe the source sample. Local playback uses a 768 × 432 H.264/AAC window. Fars initially returned an ended playlist and later advanced. The first cold page batch timed out on TV1–TV3. Longer waits verified all three. Two pages lacked initial player progress and one lacked a decodable sample. See `source_attempts` for retries.

The [iFilm Persian site](https://fa.ifilmtv.ir/Home/Live) separately served a four-variant HLS stream after an earlier 404. FFprobe saw 960 × 540 H.264 and 48 kHz AAC. During the in-app check, this path stalled and the Sepehr fallback played. The final configuration prefers Sepehr and keeps the separate site as an alternate. RESA does not try an alternate after an explicit access denial.

## One viewer on TV1

39 macOS `ps` samples from 20:03:15–20:04:33 UTC, before interruption or a second viewer. CPU is summed percent where 100% is one logical core. RSS sums resident pages across the process tree and may count shared pages more than once. The measurement excludes the test driver and unrelated Chrome profiles.

| Process tree | Mean CPU | Peak CPU | Mean RSS, MiB | Peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| RESA, publisher Chrome, Node, FFmpeg, TinyASR | 139.4% | 210.6% | 778.3 | 859.3 |
| Viewer Chrome | 5.7% | 11.5% | 444.8 | 482.6 |
| Combined | 145.1% | 219.4% | 1,223.0 | 1,311.1 |

The mean sampled recognition real-time factor was 0.567. These measurements cover a single local live channel with hardware encoding. They do not predict multi-channel capacity.

### 150-second continuity check

The release build used the default 30-second delay. Desktop Chrome advanced 149.51 seconds, displayed 3,737 additional frames with zero reported drops and decoded 1,805,045 additional audio bytes. Web Audio measured nonzero signal above 0.0001 RMS in 146 of 150 samples. TinyASR emitted 48 Persian-script final events. In 134 samples the overlay matched a final event. The short check in the inventory was a separate run.

We interrupted the RESA audio extraction process at 20:04:57 UTC. The supervisor reported recovery in 1,246 ms, skipped 79 repeated audio frames and retained the media session. The viewer clock advanced between every pair of samples. There were 35 samples matching final text after second 105. Opening another TV1 tab briefly increased the socket count from one to two. The second tab decoded 49 frames with the same HLS session and audio worker PID. The second viewer was outside the resource sample interval.

[Per-second playback counters](native-live-tv1.csv) contain neither caption text nor media. The catalog sweep ran on the earlier release build of this feature. The final build repeated TV1 and tested the corrected West Azerbaijan mapping, which yielded four final cues and seven matching overlay samples.

## Acceptance and reproduction

Follow the [Mac setup](../guide.md#local-setup). In a second terminal run the following from the repository root.

```sh
node scripts/live/scan.cjs > target/official.jsonl
node scripts/live/check.cjs tv1 tv2 > target/viewer.jsonl
WATCH_SECONDS=150 node scripts/live/stability.cjs
python3 scripts/live/inventory.py target/official.jsonl target/viewer.jsonl > target/check.csv
```

Omit IDs on the scan to examine the whole map. The check accepts a list of IDs. A partial check leaves other stations untested. To sample resource use during stability testing run `python3 scripts/live/resources.py SERVER_PID VIEWER_NODE_PID 90`. Use the Rust process and the Node process that launched viewer Chrome. The intentional FFmpeg interruption and temporary second tab are separate from the default stability command.

The fresh Git fetch of the TinyASR dependency encountered a connection reset. We used the local Cargo source mirror and verified 25 files against the cached tree for the locked commit `39021c5372df3d311c9968583c60331e03ab097b`. The branch passed 23 Rust tests, 15 frontend tests, three inspection tests, Clippy with warnings denied and both release builds. Vite reported the existing large lazy HLS chunk.

## Public distribution

Every row retains `requires_authorization`. Local playback runs exclusively on loopback. Neither [Sepehr’s terms](https://sepehrtv.ir/rights) nor playback success established a public grant for rebroadcast or caption publication. The default public registry remains disabled. No outreach, account login, geographical workaround, protected-media decryption or third-party relay was used.
