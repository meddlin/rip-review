# Deploying rip-review

rip-review runs as one Docker container on the same host as [ARM](https://github.com/automatic-ripping-machine/automatic-ripping-machine) (Automatic Ripping Machine). ARM rips discs into staging folders on the host's disk; rip-review shows them for review and, once you approve, files them on the NAS. Everything it needs is in [`deploy/`](../deploy/):

| File | What it is |
|---|---|
| `compose.yaml` | The `rip-review` service, plus an optional `picard` service (profile `picard`) |
| `.env.example` | Every setting, with its default. Copy to `.env` |
| `beets/config.yaml` | beets config: FLAC library on the NAS, MP3 copy for Navidrome, naming, cover art |

The image is `ghcr.io/meddlin/rip-review` (public). It contains the app, beets, ffmpeg, rsync, Chromaprint and the `review-rips` terminal command, so the host needs none of them.

## What the host needs

rip-review doesn't set up the host. Before you start it, the host must have:

1. **An `arm` user and group with UID and GID 1001** that own `/home/arm`. The container runs as 1001:1001, so everything it writes (staging, NAS files, the beets library) belongs to `arm`. `/home/arm` is mounted into the container at the same path.
2. **The NAS shares mounted** at the paths set in `.env`. Defaults:

   | Setting | Default | Holds |
   |---|---|---|
   | `MUSIC_FLAC_DIR` | `/mnt/nas/music-flac` | FLAC library (permanent copy) |
   | `MUSIC_MP3_DIR` | `/mnt/nas/music` | MP3 copy (point Navidrome only at this one, or every album appears twice) |
   | `MOVIES_DIR` | `/mnt/nas/movies` | Movies, Jellyfin/Plex layout |
   | `TV_DIR` | `/mnt/nas/tv` | TV, `Show (Year)/Season 01/Show - S01E01.mkv` |

   UID 1001 must be able to write to each share. rip-review refuses to save anything unless the destination is a mounted network share (NFS or SMB), so an unmounted share never fills the host's disk. Mount them with `nofail` in `/etc/fstab` so the host still boots when the NAS is down; the container sees a share that's mounted after it starts.
3. **Docker Engine and the compose plugin** (from Docker's apt repository; ARM doesn't work with the snap version).
4. **ARM**, configured to stage rips on the host instead of writing straight to the NAS:

   | ARM setting | Value | Why |
   |---|---|---|
   | `COMPLETED_PATH` (`arm.yaml`) | `/home/arm/media/completed/` | Finished movie/TV rips wait here (in `movies/`, `tv/`, `unidentified/`) |
   | `MINLENGTH` (`arm.yaml`) | about `120` | Rips titles of 2 minutes or more, so bonus features are kept (ARM's default, 600, skips most of them) |
   | `OUTPUTTYPE` (`abcde.conf`) | `flac` | CDs are ripped to FLAC (ARM's default is Ogg Vorbis) |
   | `OUTPUTDIR` (`abcde.conf`) | `/home/arm/music/` | CD rips wait here |
   | `ACTIONS` (`abcde.conf`) | no `playlist` | No `.m3u` files left in staging |
   | Database | `/home/arm/db/arm.db` | rip-review reads disc labels from it for duplicate checks (`ARM_DB_FILE`) |
   | Web UI | port `8080` | rip-review lists ARM's active jobs from its API (`ARM_URL`, `ARM_PUBLIC_PORT`) |

   ARM also uses `/home/arm/media/raw` and `/home/arm/media/transcode` while it works; rip-review treats rips as busy while those aren't empty (`BUSY_DIRS`), and only offers a rip once nothing in it has changed for 10 minutes (`SETTLE_MINUTES`).

The [homelab `ripping-vm` playbook](https://github.com/meddlin/homelab/tree/main/ripping-vm) sets up a Proxmox VM this way (arm user, NAS mounts, Docker, ARM).

## Install

On the host:

```bash
sudo mkdir -p /opt/rip-review
git clone https://github.com/meddlin/rip-review.git /tmp/rip-review
sudo cp -r /tmp/rip-review/deploy/. /opt/rip-review/
cd /opt/rip-review
sudo cp .env.example .env
sudo chmod 600 .env
sudoedit .env    # at least APP_PASSWORD and TMDB_API_KEY; check the NAS paths
sudo docker compose up -d
```

Open `http://<host>:8090` and sign in with `APP_PASSWORD`. Logs: `sudo docker compose logs -f rip-review`.

`.env` holds the password and API key: keep it out of git (mode 600 is enough on the host).

### Picard (optional)

[MusicBrainz Picard](https://picard.musicbrainz.org/) in the browser helps with albums the search can't settle. To run it, uncomment `COMPOSE_PROFILES=picard` and `PICARD_PUBLIC_PORT=5800` in `.env` (or pass `--profile picard` to every `docker compose` command), then `sudo docker compose up -d`. rip-review then shows **Open in Picard** links.

Once, open `http://<host>:5800`, go to **Options → File naming**, and turn off both **Rename files** and **Move files**. rip-review and beets do the filing; Picard only writes tags. In Picard the music staging folder is `/storage`. Its settings are kept in `PICARD_CONFIG_DIR` (default `/home/arm/picard`).

## Update

Set `RIP_REVIEW_VERSION` in `.env` to the tag you want (listed on the [package page](https://github.com/meddlin/rip-review/pkgs/container/rip-review)), then:

```bash
cd /opt/rip-review && sudo docker compose pull && sudo docker compose up -d
```

With `RIP_REVIEW_VERSION=latest` (the default) the same two commands move to the newest build of `main`. To roll back, set the previous version or commit SHA and run them again.

If a new release changes `deploy/` (compose file, beets config or new settings), copy the changed files over and compare your `.env` with the new `.env.example`.

beets runs only inside the image, so the web app and `review-rips` always use the same beets version. Don't run another beets version against `/home/arm/.config/beets/library.db`.

## The terminal command

`review-rips` is a text-prompt fallback for the same review, useful over SSH or if the web app is down. It runs inside the container with the app's settings:

```bash
sudo docker exec -it rip-review review-rips          # everything waiting
sudo docker exec rip-review review-rips status       # what's waiting, and whether ARM is busy
```

See the [user guide](usage.md#reviewing-in-the-terminal) for the commands and prompts. To have the count of waiting rips shown when you log in, add this to `/etc/profile.d/zz-review-rips.sh` (works for users in the `docker` group):

```bash
case $- in *i*) docker exec rip-review review-rips status --brief 2>/dev/null || true ;; esac
```

## Komodo

To run it as a [Komodo](https://komo.do) stack straight from this repository instead of copying `deploy/`:

1. **Stacks → New Stack**, on the server that runs ARM.
2. Source: this Git repository (`meddlin/rip-review`, branch `main`). **Run directory:** `deploy`. **File paths:** `compose.yaml`.
3. **Environment:** paste your filled-in `.env`. Komodo writes it to `deploy/.env` before deploying, which is where `compose.yaml` reads it. Put the password and API key in Komodo variables or secrets rather than plain text if you prefer.
4. Deploy. To update, change `RIP_REVIEW_VERSION` in the environment and redeploy (with `latest`, just redeploy; Komodo pulls the image).

The beets config is read from the repo's `deploy/beets/` folder, so with Komodo, change it in git. Keep `PICARD_CONFIG_DIR` outside the checkout (the default `/home/arm/picard` is).

## Check it works

1. Insert a music CD. When ARM ejects it, it appears in rip-review's queue about 10 minutes later.
2. Insert a DVD or Blu-ray and do the same once it finishes (Blu-rays can take an hour or more).
3. `sudo docker exec rip-review beet version` prints the beets version and plugins.

If something's off, see [Troubleshooting](usage.md#troubleshooting).
