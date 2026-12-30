# GitLab

The project is on the self-hosted GitLab at
[gitlab.tail08e983.ts.net/meddlin/rip-review](https://gitlab.tail08e983.ts.net/meddlin/rip-review)
(private, on the tailnet). Its CI tests every change, builds the images and publishes them to the
project's container registry, where the ripping VM can pull them. Nothing in that needs GitHub.

GitLab also pushes every change to GitHub ([github.com/meddlin/rip-review](https://github.com/meddlin/rip-review))
with a [push mirror](#push-mirror-from-gitlab-to-github). GitHub Actions still runs there and publishes
to GHCR when it passes, for anyone using the public images.

## CI

[`.gitlab-ci.yml`](../.gitlab-ci.yml) runs on every merge request, every push to `main` and every version tag:

| Job | What it does |
|-----|--------------|
| `opengrep` | Runs [Opengrep](https://github.com/opengrep/opengrep) (pinned version, checked against its sha256) with the `security` rules for JavaScript, TypeScript, Dockerfile, Bash and docker-compose from [opengrep-rules](https://github.com/opengrep/opengrep-rules), pinned to a commit. The job fails on any finding. Its reports are kept as `gl-sast-report.json` and `opengrep.sarif` in the job's artifacts. |
| `build` | `npm ci`, `npm run build`, `npm run typecheck` on Node 24. |
| `unit-tests`, `integration`, `e2e` | `npm test`, `npm run test:integration`, `npm run test:e2e`. A failed browser test keeps its screenshots and trace as artifacts. |
| `host-setup` | `shellcheck` and `ansible-lint` on `host/`. Runs only when `host/`, the disc viewer's scripts or the CI file change. |
| `app-image`, `disc-viewer-image` | Build the two images with [Kaniko](https://github.com/osscontainertools/kaniko) and push them to the registry. On a merge request, the disc viewer is built only when it changes. |
| `check-image`, `check-disc-viewer` | Run the images just pushed: the tools the app needs are there, and the web page loads. |
| `mirror-images` | On `main`, copies the Dockerfiles' base images (such as `node:26-trixie-slim`) from Docker Hub into the registry, for the next builds. Nothing waits for it. |
| `publish` | On `main`, tags both images `latest`; on a tag such as `v0.2.0`, tags them `0.2.0`. Runs only when every other job passed, except `mirror-images`. |

The project only lets an MR merge after its pipeline passes. Auto DevOps is off, so a branch without
`.gitlab-ci.yml` runs no pipeline.

The job uses Opengrep 2.1.0 (the static Linux binary `opengrep_linux_x86`). Downloads from GitHub
releases crawl on this network, so it comes from the instance's shared mirror, the generic package
registry of [meddlin/ci-tools](https://gitlab.tail08e983.ts.net/meddlin/ci-tools). The mirror needs no
token. The job checks the binary against the sha256 GitHub publishes for it. To change versions, pick
one from the ci-tools README and set `OPENGREP_VERSION`, `OPENGREP_ASSET` and `OPENGREP_SHA256` in
`.gitlab-ci.yml` together. To mirror a version that isn't listed, follow "Adding a version" in that README.

To update the rules, set `OPENGREP_RULES_SHA` to a newer commit of opengrep-rules:

```bash
gh api repos/opengrep/opengrep-rules/commits/main --jq .sha
```

The rest of opengrep-rules (style, i18n, "correctness") gave about 200 findings on this code, nearly all
noise, so the job loads only the `security` folders. To run the same scan locally, see the job's script.

To skip a finding that isn't a real problem, put `// nosemgrep: <rule-id> -- why` on the line before it
(`#` in shell and Dockerfiles). There are two today: the missing `USER` in the `Dockerfile` (compose sets
the user) and the HTML template string in `scripts/icons.mjs`.

### The runner

The jobs run on the instance runner `gitlab-server-docker` (#2) on the GitLab server: Linux amd64 with
the **Docker** executor and the tags `linux, docker`. Each job runs in a `node:24-trixie` container. The
npm jobs share npm's download cache (`.npm/`), keyed on `package-lock.json`. The image sets no locale,
so the opengrep job sets `LANG`/`LC_ALL` to `C.UTF-8`. Without it, opengrep crashes reading rule files.

The runner isn't privileged, so jobs can't run Docker. Kaniko builds images without it, and the checks
use the finished image as the job's own container and as a service next to it.

Downloads from outside sometimes hang on this network. So base images are mirrored in the registry,
Chromium and the npm and pip packages are kept in the runner's cache, and a job whose download hangs is
stopped by a short timeout and run once more.

## The images

They're in the project's registry (**Deploy → Container registry**):

| Image | Tags |
|-------|------|
| `gitlab.tail08e983.ts.net:5050/meddlin/rip-review` | `latest`, `0.2.0`…, the full commit SHA of every build of `main`, `mr-<number>` |
| `gitlab.tail08e983.ts.net:5050/meddlin/rip-review/disc-viewer` | the same |
| `gitlab.tail08e983.ts.net:5050/meddlin/rip-review/cache` | Kaniko's cached layers. Safe to delete; the next build is slower. |
| `gitlab.tail08e983.ts.net:5050/meddlin/rip-review/library/…` and `…/jlesage/…` | Copies of the base images, under their Docker Hub names. Safe to delete; builds then use Docker Hub until the next `main` pipeline copies them again. |

A commit SHA tag exists as soon as the image is built, before its checks. Only `latest` and version
tags are known to have passed.

Old tags pile up. To remove them, turn on **Settings → Packages and registries → Container registry
cleanup policies** (it never removes `latest`). The disk space comes back only when the server
collects garbage: `sudo gitlab-ctl registry-garbage-collect -m` (the registry is down while it runs).

## Pulling the images on the VM

The registry is private and only on the tailnet, so the VM needs both of these, once.

**1. Put the VM on the tailnet.** On the VM, [install Tailscale](https://tailscale.com/docs/install/linux), then:

```bash
sudo tailscale up
```

Open the link it prints and approve the VM. In the Tailscale admin console, turn off key expiry for it,
or it drops off after a few months. Then check it reaches the registry; `401` is right (it wants a login):

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://gitlab.tail08e983.ts.net:5050/v2/
```

**2. Make a deploy token.** In GitLab: **Settings → Repository → Deploy tokens → Add token**, named
`ripper-vm`, with only the `read_registry` scope. GitLab shows the token once. Put it in `host/settings.yml`
on your own computer:

```yaml
rip_review_image: gitlab.tail08e983.ts.net:5050/meddlin/rip-review
disc_viewer_image: gitlab.tail08e983.ts.net:5050/meddlin/rip-review/disc-viewer
registry_username: "gitlab+deploy-token-…"
registry_password: "…"
```

Then apply it:

```bash
cd host && ./setup.sh --tags rip_review
```

That logs the VM's Docker in to the registry, points `/opt/rip-review/.env` at the images, pulls them and
restarts rip-review. From then on, updates work as in [Update the VM](../README.md#update-the-vm).

**Without `setup.sh`:** run `sudo docker login gitlab.tail08e983.ts.net:5050` with the token on the VM, copy the
current `deploy/compose.yaml` over, and set `RIP_REVIEW_IMAGE` and `DISC_VIEWER_IMAGE` in `.env`.

**To go back to GitHub's images:** remove those four lines from `settings.yml` and run the same command.

## Push mirror from GitLab to GitHub

The push mirror pushes branches and tags to GitHub within a few minutes of every push to GitLab.
Merges on GitLab then reach GitHub `main`, and GitHub Actions runs there. The VM doesn't depend on it.

### 1. Make a GitHub token

On GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
Generate new token**.

- **Resource owner:** meddlin
- **Repository access:** Only select repositories → `meddlin/rip-review`
- **Permissions → Repository:**
  - **Contents:** Read and write
  - **Workflows:** Read and write. GitHub rejects a push that changes `.github/workflows/` without it.
- **Expiration:** your choice. The mirror stops when the token expires. Put a reminder on the date.

Copy the token.

GitHub branch protection on `main` must let this token push: no "Require a pull request before
merging" for `main`, or the token's owner allowed to bypass it. Otherwise the mirror fails on `main`.

### 2. Add the mirror in GitLab

**In the web UI:** open the project, then **Settings → Repository → Mirroring repositories → Add new**.

- **Git repository URL:** `https://github.com/meddlin/rip-review.git`
- **Mirror direction:** Push
- **Authentication method:** Username and Password
- **Username:** your GitHub username
- **Password:** the token from step 1
- **Keep divergent refs:** on. If a branch on GitHub has commits GitLab doesn't, the mirror skips
  that branch and reports the error. Without it, the mirror force-pushes over them.
- **Mirror only protected branches:** on, to send only `main` (and other protected branches) and
  not every work branch. Tags are always pushed.

Click **Mirror repository**. Then click the **Update now** button (the sync arrows) to push straight away.

**Or with glab**, so the token doesn't land in your shell history:

```bash
read -rs GITHUB_TOKEN
```

```bash
glab api -X POST projects/meddlin%2Frip-review/remote_mirrors -f url="https://meddlin:${GITHUB_TOKEN}@github.com/meddlin/rip-review.git" -f enabled=true -f keep_divergent_refs=true -f only_protected_branches=true
```

```bash
unset GITHUB_TOKEN
```

Check it and push straight away:

```bash
glab api projects/meddlin%2Frip-review/remote_mirrors --jq '.[] | {id, url, update_status, last_error}'
```

```bash
glab api -X POST projects/meddlin%2Frip-review/remote_mirrors/<id>/sync
```

### 3. Pick one place to merge

A push mirror only goes one way. Once GitLab is where MRs merge, stop merging pull requests on GitHub.
A commit made on GitHub `main` makes the branches diverge, and the mirror stops updating `main`
(with "Keep divergent refs" on) until you get that commit into GitLab:

```bash
git fetch origin main && git push gitlab origin/main:main
```

That works only when GitHub is ahead of GitLab. If both have new commits, merge them locally and push to GitLab.

Dependabot (`.github/dependabot.yml`) opens its pull requests on GitHub. Turn it off, or bring each
update over to GitLab as an MR rather than merging it on GitHub.

### Troubleshooting

- **Settings → Repository → Mirroring repositories** shows the last update and the last error.
- `Authentication failed`: the token expired or lacks Contents: write. Make a new one and edit the mirror's password.
- `refusing to allow a Personal Access Token to create or update workflow`: the token lacks the **Workflows** permission.
- `protected branch hook declined`: GitHub branch protection blocks the push. See step 1.
- `Some refs have diverged`: GitHub has commits GitLab doesn't. See step 3.
