FROM node:22.22.0-bookworm-slim AS web
WORKDIR /code/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY apps/web/*.ts apps/web/*.mjs apps/web/index.html apps/web/style.css apps/web/tsconfig.json apps/web/vite.config.js ./
COPY apps/web/worker.js ./
COPY apps/web/public/ ./public/
RUN npm run build

FROM rust:1.91.0-bookworm AS server
WORKDIR /code
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
RUN cargo build --locked --release --bin resa

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=server /code/target/release/resa /usr/local/bin/resa
COPY --from=web /code/apps/web/dist /app/public
COPY configs/catalog.toml /app/configs/catalog.toml
COPY LICENSE /app/LICENSE
ENV RESA_BIND=0.0.0.0:8080 RESA_WEB=/app/public RESA_MODELS=/models
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --retries=3 CMD ["curl","-fsS","http://127.0.0.1:8080/api/v1/health"]
ENTRYPOINT ["resa"]
