#!/usr/bin/env bash
# Build an integration batch: cherry-pick approved lane PRs onto the integration branch and open one PR.
#
#   scripts/integ.sh 412 415 418          # -> branch integ/dev1209, PR "integ/dev1209: #412 #415 #418"
#
# Why batches: full CI runs once per batch instead of once per lane PR, deploys stay at a few a day,
# and Audit does a final identity check on one branch.
#
# Safety:
#  - works in a throwaway worktree, never in your checkout; on any failure (e.g. a cherry-pick
#    conflict) it aborts the pick and removes the worktree, leaving nothing half-done;
#  - refuses a PR unless the latest Audit verdict approves its current head (same rule as the gate);
#  - commits whose patch is already on the base are skipped, so a re-run after a partial merge is safe.
set -euo pipefail

BASE="${BASE:-dev}"
[ $# -gt 0 ] || { echo "usage: $0 <pr-number>..." >&2; exit 2; }
repo_root=$(git rev-parse --show-toplevel)
gate="$repo_root/.github/scripts/audit-gate.mjs"

# 1. every member must be approved by Audit at its current head
for pr in "$@"; do
  head=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
  verdict=$(gh api --paginate "repos/{owner}/{repo}/issues/$pr/comments" \
    --jq '[.[] | select(.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")) | {body, created_at, updated_at}]' \
    | jq -s 'add // []' | node "$gate" "$head" || true)
  if [ "$(echo "$verdict" | jq -r .state)" != "success" ]; then
    echo "#$pr: $(echo "$verdict" | jq -r .description). Not batching." >&2
    exit 1
  fi
done

# 2. build the batch in a temporary worktree
git fetch -q origin "$BASE"
NAME="integ/${BASE}$(date +%m%d)"
if git ls-remote --exit-code --heads origin "$NAME" >/dev/null 2>&1; then NAME="${NAME}-$(date +%H%M)"; fi
work=$(mktemp -d)
pushed=0
cleanup() {
  git -C "$work" cherry-pick --abort >/dev/null 2>&1 || true
  git worktree remove --force "$work" >/dev/null 2>&1 || true
  # an unpushed batch branch is useless; remove it so a re-run can reuse the name
  [ "$pushed" = 1 ] || git branch -D "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT
git worktree add -q -b "$NAME" "$work" "origin/$BASE"

for pr in "$@"; do
  head=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
  git -C "$work" fetch -q origin "pull/$pr/head"
  picks=$(git -C "$work" cherry "origin/$BASE" "$head" | awk '$1 == "+" { print $2 }')
  if [ -z "$picks" ]; then echo "#$pr: nothing new, skipped"; continue; fi
  echo "#$pr: $(echo "$picks" | wc -l | tr -d ' ') commit(s)"
  if ! git -C "$work" cherry-pick -x $picks; then
    echo "#$pr does not apply cleanly on $BASE: rebase it on $BASE in its lane, then re-run." >&2
    exit 1
  fi
done

git -C "$work" push -q -u origin "$NAME"
pushed=1
gh pr create --base "$BASE" --head "$NAME" \
  --title "$NAME: $(printf '#%s ' "$@")" \
  --body "Integration batch of $(printf '#%s ' "$@"). Each member was approved by Audit at its head; Audit runs a final identity check on this branch."
