# GitLab

The project is on the self-hosted GitLab at
[gitlab.tail08e983.ts.net/meddlin/rip-review](https://gitlab.tail08e983.ts.net/meddlin/rip-review)
(private, on the tailnet). GitLab can push every change to GitHub
([github.com/meddlin/rip-review](https://github.com/meddlin/rip-review)) with a push mirror.
GitHub Actions then runs the full test suite and publishes the images to GHCR, as before.

## CI

[`.gitlab-ci.yml`](../.gitlab-ci.yml) runs on every merge request and on every push to `main`:

| Job        | What it does |
|------------|--------------|
| `opengrep` | Runs [Opengrep](https://github.com/opengrep/opengrep) (pinned version, checked against its sha256) with the `security` rules for JavaScript, TypeScript, Dockerfile, Bash and docker-compose from [opengrep-rules](https://github.com/opengrep/opengrep-rules), pinned to a commit. The job fails on any finding. Its reports are kept as `gl-sast-report.json` and `opengrep.sarif` in the job's artifacts. |
| `build`    | `npm ci`, `npm run build`, `npm run typecheck` on Node 24. |

The project only lets an MR merge after its pipeline passes. Auto DevOps is off, so a branch without
`.gitlab-ci.yml` runs no pipeline.

The job uses Opengrep 1.25.0, the static Linux binary `opengrep_manylinux_x86`, checked against the sha256
GitHub publishes for it. Downloads from GitHub releases crawl on this network, so the job first looks
for the binary in this project's package registry (**Deploy → Package registry**, generic package
`opengrep`). It falls back to GitHub only if the binary isn't there. To put a version in the registry,
download the asset once, check it, and upload it:

```bash
curl -fL -o opengrep_manylinux_x86 https://github.com/opengrep/opengrep/releases/download/v1.25.0/opengrep_manylinux_x86
```

```bash
echo "9ac4aebb47ba3f7b0d8fc641ac8749cb6c2f253f616131a67d9631e00d4bea33  opengrep_manylinux_x86" | shasum -a 256 -c
```

```bash
glab api -X PUT "projects/meddlin%2Frip-review/packages/generic/opengrep/1.25.0/opengrep_manylinux_x86" --input opengrep_manylinux_x86
```

To update Opengrep, upload the new version the same way, then change `OPENGREP_VERSION` and
`OPENGREP_SHA256` in `.gitlab-ci.yml` together. The sha256 is the one GitHub shows for the asset:

```bash
gh api repos/opengrep/opengrep/releases/tags/v1.25.0 --jq '.assets[] | select(.name=="opengrep_manylinux_x86") | .digest'
```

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
build job caches npm's download cache (`.npm/`), keyed on `package-lock.json`. The image sets no locale,
so the opengrep job sets `LANG`/`LC_ALL` to `C.UTF-8`. Without it, opengrep crashes reading rule files.

Image builds, the integration and browser tests, and the shellcheck/ansible-lint checks stay on GitHub
Actions for now.

## Push mirror from GitLab to GitHub

The push mirror pushes branches and tags to GitHub within a few minutes of every push to GitLab.
Merges on GitLab then reach GitHub `main` and trigger the GitHub Actions publish.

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
