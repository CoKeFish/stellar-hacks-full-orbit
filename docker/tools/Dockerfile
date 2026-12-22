# Toolbox for circuits and contracts. Nothing is installed on the host.
FROM rust:1.100.1-slim-bookworm AS circom
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN cargo install --locked --git https://github.com/iden3/circom --tag v2.2.3 circom

FROM node:22-bookworm-slim AS node

FROM rust:1.100.1-slim-bookworm
ARG TARGETARCH
ARG STELLAR_CLI_VERSION=30.0.1
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl jq libdbus-1-3 libudev1 \
  && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
  case "$TARGETARCH" in \
    arm64) arch=aarch64; sha=145785bb4bfd9711a7af1b4cf13a38ae31034421401a5fed061be35baf01373a ;; \
    amd64) arch=x86_64;  sha=48c70074020e09af0a3ebbd2bf62d53c9aec47935e49a112d3cd90fb4e37658f ;; \
    *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
  esac; \
  f="stellar-cli-${STELLAR_CLI_VERSION}-${arch}-unknown-linux-gnu.tar.gz"; \
  curl -fsSLo /tmp/cli.tgz "https://github.com/stellar/stellar-cli/releases/download/v${STELLAR_CLI_VERSION}/${f}"; \
  echo "${sha}  /tmp/cli.tgz" | sha256sum -c -; \
  tar -xzf /tmp/cli.tgz -C /usr/local/bin stellar; \
  rm /tmp/cli.tgz
RUN rustup target add wasm32v1-none
COPY --from=circom /usr/local/cargo/bin/circom /usr/local/bin/circom
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
WORKDIR /work
