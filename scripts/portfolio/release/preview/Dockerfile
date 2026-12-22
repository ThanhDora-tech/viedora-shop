FROM node:22.20.0-bookworm-slim@sha256:b21fe589dfbe5cc39365d0544b9be3f1f33f55f3c86c87a76ff65a02f8f5848e
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@10.25.0 && test "$(pnpm --version)" = 10.25.0
USER node
WORKDIR /home/node
COPY --chown=node:node package.json pnpm-lock.yaml ./
RUN pnpm fetch --frozen-lockfile --ignore-scripts --store-dir=/home/node/store
ENV NEXT_TELEMETRY_DISABLED=1 CI=true CHECKPOINT_DISABLE=1
