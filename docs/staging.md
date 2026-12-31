# Linux deployment

The production image runs the demand-driven live service with Chromium, FFmpeg and native TinyASR. It needs a reviewed source list and model files supplied outside Git. Source accessibility does not establish redistribution rights. Obtain the necessary permissions before exposing a service to other viewers.

## Configure

Use a Linux Docker Engine with Compose. Copy `deploy/staging.env.example` to a private `.env.staging`. Set `RESA_LIVE_CHANNELS` to the comma-separated IDs of sources approved for this deployment. The empty default enables no channels. Set `RESA_LIVE_ORIGIN` to the exact browser origin, without a trailing slash. Non-loopback origins require HTTPS. The host port is bound to loopback by default. If `RESA_PORT` changes, update the origin and proxy upstream too.

Place `fa.tzf`, `silero_vad.onnx`, and the language packs required by the selected channels in a private directory. Set `RESA_WEIGHTS` to that directory. The container runs as UID 65532 and needs read access. Models are mounted read-only and are never downloaded at startup. See the [installation guide](guide.md) for model installation. Missing selected models fail startup.

~~~sh
cp -n deploy/staging.env.example .env.staging
docker compose --env-file .env.staging config -q
docker compose --env-file .env.staging build
docker compose --env-file .env.staging up -d --no-build
curl -fsS http://127.0.0.1:8080/api/v1/health
docker compose --env-file .env.staging logs --tail 40 resa
~~~

Open the configured origin and test a reviewed channel with audio and subtitles. The health endpoint checks process liveness. The readiness endpoint can return 503 before a viewer activates a stream. Inspect channel status for source and recognizer progress. The default capacity is one active channel. Additional viewers of that channel share its producer and recognizer.

## Network and operations

Terminate TLS at a trusted reverse proxy and preserve the original Host and WebSocket upgrade headers. The [Nginx example](../deploy/nginx.conf) is loopback-only and requires adaptation to the chosen origin, certificate and upstream. This service has no user authentication. Put access control at the proxy before exposing it beyond a trusted network. Restrict outbound access to reviewed publisher destinations and DNS, including redirect and segment hosts. Chromium runs without its own sandbox under Playwright, so retain container isolation and use a dedicated host or equivalent isolation for untrusted publisher pages.

The container has a read-only root filesystem, a bounded temporary filesystem, shared memory, PID, CPU and memory limits, an init process, bounded logs and an automatic restart policy. Tune limits against actual server measurements. Health checks do not automatically restart an unhealthy but running process. Watch audio progress, reconnect counts, queue depth and RTF in the channel status endpoint. A silent program may have no recent final caption.

Retain the previous image tag, model revision and environment file before updating. Roll back by restoring them and recreating the service with `up -d --no-build --pull never --force-recreate`. Verify playback and subtitles after deployment. Do not remove the model directory.

## Validation boundary

Compose configuration was checked on the development Mac. The [Linux CI run](https://github.com/shahinesi/RESA/actions/runs/52907606771) built the image and launched Chromium on a blank page. Live playback with provisioned models and the deployment network remains unverified. See [the hardening report](production-hardening.md) for the ingest blocker and native test results.
