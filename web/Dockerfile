# The public demo: a static site with the proving files inside.
# Build it from the root of the repository: docker build -f web/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY deployments /app/deployments
COPY web/scripts ./scripts
ARG PROVER_SOURCE
RUN npm run prover
COPY circuits/lib /app/circuits/lib
COPY circuits/fixtures /app/circuits/fixtures
COPY web ./
RUN npm run build

FROM nginx:1-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1/prover/manifest.json
