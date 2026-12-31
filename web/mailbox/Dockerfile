# The mailbox of Postpaid: gets the emails, proves them and sends the proofs.
# Build it from the root of the repository: docker build -f web/mailbox/Dockerfile .
# rapidsnark (LGPL-3.0) makes the same proof as snarkjs, much faster. Its published
# program stops on processors without ADX, which many servers do not have, and
# without it the arithmetic goes through GMP, three times slower. fields.patch
# writes that arithmetic again, for any processor, and check.cpp compares both.
FROM debian:trixie-slim AS rapidsnark
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates clang cmake git libgmp-dev libomp-dev libsodium-dev make && rm -rf /var/lib/apt/lists/*
RUN git clone -q --depth 1 --branch v0.1.0 --recurse-submodules --shallow-submodules https://github.com/iden3/rapidsnark /src \
  && test "$(git -C /src rev-parse HEAD)" = "9f2d959d6a100869c11b40cdb6a58447f4a41ace"
COPY web/mailbox/rapidsnark /patch
WORKDIR /src/build
RUN mkdir before after && cp f[qr]_raw_generic.cpp before && git -C /src apply /patch/fields.patch && cp f[qr]_raw_generic.cpp after \
  && clang++ -O2 -I. /patch/check.cpp -o /tmp/check -lgmp && /tmp/check
# The instructions that the server has for sure, such as -mbmi2 on Intel since 2013. It works without any.
ARG INSTRUCTIONS=
RUN CC=clang CXX=clang++ cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS="$INSTRUCTIONS" -DUSE_ASM=NO -DUSE_BLS12_381=OFF && cmake --build /build --target prover -j2 && cp /usr/lib/llvm-*/lib/libomp.so.5 /build/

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
RUN apt-get update && apt-get install -y --no-install-recommends libgmp10 openssl && rm -rf /var/lib/apt/lists/*
COPY --from=rapidsnark /build/src/prover /usr/local/bin/rapidsnark
COPY --from=rapidsnark /build/libomp.so.5 /usr/local/lib/
RUN ldconfig && ldd /usr/local/bin/rapidsnark | grep -c 'not found' | grep -qx 0
COPY --from=build /app/web/dist-mailbox /app
WORKDIR /app
RUN echo '{"type":"module"}' > package.json && mkdir /data && chown node /data
ENV DATA_DIR=/data PROVER_DIR=/prover NODE_ENV=production
USER node
EXPOSE 2525 8025
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD ["node", "-e", "fetch('http://127.0.0.1:8025/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "main.js"]
