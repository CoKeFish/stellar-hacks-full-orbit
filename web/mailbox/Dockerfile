# The mailbox of Postpaid: gets the emails, proves them and sends the proofs.
# Build it from the root of the repository: docker build -f web/mailbox/Dockerfile .
# rapidsnark (LGPL-3.0) makes the same proof as snarkjs, much faster. Its published
# program stops on processors without ADX, which many servers do not have, so it
# is compiled here without instructions of its own.
FROM debian:trixie-slim AS rapidsnark
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates cmake g++ git libgmp-dev libsodium-dev make && rm -rf /var/lib/apt/lists/*
RUN git clone -q --depth 1 --branch v0.1.0 --recurse-submodules --shallow-submodules https://github.com/iden3/rapidsnark /src \
  && test "$(git -C /src rev-parse HEAD)" = "9f2d959d6a100869c11b40cdb6a58447f4a41ace"
RUN cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DUSE_ASM=NO -DUSE_BLS12_381=OFF && cmake --build /build --target prover -j2

FROM node:22-trixie-slim AS build
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY deployments /app/deployments
COPY circuits/lib /app/circuits/lib
COPY circuits/fixtures /app/circuits/fixtures
COPY web ./
RUN npx vite build --config mailbox/vite.config.ts

FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgmp10 libgomp1 openssl && rm -rf /var/lib/apt/lists/*
COPY --from=rapidsnark /build/src/prover /usr/local/bin/rapidsnark
COPY --from=build /app/web/dist-mailbox /app
WORKDIR /app
RUN echo '{"type":"module"}' > package.json && mkdir /data && chown node /data
ENV DATA_DIR=/data PROVER_DIR=/prover NODE_ENV=production
USER node
EXPOSE 2525 8025
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD ["node", "-e", "fetch('http://127.0.0.1:8025/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "main.js"]
