# rip-review

Web app for reviewing rips on the ripping VM before they are saved to the NAS: movies, TV and music, plus fixing what's already there. Built with [TanStack Start](https://tanstack.com/start) (React, TypeScript) and runs as a Docker container on the VM, deployed by the `review_app` role of the [homelab ripping-vm playbook](https://github.com/meddlin/homelab/tree/main/ripping-vm). User guide: [`content/articles/ripping-vm.md`](https://github.com/meddlin/homelab/blob/main/content/articles/ripping-vm.md).

## How it's put together

- `src/routes/`: pages (`/` queue, `/video/$id`, `/music/$id`, `/library`, `/rejected`, `/login`) and `/api/thumb` (JPEG frames for thumbnails).
- `src/server/fns.ts`: every server function the pages call. Each one requires a session (`auth.ts`).
- `src/server/`: staging scan, NAS library and safe file moves (`library.ts`), ARM job list and database (`arm.ts`, `armdb.ts`), TMDb, MusicBrainz, TheDiscDB (`discdb.ts`), beets, background task queue, sqlite save history.
- `src/lib/discdb.ts`: matches a rip's titles to a TheDiscDB disc (by length, using MakeMKV's title order to tell same-length titles apart) and turns the match into roles, names, Jellyfin extras folders and episode numbers. Tested against real TheDiscDB data in `test/fixtures/`.
- `src/lib/`: pure naming and planning logic shared by the browser and server (`media.ts`, `plan.ts`). Unit-tested in `test/`.
- `test/`: unit tests (vitest). `test/server/` covers the server modules against temporary folders and real sqlite, with `fetch`, the `config` module and the external programs (`ffprobe`, `ffmpeg`, `rsync`, `findmnt`, `beet`) mocked, so the tests need none of them installed. The server functions in `fns.ts` and the pages have no unit tests.

beets does the music filing. The app always passes the release the user picked (`beet import -S <mbid>` with a small config overlay), so beets never prompts.

Screenshots of every page: [`docs/screenshots/`](docs/screenshots/).

## Develop

```bash
npm install
npm test            # unit tests (npx vitest to re-run on save)
npm run build       # also generates src/routeTree.gen.ts, which the type check needs
npm run typecheck
npm start           # http://localhost:3000
```

The server shells out to `ffprobe`, `ffmpeg`, `rsync` (3.x, for `--info=progress2`), `findmnt` and `beet`, so run it in the Docker image for anything beyond the unit tests:

```bash
docker build -t rip-review:dev .
docker run --rm -p 3300:3000 --user 1001:1001 \
  -e APP_PASSWORD=dev -e REQUIRE_NETWORK_MOUNT=false -e SETTLE_MINUTES=0 \
  -v /path/to/fake/home/arm:/home/arm -v /path/to/fake/nas:/mnt/nas rip-review:dev
```

Settings are environment variables; see `src/server/config.ts` (the role writes them to `/opt/rip-review/.env`).

## Release

GitHub Actions ([`.github/workflows/build.yml`](.github/workflows/build.yml)) runs four checks on every push and pull request:

- `Unit tests`: `npm test`
- `Build and type check`: the build (which generates the route tree) and `tsc`
- `image`: builds the Docker image, checks that beets, ffmpeg, fpcalc, rsync and findmnt run in it, and starts the app to make sure it serves the login page
- `Actions pinned to commit SHAs`: fails if a workflow uses an action by a tag or branch (see below)

Pull requests stop there; nothing is published. When all four pass on a push to `main` or a version tag, the workflow publishes the image to `ghcr.io/meddlin/rip-review`:

- every push to `main`: tags `latest` and the commit SHA
- a version tag (`git tag v0.2.0 && git push --tags`): tags `0.2.0` and the commit SHA

To deploy, set `rip_review_version` in homelab's `ripping-vm/group_vars/all/main.yml` to the tag you want and run `ansible-playbook site.yml --tags review_app`.

The image's beets version is `BEETS_VERSION` in the workflow (also the image label `rip-review.beets-version`). The VM's `review-rips` CLI shares the same beets library database, so when you change it, change `beets_version` in homelab to match.

### Pinned actions

Every action in the workflows is pinned to a full commit SHA, with its release tag in a comment, because a tag like `@v4` can be moved to different code:

```yaml
- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
```

Dependabot's pull requests update the SHA and the comment together. To add or update an action by hand, look up the release's commit with `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`. Run [`.github/scripts/check-pinned-actions.sh`](.github/scripts/check-pinned-actions.sh) to check before you push; the `Actions pinned to commit SHAs` check runs the same script.
