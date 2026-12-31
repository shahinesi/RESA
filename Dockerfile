FROM node:22.22.0-bookworm-slim AS web
WORKDIR /code/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY apps/web/*.ts apps/web/*.mjs apps/web/index.html apps/web/style.css apps/web/tsconfig.json apps/web/vite.config.js apps/web/worker.js ./
COPY apps/web/public/ ./public/
RUN npm run build
WORKDIR /code/scripts/live
COPY scripts/live/package.json scripts/live/package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund

FROM rust:1.91.0-bookworm AS server
WORKDIR /code
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
COPY scripts/live/pages.json scripts/live/pages.json
RUN cargo build --locked --release --bin resa

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium ffmpeg curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=web /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=server /code/target/release/resa /usr/local/bin/resa
COPY --from=web /code/apps/web/dist /app/public
COPY --from=web /code/scripts/live/node_modules /app/scripts/live/node_modules
COPY scripts/live/source.cjs scripts/live/inspect.cjs scripts/live/pages.json /app/scripts/live/
COPY configs/catalog.toml /app/configs/catalog.toml
COPY LICENSE /app/LICENSE
ENV RESA_WEB=/app/public RESA_MODELS=/models \
    RESA_LIVE_BIND=0.0.0.0:8080 RESA_CHROMIUM=/usr/bin/chromium \
    HOME=/tmp
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --retries=3 CMD ["curl","-fsS","http://127.0.0.1:8080/api/v1/health"]
ENTRYPOINT ["resa"]
CMD ["--live"]
