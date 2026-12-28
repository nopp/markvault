# syntax=docker/dockerfile:1

# Stage 1: Build the MarkVault Web UI bundle (dist/)
FROM node:22-alpine AS frontend
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.ts tsconfig.json tsconfig.node.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# Stage 2: Build the headless Rust server with embedded frontend (zero GTK/WebKit/X11)
FROM rust:1.85-slim-bookworm AS builder
WORKDIR /app

COPY crates ./crates
COPY --from=frontend /app/dist ./dist

RUN cargo build --release --manifest-path crates/markvault-server/Cargo.toml \
    && strip crates/markvault-server/target/release/markvault-server

# Stage 3: Minimal runtime image with Git + OpenSSH client for native Git sync
FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       curl \
       git \
       openssh-client \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1000 -s /bin/sh markvault \
    && mkdir -p /data/vault /data/config /home/markvault/.ssh \
    && chmod 700 /home/markvault/.ssh \
    && chown -R markvault:markvault /data /home/markvault/.ssh

COPY --from=builder /app/crates/markvault-server/target/release/markvault-server /usr/local/bin/markvault-server

USER markvault
WORKDIR /data

ENV MARKVAULT_HOST=0.0.0.0 \
    MARKVAULT_PORT=8787 \
    MARKVAULT_VAULT_PATH=/data/vault \
    MARKVAULT_DATA_DIR=/data/config

VOLUME ["/data/vault", "/data/config"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${MARKVAULT_PORT}/healthz >/dev/null || exit 1

ENTRYPOINT ["markvault-server"]
