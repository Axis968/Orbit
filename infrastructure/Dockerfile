FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY apps/web/package*.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM rust:bookworm AS rust
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates/ crates/
COPY migrations/ migrations/
RUN cargo build --locked --release --workspace

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* && useradd --system --no-create-home orbit
WORKDIR /srv/orbit
COPY --from=web /build/dist ./apps/web/dist
COPY --from=rust /build/target/release/orbit-server /build/target/release/orbit-migration /usr/local/bin/
USER orbit
EXPOSE 7404
HEALTHCHECK --interval=30s --timeout=3s CMD curl --fail --silent http://127.0.0.1:7404/api/health || exit 1
ENTRYPOINT ["orbit-server"]

