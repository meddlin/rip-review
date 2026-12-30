<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/banner/banner-dark.png">
  <img alt="rip-review: review every rip from Automatic Ripping Machine before it lands on the NAS. A disc goes in, ARM rips it, you review it, and it's filed on the NAS for Jellyfin." src="docs/banner/banner-light.png">
</picture>

# rip-review

Web app for reviewing rips from [ARM](https://github.com/automatic-ripping-machine/automatic-ripping-machine) (Automatic Ripping Machine) before they are saved to the NAS: movies, TV, music and PlayStation 2 games, plus fixing what's already there. Built with [TanStack Start](https://tanstack.com/start) (React, TypeScript). It runs as a Docker container next to ARM; the image also has beets (music tagging and filing), ffmpeg and the `review-rips` terminal command.

- **Set up a VM:** `cd host && ./setup.sh` installs everything on a fresh Debian/Ubuntu VM over SSH (arm user, NAS mounts, Docker, ARM, rip-review) and tells you what to fill in first.
- **Update the VM** after new code is merged: [below](#update-the-vm).
- **Deploy:** [`docs/deploy.md`](docs/deploy.md): `setup.sh`, what the host needs, `deploy/compose.yaml`, settings, updates, Komodo.
- **Use:** [`docs/usage.md`](docs/usage.md): reviewing movies, TV and music, the library, the terminal command, troubleshooting.
- **Features:** [`docs/features.md`](docs/features.md): what rip-review adds to ARM.
- [What was tested](docs/testing.md).
- **GitLab:** [`docs/gitlab.md`](docs/gitlab.md): the GitLab repo, its CI (tests, images and publishing), pulling the images on the VM, and the push mirror to GitHub.

## Update the VM

For a VM set up with `host/setup.sh`. Run these steps on your own computer, not on the VM: `/opt/rip-review` on the VM is a copy of `deploy/` made by the playbook, not a git checkout, so there's nothing there to `git pull`.

1. **Wait for the image.** Each merge to `main` publishes a new `latest` image once its GitLab pipeline passes. Check it has finished:

   ```bash
   glab ci list --ref main --per-page 1
   ```

   (This is for a VM that pulls from GitLab: [set that up once](docs/gitlab.md#pulling-the-images-on-the-vm). A VM on GitHub's images waits for `gh run list --branch main --workflow build.yml --limit 1` instead.)

2. **Update the checkout that holds your `host/inventory.ini` and `host/settings.yml`.** Both files are git-ignored, so pulling keeps them. The playbook copies `deploy/` from this checkout to the VM, so it must be on an up-to-date `main`, not an older branch:

   ```bash
   git checkout main && git pull
   ```

3. **See what would change, then apply it:**

   ```bash
   cd host && ./setup.sh --check --diff
   ```

   ```bash
   cd host && ./setup.sh
   ```

   It asks for your sudo password on the VM (and the vault password, if `settings.yml` is encrypted). Re-running is safe: it only changes what differs. It updates the VM's own setup (NAS mounts and `/etc/fstab`, the NAS watchdog, ARM's settings), copies `deploy/` to `/opt/rip-review`, writes your settings into `.env`, and, with `rip_review_version: latest`, pulls the newest image and restarts rip-review.

4. **Check it on the VM** (`ssh` in):

   ```bash
   cd /opt/rip-review && sudo docker compose ps
   ```

   ```bash
   sudo docker inspect rip-review --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
   ```

   The second command prints the commit the running image was built from; it should be the newest commit on `main`. Then open `http://<vm>:8090`.

### Quicker: only the app changed

If the new commits don't touch `deploy/` or `host/`, the VM's setup is already right and only the image is new. Compare what's running (the commit from step 4) with `main`:

```bash
git fetch && git diff --stat <running-commit> origin/main -- deploy host
```

If that prints nothing, pulling the image on the VM is enough:

```bash
ssh <you>@<vm> 'cd /opt/rip-review && sudo docker compose pull && sudo docker compose up -d'
```

If it lists any files, run `./setup.sh` as above: a change to `host/` (mount options, the watchdog, ARM's settings) or to `deploy/` (compose file, beets config, a new setting) only reaches the VM through the playbook. When unsure, run `./setup.sh`; it does everything the quick way does.

To pin a version or roll back, see [Update](docs/deploy.md#update) in the deploy guide.

## How it's put together

- `src/routes/`: pages (`/` queue, `/video/$id`, `/music/$id`, `/game/$id`, `/library`, `/tracker`, `/rejected`, `/login`) `/api/thumb` (JPEG frames for thumbnails) and `/api/preview` (a title streamed as a 540p MP4 for watching in the review page, or as HLS for Safari, which won't play that stream: `src/server/hls.ts`).
- `src/server/fns.ts`: every server function the pages call. Each one requires a session (`auth.ts`).
- `src/server/`: staging scan, NAS library and safe file moves (`library.ts`, including sorting out a library movie folder in place, and saving a title with only some of its audio tracks through `remux.ts`), finding commentary tracks by listening (`commentary.ts`, with an optional second opinion from an audio model on an Ollama server in `ollama.ts`), review ids for staging rips and library folders (`sources.ts`), ARM job list and database (`arm.ts`, `armdb.ts`), TMDb, MusicBrainz, TheDiscDB (`discdb.ts`), beets, background task queue, and the sqlite database (`db.ts`) holding the save history and the ripping tracker (`tracker.ts`).
- `src/server/games.ts`: PlayStation 2 discs, which ARM copies whole as an `.iso` into `unidentified/`. It recognises them by the `SYSTEM.CNF` on the disc (read with `iso9660.ts`, without mounting it or any outside program), works out their SHA-1, and checks it against redump.org's list of verified discs (`redump.ts`, downloaded into `STATE_DIR/redump` and refreshed every 30 days). `src/lib/ps2.ts` parses `SYSTEM.CNF` and names the files.
- `src/lib/discdb.ts`: matches a rip's titles to a TheDiscDB disc (by length, using MakeMKV's title order to tell same-length titles apart) and turns the match into roles, names, Jellyfin extras folders and episode numbers. Tested against real TheDiscDB data in `test/fixtures/`.
- `public/`: served as is, without signing in: the web app manifest and icons that let it be added to an iPad or phone home screen and open full screen (see [usage](docs/usage.md#on-an-ipad-or-phone-add-it-to-the-home-screen)). The icons are drawn in `icon.svg`; `node scripts/icons.mjs` renders the PNGs from it. There's no service worker: nothing works without the server, and browsers only run one over HTTPS.
- `bin/review-rips`: the terminal fallback (Python, stdlib only), copied into the image. Same settings as the app.
- `deploy/`: compose file, settings template and beets config for running it.
- `disc-viewer/`: the optional disc viewer image (VLC in the browser through noVNC, on [jlesage/baseimage-gui](https://github.com/jlesage/docker-baseimage-gui)), for browsing a DVD's or Blu-ray's menus in the drive. `disc-watcher` opens a disc in VLC, with its menus, as soon as it's inserted, and opens a Blu-ray again without menus if its menu doesn't start.
- `host/`: `setup.sh` and the Ansible playbook it runs to prepare a VM (roles `base`, `nas`, `docker`, `arm`, `rip_review`).
- `src/lib/`: pure naming and planning logic shared by the browser and server (`media.ts`, `plan.ts`), the tracker's validation, matching, filters and CSV (`tracker.ts`), and disc barcodes (`barcode.ts`: check digits, and TheDiscDB releases turned into tracker rows). Unit-tested in `test/`. `barcode-reader.ts` reads barcodes from the camera in the browser with [zxing-wasm](https://github.com/Sec-ant/zxing-wasm); it and its `.wasm` load only when Scan barcodes is opened, and are served by the app.
- `test/`: unit tests (vitest). `test/server/` covers the server modules against temporary folders and real sqlite, with `fetch`, the `config` module and the external programs (`ffprobe`, `ffmpeg`, `rsync`, `findmnt`, `beet`) mocked, so the tests need none of them installed.
- `test/integration/`: integration tests. They start the built app (`.output`) with a temporary state folder and password, and call it over HTTP the way the browser does: server functions through TanStack Start's own client, with the session cookie and same-origin header, so requests go through the real routing, CSRF check, sign-in, serialization and sqlite, and pages are checked as the server renders them. They cover the Tracker page; the other server functions in `fns.ts` and pages have no tests yet.
- `test/e2e/`: browser tests. Playwright ([`playwright.config.ts`](playwright.config.ts)) starts the built app on a free port with a temporary state folder and a random password, then clicks through the Tracker page in Chromium: signing in, adding titles one at a time and pasted, statuses, filters, editing, removing, CSV export and phone width, and scanning barcodes from photos and from Chromium's fake camera. A stand-in for TheDiscDB (`test/fake-discdb.ts`, also used by the integration tests) answers the barcode lookups, and `test/e2e/setup.ts` draws the barcode pictures.

beets does the music filing. The app always passes the release the user picked (`beet import -S <mbid>` with a small config overlay), so beets never prompts.

Screenshots of every page: [`docs/screenshots/`](docs/screenshots/).

The banner at the top is drawn in [`docs/banner/banner.html`](docs/banner/banner.html); `node scripts/banner.mjs` renders its light and dark PNGs, and `social-preview.png` for the repository's social preview.

## Develop

```bash
npm install
npm test            # unit tests (npx vitest to re-run on save)
npm run test:integration   # builds, then starts the app and tests it over HTTP
npx playwright install chromium   # once, for the browser tests
npm run test:e2e    # builds, then clicks through the app in Chromium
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

Settings are environment variables, all listed in [`deploy/.env.example`](deploy/.env.example) and read in `src/server/config.ts`. beets reads `deploy/beets/config.yaml` (copied into the image as `/etc/beets/config.yaml`).

## Release

GitLab CI tests every merge request and publishes the images the ripping VM runs: see [`docs/gitlab.md`](docs/gitlab.md#ci). The rest of this section is about the GitHub mirror, which publishes the public images.

GitHub Actions ([`.github/workflows/build.yml`](.github/workflows/build.yml)) runs eight checks on every push and pull request:

- `Unit tests`: `npm test`
- `Integration tests`: `npm run test:integration`
- `Browser tests`: `npm run test:e2e` (screenshots and traces of failed tests are saved as the `playwright-results` artifact)
- `Build and type check`: the build (which generates the route tree) and `tsc`
- `image`: builds the Docker image, checks that beets, ffmpeg, fpcalc, rsync and findmnt run in it, and starts the app to make sure it serves the login page
- `Disc viewer image`: builds `disc-viewer/`, checks that VLC has DVD and Blu-ray menu support (libdvdnav, libdvdcss, libbluray with Java, libaacs), and starts it to make sure VLC runs and the page loads
- `Actions pinned to commit SHAs`: fails if a workflow uses an action by a tag or branch (see below)
- `Host setup script and playbook`: `shellcheck` on `host/setup.sh` and `ansible-lint` on the `host/` playbook

Pull requests stop there; nothing is published. When all eight pass on a push to `main` or a version tag, the workflow publishes the image to `ghcr.io/meddlin/rip-review` (and the disc viewer to `ghcr.io/meddlin/rip-review-disc-viewer`, with the same tags):

- every push to `main`: tags `latest` and the commit SHA
- a version tag (`git tag v0.2.0 && git push --tags`): tags `0.2.0` and the commit SHA

To deploy a release, set `RIP_REVIEW_VERSION` in the host's `.env` and pull (see [`docs/deploy.md`](docs/deploy.md#update)).

The image's beets version is `BEETS_VERSION` in the workflow (also the image label `rip-review.beets-version`). beets runs only in the image, so the app and `review-rips` always share one version. Before raising it, check the new version's changelog for library database changes: the host's library database is upgraded the first time the new version opens it.

### Pinned actions

Every action in the workflows is pinned to a full commit SHA, with its release tag in a comment, because a tag like `@v4` can be moved to different code:

```yaml
- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
```

Dependabot's pull requests update the SHA and the comment together. To add or update an action by hand, look up the release's commit with `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`. Run [`.github/scripts/check-pinned-actions.sh`](.github/scripts/check-pinned-actions.sh) to check before you push; the `Actions pinned to commit SHAs` check runs the same script.
