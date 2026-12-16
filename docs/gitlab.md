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

The job uses Opengrep v1.14.1, the version installed on the runner Mac (`~/.opengrep/cli/v1.14.1`).
Its sha256 matches the one GitHub publishes for that release. If that copy is missing, the job downloads
the binary into the runner's cache folder. Downloads from GitHub releases are very slow from that Mac
(about 20 KB/s, so hours for v2.x's 175 MB binary). To update, install the new version on the runner first:

```bash
curl -fsSL https://raw.githubusercontent.com/opengrep/opengrep/main/install.sh | bash -s -- -v v2.1.0
```

Then change `OPENGREP_VERSION` and `OPENGREP_SHA256` in `.gitlab-ci.yml` together. The sha256 is the one
GitHub shows for the `opengrep_osx_arm64` asset:

```bash
gh api repos/opengrep/opengrep/releases/tags/v2.1.0 --jq '.assets[] | select(.name=="opengrep_osx_arm64") | .digest'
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

The jobs run on the instance runner `Darriens-MacBook-Pro-macos`. It is macOS on arm64 with the
**shell** executor and the tags `macos, arm64`, and it doesn't take untagged jobs. Jobs run directly on
that Mac, not in a container: `image:` does nothing. Node comes from the Mac's nvm (`~/.nvm`). The
runner's environment has no locale, so the opengrep job sets `LANG`/`LC_ALL` to UTF-8. Without it, opengrep
crashes reading rule files. The runner takes one job at a time
(`concurrent = 1` in `~/.gitlab-runner/config.toml`).

Image builds, the integration and browser tests, and the shellcheck/ansible-lint checks stay on GitHub
Actions. They need Linux, Docker and apt, which this runner doesn't have.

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
