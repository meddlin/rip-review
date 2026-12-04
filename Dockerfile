# rip-review: TanStack Start app + the tools it drives (beets, ffmpeg, rsync).
FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-trixie-slim
ARG BEETS_VERSION=2.8.0
LABEL rip-review.beets-version=$BEETS_VERSION
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg libchromaprint-tools rsync util-linux ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Same beets version as the VM's review-rips CLI, so both can share one library database
RUN python3 -m venv /opt/beets \
 && /opt/beets/bin/pip install --no-cache-dir "beets==${BEETS_VERSION}" pyacoustid pylast requests pillow
ENV PATH=/opt/beets/bin:$PATH \
    NODE_ENV=production \
    PORT=3000 \
    HOME=/home/arm \
    BEETSDIR=/home/arm/.config/beets
WORKDIR /app
COPY --from=build /app/.output ./.output
EXPOSE 3000
# Run as the arm user (UID/GID set in compose), so files on the NAS belong to arm
CMD ["node", ".output/server/index.mjs"]
