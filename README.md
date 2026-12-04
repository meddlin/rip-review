# rip-review

Web app for reviewing rips on the ripping VM before they are saved to the NAS: movies, TV and music, plus fixing what's already there. Built with [TanStack Start](https://tanstack.com/start) (React, TypeScript) and deployed by the `review_app` Ansible role as a Docker container. User guide: [`content/articles/ripping-vm.md`](../../content/articles/ripping-vm.md).

## How it's put together

- `src/routes/`: pages (`/` queue, `/video/$id`, `/music/$id`, `/library`, `/rejected`, `/login`) and `/api/thumb` (JPEG frames for thumbnails).
- `src/server/fns.ts`: every server function the pages call. Each one requires a session (`auth.ts`).
- `src/server/`: staging scan, NAS library and safe file moves (`library.ts`), ARM job list and database (`arm.ts`, `armdb.ts`), TMDb, MusicBrainz, TheDiscDB (`discdb.ts`), beets, background task queue, sqlite save history.
- `src/lib/discdb.ts`: matches a rip's titles to a TheDiscDB disc (by length, using MakeMKV's title order to tell same-length titles apart) and turns the match into roles, names, Jellyfin extras folders and episode numbers. Tested against real TheDiscDB data in `test/fixtures/`.
- `src/lib/`: pure naming and planning logic shared by the browser and server (`media.ts`, `plan.ts`). Unit-tested in `test/`.

beets does the music filing. The app always passes the release the user picked (`beet import -S <mbid>` with a small config overlay), so beets never prompts.

Screenshots of every page: [`docs/screenshots/`](docs/screenshots/).

## Develop

```bash
npm install
npm test            # unit tests
npm run typecheck
npm run build && npm start   # http://localhost:3000
```

The server shells out to `ffprobe`, `ffmpeg`, `rsync` (3.x, for `--info=progress2`), `findmnt` and `beet`, so run it in the Docker image for anything beyond the unit tests:

```bash
docker build -t rip-review:dev .
docker run --rm -p 3300:3000 --user 1001:1001 \
  -e APP_PASSWORD=dev -e REQUIRE_NETWORK_MOUNT=false -e SETTLE_MINUTES=0 \
  -v /path/to/fake/home/arm:/home/arm -v /path/to/fake/nas:/mnt/nas rip-review:dev
```

Settings are environment variables; see `src/server/config.ts` (the role writes them to `/opt/rip-review/.env`).
