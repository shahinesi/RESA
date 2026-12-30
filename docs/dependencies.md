# Dependency and rights inventory

This is a direct inventory pending locked resolution. It does not certify a distributable binary. RESA-authored code is offered under GPL-3.0-only (see LICENSE, the unmodified GNU GPL v3 text also distributed in the pinned TinyASR repository). No third-party implementation, broadcast or weights are vendored.

| Component | Evidence and handling |
| --- | --- |
| [TinyASR](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) | Cargo.toml declares GPL-3.0-or-later, edition 2024, rlib, no dependencies. LICENSE contains GPL v3. Direct Rust linkage. Distribute combined binaries with notices, GPL v3 and corresponding source including build scripts and modifications. |
| [TelegramMessenger weights](https://huggingface.co/TelegramMessenger/TinyASR/tree/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239) | The pinned model card lists Apache-2.0. The Rust runtime is pinned separately. [Local installation](../scripts/install-live-models.sh) checks archive and extracted SHA-256 values. RESA does not ship weights. [Silero upstream](https://github.com/snakers4/silero-vad/blob/master/LICENSE) is MIT. Confirm provenance and terms for the actual ONNX artifact separately. |
| [FFmpeg](https://ffmpeg.org/legal.html) | External process. Base LGPL 2.1 or later. GPL components and version3 change obligations. Local Homebrew 7.1.1 uses --enable-gpl and --enable-version3. Container uses Debian packages, not the Homebrew binary. Check ffmpeg -L and -buildconf inside each image, retain package copyright files and corresponding source. Reject --enable-nonfree for redistribution. |
| [Vazirmatn](https://github.com/rastikerdar/vazirmatn/blob/master/OFL.txt) | 33.0.3, SIL OFL 1.1. Include the copyright and license with the unmodified variable font. |
| [hls.js](https://github.com/video-dev/hls.js/blob/v1.6.13/LICENSE) | 1.6.13 Apache-2.0. Preserve license, attribution, NOTICE if present and applicable modifications. The web build copies notices. |
| Vite 7.3.8 and TypeScript 5.9.3 | MIT and Apache-2.0 respectively, build tools. Review bundled runtime helpers and transitive notices. |
| Local TV | Playwright Core 1.66.1 (Apache-2.0) controls the installed Chrome browser. macOS VideoToolbox is used through FFmpeg. No browser binary is bundled. |
| Rust runtime | tempfile, Axum, Tokio, tokio-util, tower-http, Serde, serde_json, url, thiserror, anyhow, toml, tracing and tracing-subscriber. See Cargo.toml for features. Verify resolved licenses and native dependencies before redistribution. |
| Development | tower, tokio-tungstenite, futures-util, proptest, Python standard library. |
| Images | Node 22.22.0, Rust 1.91.0 and Debian bookworm-slim. Mutable base tags and apt packages must be frozen to reviewed digests/snapshots for releases. |

Keep both generated lockfiles. Export cargo metadata --locked --format-version 1, npm ls --all --json and dpkg-query -W from the runtime image. Review all licenses and include an SBOM, notices, build instructions and corresponding source with any distributed release. No rights to rebroadcast, ingest, transcribe or publish TV content follow from a software license.
