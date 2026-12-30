# Deploying rip-review

**Quickest way:** on your own computer, run [`host/setup.sh`](../host/setup.sh). It sets up a fresh Debian/Ubuntu VM over SSH with everything below (the arm user, NAS mounts, Docker, ARM) and starts rip-review. See [Set up a VM with setup.sh](#set-up-a-vm-with-setupsh). The rest of this page explains what it does, and how to deploy by hand or with Komodo.

rip-review runs as one Docker container on the same host as [ARM](https://github.com/automatic-ripping-machine/automatic-ripping-machine) (Automatic Ripping Machine). ARM rips discs into staging folders on the host's disk; rip-review shows them for review and, once you approve, files them on the NAS. Everything it needs is in [`deploy/`](../deploy/):

| File | What it is |
|---|---|
| `compose.yaml` | The `rip-review` service, plus the optional `picard` (profile `picard`) and `disc-viewer` (profile `disc-viewer`) services |
| `.env.example` | Every setting, with its default. Copy to `.env` |
| `beets/config.yaml` | beets config: FLAC library on the NAS, MP3 copy for Navidrome, naming, cover art |

The image is `ghcr.io/meddlin/rip-review` (public; to pull from the GitLab project instead, see [gitlab.md](gitlab.md#pulling-the-images-on-the-vm)); the optional disc viewer is `ghcr.io/meddlin/rip-review-disc-viewer`, built from [`disc-viewer/`](../disc-viewer/). It contains the app, beets, ffmpeg, rsync, Chromaprint and the `review-rips` terminal command, so the host needs none of them.

## What the host needs

`deploy/` doesn't set up the host (`host/setup.sh` does). Before you start rip-review, the host must have:

1. **An `arm` user and group with UID and GID 1001** that own `/home/arm`. The container runs as 1001:1001, so everything it writes (staging, NAS files, the beets library) belongs to `arm`. `/home/arm` is mounted into the container at the same path.
2. **The NAS shares mounted** at the paths set in `.env`, all inside one folder (`NAS_ROOT`, default `/mnt/nas`). The container mounts that folder rather than each share, so a share the host mounts again replaces the old mount in the container too. Defaults:

   | Setting | Default | Holds |
   |---|---|---|
   | `MUSIC_FLAC_DIR` | `/mnt/nas/music-flac` | FLAC library (permanent copy) |
   | `MUSIC_MP3_DIR` | `/mnt/nas/music` | MP3 copy (point Navidrome only at this one, or every album appears twice) |
   | `MOVIES_DIR` | `/mnt/nas/movies` | Movies, Jellyfin/Plex layout |
   | `TV_DIR` | `/mnt/nas/tv` | TV, `Show (Year)/Season 01/Show - S01E01.mkv` |
   | `GAMES_DIR` | `/mnt/nas/games` | Optional. PlayStation 2 games, `ps2/Shadow of the Colossus (USA).iso`. Without it, game rips are listed but can't be saved |

   UID 1001 must be able to write to each share. rip-review refuses to save anything unless the destination is a mounted network share (NFS or SMB), so an unmounted share never fills the host's disk. Mount them with `nofail` in `/etc/fstab` so the host still boots when the NAS is down; the container sees a share that's mounted after it starts. If a share changes on the NAS (it's recreated, restored from a snapshot or re-exported), the host's mount goes stale ("Stale file handle") and stays broken until it's unmounted and mounted again; `setup.sh` installs a watchdog that does this (see the `nas` part below), and rip-review picks up the new mount without a restart. Mount SMB shares with `noserverino`: some NASes (Unraid user shares among them) change a folder's inode number, and without that option Linux then reports the folder as stale even though nothing changed on the NAS.
3. **Docker Engine and the compose plugin** (from Docker's apt repository; ARM doesn't work with the snap version).
4. **ARM**, configured to stage rips on the host instead of writing straight to the NAS:

   | ARM setting | Value | Why |
   |---|---|---|
   | `COMPLETED_PATH` (`arm.yaml`) | `/home/arm/media/completed/` | Finished movie/TV rips wait here (in `movies/`, `tv/`, `unidentified/`) |
   | `MINLENGTH` (`arm.yaml`) | about `120` | Rips titles of 2 minutes or more, so bonus features are kept (ARM's default, 600, skips most of them) |
   | `SKIP_TRANSCODE` (`arm.yaml`) | `true` (recommended) | Keeps MakeMKV's `.mkv` files as ripped: full quality, 4K stays 4K. ARM's default (`false`) re-encodes with HandBrake, scaling Blu-rays and 4K UHDs down to 1080p30. rip-review works either way |
   | `OUTPUTTYPE` (`abcde.conf`) | `flac` | CDs are ripped to FLAC (ARM's default is Ogg Vorbis) |
   | `OUTPUTDIR` (`abcde.conf`) | `/home/arm/music/` | CD rips wait here |
   | `ACTIONS` (`abcde.conf`) | no `playlist` | No `.m3u` files left in staging |
   | Database | `/home/arm/db/arm.db` | rip-review reads disc labels from it for duplicate checks (`ARM_DB_FILE`) |
   | Web UI | port `8080` | rip-review lists ARM's active jobs from its API (`ARM_URL`, `ARM_PUBLIC_PORT`) |

   ARM also uses `/home/arm/media/raw` and `/home/arm/media/transcode` while it works; rip-review treats rips as busy while those aren't empty (`BUSY_DIRS`), and only offers a rip once nothing in it has changed for 10 minutes (`SETTLE_MINUTES`).

## Set up a VM with setup.sh

`host/` is an Ansible playbook with a wrapper script. You run it on your own computer (macOS or Linux, with Ansible installed: `brew install ansible`), and it connects to the VM over SSH.

```bash
git clone https://github.com/meddlin/rip-review.git
cd rip-review/host
./setup.sh
```

1. **First run:** it creates `inventory.ini` and `settings.yml` (both git-ignored; `settings.yml` is readable only by you), lists what to fill in, and lists what you must have ready that it can't do for you: the VM itself with SSH access, the drive passed through to the VM, the four NAS shares writable by UID 1001 (and a fifth for PlayStation 2 games, if you want one), and a TMDb API key.
2. **Fill them in:** the VM's address and your login user in `inventory.ini`; the NAS shares, `app_password`, `tmdb_api_key` and `timezone` in `settings.yml`. Every setting is explained in the file. To keep the secrets encrypted, run `ansible-vault encrypt settings.yml`; `setup.sh` then asks for the vault password.
3. **Run `./setup.sh` again.** It checks Ansible, your two files and SSH to the VM, then asks for your sudo password on the VM (press Enter if sudo needs none). Before changing anything on the VM, the playbook checks `settings.yml` and stops with a list of what to fix (an example NAS address left in, SMB without a login, no API key for ARM's lookup). Then it:

   | Part (`--tags`) | What it does on the VM |
   |---|---|
   | `base` | Installs qemu-guest-agent, lsscsi, python3. Sets the timezone. Creates the `arm` user and group (UID/GID 1001, in `cdrom` and `video`, no password login) |
   | `nas` | Installs the NFS or SMB client, mounts the four shares (five with `nas_shares.games`) at `/mnt/nas/...` and adds them to `/etc/fstab` (`nofail`), then checks the `arm` user can write to each one. Installs `nas-watchdog.timer`, which every minute remounts a share that has gone stale and mounts one that isn't mounted (the NAS was down at boot). Its log: `journalctl -u nas-watchdog`. To unmount a share on purpose, first run `sudo systemctl stop nas-watchdog.timer` |
   | `docker` | Installs Docker Engine and the compose plugin from Docker's apt repository |
   | `arm` | Creates ARM's folders under `/home/arm`, writes `/opt/arm-docker/compose.yml` and starts ARM, installs the [drive hook](#when-the-drive-is-unplugged), then sets the ARM and abcde settings listed above (plus the metadata provider and API key, manual-wait time, `extras` folder name, eject when done). `arm_skip_transcode` (default `true`) sets `SKIP_TRANSCODE`. Installs `arm-disk-guard.timer`, because ARM never checks free space (a Blu-ray padded with decoy copies of the film can hold 300 GB of titles): every minute it checks the disk that holds `/home/arm/media`. Below `arm_disk_warn_free_gb` (120) GB free it logs a warning, and posts it to `disk_alert_url` if you set one; below `arm_disk_stop_free_gb` (40) while MakeMKV is ripping, it stops MakeMKV, so ARM fails the job and leaves its files in `raw/` for you to delete in rip-review. Its log: `journalctl -u arm-disk-guard` |
   | `rip_review` | Copies `deploy/` to `/opt/rip-review`, creates `.env` from `.env.example` on the first run and writes your settings into it, and starts rip-review (and Picard, if `picard_enabled`) |

4. **At the end** it prints the addresses and what's left to do by hand: change ARM's `admin` / `password` login, and turn off renaming in Picard. If no optical drive was found, it says so.

Re-running is safe: it only changes what differs. Run one part with `./setup.sh --tags arm`, or see what would change with `./setup.sh --check --diff`. With `rip_review_version: latest`, re-running also updates rip-review to the newest image. Settings you change by hand in `/opt/rip-review/.env` are kept, except the ones `settings.yml` sets.

## Install by hand

On a host that already meets [What the host needs](#what-the-host-needs):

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

Open `http://<host>:8090` and sign in with `APP_PASSWORD`. Logs: `sudo docker compose logs -f rip-review`. Docker keeps at most 60 MB of each container's output (3 files of 20 MB, `x-logging` in `compose.yaml`; ARM's compose file has the same limit), so a container stuck printing an error can't fill the disk.

`.env` holds the password and API key: keep it out of git (mode 600 is enough on the host).

### Picard (optional)

[MusicBrainz Picard](https://picard.musicbrainz.org/) in the browser helps with albums the search can't settle. To run it, uncomment `COMPOSE_PROFILES=picard` and `PICARD_PUBLIC_PORT=5800` in `.env` (or pass `--profile picard` to every `docker compose` command), then `sudo docker compose up -d`. rip-review then shows **Open in Picard** links.

Once, open `http://<host>:5800`, go to **Options → File naming**, and turn off both **Rename files** and **Move files**. rip-review and beets do the filing; Picard only writes tags. In Picard the music staging folder is `/storage`. Its settings are kept in `PICARD_CONFIG_DIR` (default `/home/arm/picard`).

### Disc viewer (optional)

VLC in the browser, showing the disc in the drive with its menus, to see which menu item plays which ripped title ([how to use it](usage.md#the-discs-own-menu-disc-viewer)). It reads the same drive as ARM, so while ARM rips (a job in ARM's `ripping` or `info` state) it leaves the drive alone: it closes a disc it had opened, and opens it again when ARM is done. It finds ARM at `ARM_URL`, the same setting rip-review uses; if ARM doesn't answer, it opens discs without checking. A drive in Manual mode, as the [user guide](usage.md#the-discs-own-menu-disc-viewer) has you set it, doesn't count: ARM's job then waits without reading the disc. `setup.sh` turns it on when the drive is on the VM (`disc_viewer_enabled` in `settings.yml`).

By hand: add `disc-viewer` to `COMPOSE_PROFILES` in `.env` (`COMPOSE_PROFILES=picard,disc-viewer` with Picard), uncomment `DISC_VIEWER_PUBLIC_PORT=5810`, and check two settings:

- `DISC_DEVICE`: the drive (default `/dev/sr0`). `setup.sh` sets `/dev/rip-drive`, a name that stays the same when the drive is plugged in again (see [below](#when-the-drive-is-unplugged)).
- `CDROM_GID`: the group ID that may open the drive, from `getent group cdrom` (`cdrom:x:24:`, so `24`, the default on Debian and Ubuntu).

Then `sudo docker compose up -d`. rip-review then shows a **Disc** link. The viewer has no sign-in of its own: anyone on your network can open it, as with Picard.

**DVDs** work as they are (the image includes libdvdcss).

**Blu-rays** need a keys file. VLC (libaacs) can't decrypt a Blu-ray without the disc's key, and keeps the keys in a `KEYDB.cfg` file; community-maintained key databases publish one. Put it at `DISC_VIEWER_CONFIG_DIR/aacs/KEYDB.cfg` (default `/home/arm/disc-viewer/aacs/KEYDB.cfg`), readable by the arm user. It's read each time a disc is opened, so a newer file needs no restart. Whether you may use one depends on where you live, as with libdvdcss and MakeMKV. When a Blu-ray goes in, the viewer's log says what libbluray found (`sudo docker compose logs disc-viewer`): whether the disc uses AACS and the key was found, and whether it has a Java (BD-J) menu. If the menu doesn't start, the log says so, and that the disc was opened without menus. Without the key, libaacs prints `Unable decrypt unit (AACS)!` for every block VLC reads; the log shows it once, with a count.

**Blu-ray region:** the viewer plays as a region A player (the Americas and East Asia). For discs from elsewhere, set `BLURAY_REGION` in `.env` to `B` (Europe, Africa, Oceania) or `C` (the rest of Asia), then `sudo docker compose up -d disc-viewer`. A disc for another region shows a "region mismatch" screen instead of its menu.

VLC draws the picture with OpenGL, rendered on the CPU (the VM has no GPU); expect VLC to use most of one CPU core while a disc plays. With plain X11 output (`VLC_VOUT=xcb_x11` in the service's `environment`) it uses less, but Blu-ray Java menus run without showing their buttons.

**4K UHD** isn't supported in practice: see the [user guide](usage.md#the-discs-own-menu-disc-viewer).

### When the drive is unplugged

A container only has the device files that existed when it started. Unplug the drive and plug it back in, and Linux makes a new device file for it, often under a new name (`/dev/sr1` comes back as `/dev/sr2`, because ARM still had the old one open). Until ARM and the disc viewer restart, they can't see the drive: ARM's log shows nothing when a disc goes in.

On a VM set up with `setup.sh`, this fixes itself within a few seconds of plugging the drive in. The `arm` part installs:

- **`/etc/udev/rules.d/70-rip-drive.rules`**: for a real optical drive (not the VM's own virtual CD drive), adds the fixed name `/dev/rip-drive`, and each time one is plugged in starts `rip-drive-replug@srN.service`.
- **`/usr/local/sbin/rip-drive-replug`**: restarts ARM and the disc viewer if they don't have the drive's new device file. It leaves alone a container that already has it, and one you stopped on purpose; it starts one that failed to start because the drive was missing. Its log: `journalctl -u 'rip-drive-replug@*'`.

ARM gets every drive because it runs privileged, under whatever `/dev/srN` each has, so it needs no drive setting. The disc viewer uses `/dev/rip-drive`; with several drives that's the one plugged in last.

Without `setup.sh`, restart them by hand after plugging the drive in: `sudo docker restart arm-rippers disc-viewer`. ARM may list the drive under its new name in **Settings → Drives**; set its **Drive Mode** there again if you changed it.

## Update

**VM set up with `setup.sh`:** pull `main` in the checkout that holds your `host/` settings and run `./setup.sh` again from your own computer. Step by step, and how to tell when pulling the image is enough: [Update the VM](../README.md#update-the-vm) in the README. Changes to `host/` (mount options, the NAS watchdog, ARM's settings) only reach the VM this way.

**Installed by hand or with Komodo:** set `RIP_REVIEW_VERSION` in `.env` to the tag you want (listed on the [package page](https://github.com/meddlin/rip-review/pkgs/container/rip-review)), then:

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
