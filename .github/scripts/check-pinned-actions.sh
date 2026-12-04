#!/usr/bin/env bash
# Fails when a workflow or action uses an action, reusable workflow or Docker image by a tag or
# branch (@v4, @main, docker://node:24), which can be moved to different code. Allowed:
#   owner/repo[/path]@<40-character commit SHA>  # v1.2.3   <- the release tag, in a comment
#   ./path/in/this/repo
#   docker://image@sha256:<64-character digest>
#
# With no arguments it checks every tracked or new YAML file under .github/ and every
# action.yml in the repository. Run it from the repository root:
#   .github/scripts/check-pinned-actions.sh [file...]
set -euo pipefail

report() { # file line message
  if [ "${GITHUB_ACTIONS:-}" = true ]; then
    echo "::error file=$1,line=$2::$3"
  else
    echo "$1:$2: $3" >&2
  fi
}

list_files() {
  if [ $# -gt 0 ]; then
    printf '%s\0' "$@"
  else
    git ls-files -z --cached --others --exclude-standard -- \
      '.github/*.yml' '.github/*.yaml' \
      'action.yml' 'action.yaml' '*/action.yml' '*/action.yaml' | sort -zu
  fi
}

uses_line='^[[:space:]]*(-[[:space:]]+)?uses:'
checked=0
unpinned=0

while IFS= read -r -d '' file; do
  [ -f "$file" ] || continue
  checked=$((checked + 1))
  while IFS=: read -r line_no line; do
    # The value after "uses:", without quotes or a trailing comment.
    ref=$(printf '%s\n' "$line" | sed -E \
      -e "s/${uses_line}[[:space:]]*//" \
      -e 's/[[:space:]]+#.*$//' \
      -e "s/^[\"']//" \
      -e "s/[\"']?[[:space:]]*\$//")

    case $ref in
      ./*) continue ;; # an action in this repository
      docker://*)
        [[ $ref =~ @sha256:[0-9a-f]{64}$ ]] && continue
        report "$file" "$line_no" "$ref is a Docker image tag, which can be moved. Pin it by digest: docker://image@sha256:<digest>"
        ;;
      *)
        [[ $ref =~ ^[^@[:space:]]+@[0-9a-f]{40}$ ]] && continue
        report "$file" "$line_no" "$ref uses a tag or branch, which can be moved. Pin it to the release's full commit SHA, with the tag in a comment: owner/repo@<sha> # v1.2.3"
        ;;
    esac
    unpinned=$((unpinned + 1))
  done < <(grep -nE "$uses_line" "$file" || true)
done < <(list_files "$@")

if [ "$unpinned" -gt 0 ]; then
  echo "$unpinned reference(s) not pinned to a commit SHA or image digest." >&2
  echo "Find a release's commit SHA with: gh api repos/<owner>/<repo>/commits/<tag> --jq .sha" >&2
  exit 1
fi
echo "All actions in $checked file(s) are pinned to commit SHAs."
