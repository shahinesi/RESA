# Private Linux staging

Keep the service on loopback. There is no public rollout or grant to publish media. See [source evidence](channel-sources.md) and [security boundaries](../SECURITY.md).

## Build and start

Use a Linux Docker Engine with Compose and a host Nginx with TLS. Run from a clean checkout. Use a reviewed model directory readable by uid 65532. The image contains Rust/Axum, Debian FFmpeg and the compiled site. Node runs only in the build stage. Keep models, tokens and TLS keys out of the build context.

~~~sh
cp -n deploy/staging.env.example .env.staging
export RESA_IMAGE=resa:$(git rev-parse --short=12 HEAD)
docker compose --env-file .env.staging config -q
docker compose --env-file .env.staging build --pull
docker image inspect "$RESA_IMAGE" --format '{{.Id}}'
docker compose --env-file .env.staging up --no-build -d
curl -fsS http://127.0.0.1:8080/api/v1/health
docker compose --env-file .env.staging logs --tail 40 resa
~~~

Keep the project directory and env file private. RESA_CHANNELS points to a persistent read-only file and defaults to the disabled catalog. Before enabling a channel, restrict host egress to reviewed media destinations and DNS, and verify redirects, nested segments, TLS, browser CORS, clock alignment and rights. Only public, credential-free HTTPS URLs are accepted. Config, models and resource limits take effect on recreation. Retain the previous image ID, matching model revision, config and proxy files before an update. Pin reviewed base image digests and Debian package snapshots for bit-for-bit release builds. The example uses tags and locked application dependencies.

## TLS and operations

Include [nginx.conf](../deploy/nginx.conf) inside the host http block, with a localhost certificate under /etc/resa/tls and key readable only by the Nginx master. Validate with nginx -t before reload. The example serves https://localhost:8443 with a matching WSS origin and preserves Host including the port. If changing the host, update server_name, TLS files and CSP together. Match the proxy upstream to RESA_PORT. Allow only specific approved HLS origins for connect-src and media-src. Status stays local to the host.

Check /api/v1/ready separately. A catalog without live workers returns 503 while liveness is 200. Sample /api/v1/channels/{id}/status directly on loopback. Investigate rising enqueue_timeouts, late_frames, sustained RTF above 1, missing audio progress and repeated reconnects. A quiet program can have older finals. Check docker stats and the bounded local JSON logs. Health failure alone does not trigger a restart. The restart policy covers process exits. Investigate a stuck recognizer before a supervised restart. Allow 30 seconds for termination.

## Rollback

Restore matching configuration and model mount. Set RESA_IMAGE to the retained previous local image tag and verify its image ID. Run the following in the same project and recheck health, expected readiness, captions and WebSocket upgrade. Restore and validate the previous proxy file if changed. No volumes need removal.

~~~sh
docker compose --env-file .env.staging up -d --no-build --pull never --force-recreate resa
curl -fsS http://127.0.0.1:8080/api/v1/health
~~~
