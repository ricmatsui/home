FROM node:24.14-trixie@sha256:81649592d9833d9220423561fc517b34e932b751873274024c2a969ff4a9bfc2

# glibc's allocator holds on to what libvips frees: ~150 MB after twenty window
# replays, against ~30 MB and flat for jemalloc set to hand pages straight back.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libjemalloc2 \
    && rm -rf /var/lib/apt/lists/*
ENV LD_PRELOAD=/usr/lib/x86_64-linux-gnu/libjemalloc.so.2
ENV MALLOC_CONF=narenas:2,dirty_decay_ms:0,muzzy_decay_ms:0

WORKDIR /home/node/app

COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile

COPY src ./src
COPY tsconfig.json ./

RUN yarn run build

USER node

CMD ["node", "dist/index.js"]
