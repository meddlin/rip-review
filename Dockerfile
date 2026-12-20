# rip-review: TanStack Start app + the tools it drives (beets, ffmpeg, rsync).
FROM node:26-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-trixie-slim
ARG BEETS_VERSION=2.8.0
LABEL rip-review.beets-version=$BEETS_VERSION
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg libchromaprint-tools rsync util-linux ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# beets for the app and review-rips (one install, so one version writes the library database)
RUN python3 -m venv /opt/beets \
 && /opt/beets/bin/pip install --no-cache-dir "beets==${BEETS_VERSION}" pyacoustid pylast requests pillow
# beets config (compose mounts deploy/beets over it); the library database stays under /home/arm
COPY deploy/beets/config.yaml /etc/beets/config.yaml
# Terminal fallback for reviewing: docker exec -it rip-review review-rips
COPY bin/review-rips /usr/local/bin/review-rips
# For runs without /home/arm mounted (CI, local checks); compose mounts the host's over it
RUN mkdir -p /home/arm/.config/beets && chown -R 1001:1001 /home/arm
ENV PATH=/opt/beets/bin:$PATH \
    NODE_ENV=production \
    PORT=3000 \
    HOME=/home/arm \
    BEETSDIR=/etc/beets
WORKDIR /app
COPY --from=build /app/.output ./.output
EXPOSE 3000
# Run as the arm user (UID/GID set in compose), so files on the NAS belong to arm
# Create the beets library folder (beets/config.yaml keeps the library there) on first start
# nosemgrep: dockerfile.security.missing-user -- the user is set in compose, not here
CMD ["sh", "-c", "mkdir -p \"$HOME/.config/beets\" && exec node .output/server/index.mjs"]
