<p align="center">
  <strong>English</strong>　·　<a href="README.fa.md" lang="fa">فارسی</a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/resa-en.jpg">
  <img src="docs/media/captions-en.gif" width="100%" alt="RESA revises the Persian word for difference to disorder as the speaker continues. The final caption reads “This disorder is not classified as a sleep disorder.”">
</picture>

<p align="center">
  <a href="docs/guide.md#local-setup">Get started</a>　·　<a href="docs/guide.md#contract-v1">Caption API</a>　·　<a href="docs/benchmarks/README.md">Benchmarks</a>　·　<a href="CONTRIBUTING.md">Contribute</a>
</p>

# RESA · Persian captions for live TV

RESA helps Deaf and hard-of-hearing viewers follow Persian television. Read captions over the picture, or open the transcript to catch a line you missed while the program keeps playing.

## Watch Iranian TV on macOS

Install Chrome, FFmpeg, Node 22 and Rust, then [install the local models](docs/guide.md#native-persian-recognition). From the repository root run `scripts/live-mac.command`. It opens [TV1 inside RESA](http://127.0.0.1:8080/#watch/tv1). Leave the terminal open. Use Ctrl+C to stop.

Choose another station from the directory or the player. The first selection loads the official player, verifies the live window and fills a 30-second buffer. TinyASR runs locally once per active station. It transcribes the station's configured language without translation. Press TV and iFilm English use English, Al Alam, Al Alam Syria, Al Kawthar and iFilm Arabic use Arabic, and HispanTV uses Spanish. Other stations retain the Persian recognizer. [Language checks in Chrome](docs/benchmarks/live-languages.md)

**Local viewing only.** The 68 sources are available for on-demand checks on loopback. Public redistribution remains unverified. [Per-channel evidence](docs/live-inventory.csv) · [Mac validation and limitations](docs/benchmarks/native-live.md) · [Delayed caption tests](docs/benchmarks/captions-30.md) · [Build instructions](docs/guide.md#local-setup)

## Watch a local sample

The Persian home screen has immediate search, categories, day and night themes and a link back to the last watched channel. In the player, press K to pause, M to mute, C to toggle captions and F for fullscreen. Use the settings preview to adjust subtitle appearance and final-only mode.

After the [local build and model setup](docs/guide.md#local-setup), run `scripts/film-demo.sh` and open [RESA](http://127.0.0.1:8080/). The optional script downloads a [licensed Wikitongues recording](docs/channel-sources.md) and prepares rolling HLS on loopback. It requires curl, a POSIX shell and FFmpeg with libx264. The video repeats and local TinyASR generates the captions. Stop with Ctrl+C. The private output is retained under target/product.

[Acceptance results](docs/benchmarks/product.md) · [Staging and rollback](docs/staging.md) · [Delivery checklist](docs/execution.md)

[Phase 3 · Local HLS measurements and remaining browser checks](docs/benchmarks/phase-3-local-e2e.md)

[Phase 3.1 · Persian captions in Chrome on Apple M1](docs/benchmarks/phase-3.1-local-browser.md)

## One word changes the sentence

In the example above, the first draft says **«اختلاف»** (difference). A moment later, the recognizer switches to **«اختلال»** (disorder). The player updates the same line in place. Only the confirmed sentence enters the transcript.

> <span dir="rtl" lang="fa">این اختلال در زمره اختلالات خواب به شمار نمی‌رود.</span>
>
> This disorder is not classified as a sleep disorder.

The animation replays selected revisions from a ManaTTS recording at a slower pace for readability. [View the still frame](docs/media/resa-en.jpg).

## Choose how to read

- **Follow the conversation.** See drafts as speech unfolds or wait for confirmed lines.
- **Make captions legible.** Adjust size, position, color and background opacity, or switch to high contrast.
- **Keep your preferences.** Settings stay in your browser. The speech model runs on the server, once per channel.

## What we measured

| Recorded Persian speech | Word error rate | Character error rate |
| :--- | ---: | ---: |
| 36 clips · 1 speaker · 354 words | **6.21%** | **1.23%** |

Matching the final TinyASR transcript to the reference took 22 word edits. Reprocessing the clean recording in 120-second windows produced the same word error rate. Results on live television may differ. [Compare all four strategies](docs/benchmarks/README.md).

## Channel directory

The Persian directory supports search by channel name or ID, category filters and current processing status. Delayed HLS playback defaults to a 30-second target. Subtitle font and other display preferences persist across channel changes.

The server admits one configured channel by default. Set RESA_MAX_ACTIVE_CHANNELS to change the limit and RESA_CONFIG to point at a local streaming configuration. [Channel catalog and startup](docs/channel-sources.md) · [Phase 4 benchmark](docs/benchmarks/phase-4-multichannel.md)

## Run RESA locally

```sh
git clone https://github.com/shahinesi/RESA.git
cd RESA
```

Follow the [local setup guide](docs/guide.md#local-setup) to rebuild after an update. With `--live`, an isolated Chrome player receives the broadcast. The application serves a short rolling HLS window locally, extracts timestamped audio and shares captions over WebSocket and WebVTT. [Explore the architecture](docs/architecture.md) or [configure an authorized source](docs/guide.md#enabling-a-source).

---

[GPL-3.0-only](LICENSE)　·　[Third-party licenses](docs/dependencies.md)　·　[Security](SECURITY.md)　·　[Accessibility checks](docs/validation.md)

## Production hardening

See the [engineering audit](docs/production-hardening.md) and [Linux deployment guide](docs/staging.md) for validation results, source authorization, and deployment blockers.
