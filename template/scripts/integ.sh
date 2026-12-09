#!/usr/bin/env bash
# Build an integration batch: cherry-pick approved lane PRs onto the integration branch and open one PR.
#
#   scripts/integ.sh 412 415 418          # -> branch integ/dev1209, PR "integ/dev1209: #412 #415 #418"
#
# Why batches: full CI runs once per batch instead of once per lane PR, deploys stay at a few a day,
# and Audit does a final identity check on one branch. Commits already on the base are skipped,
# so re-running after a partial merge is safe.
set -euo pipefail

BASE="${BASE:-dev}"
NAME="integ/${BASE}$(date +%m%d)"
[ $# -gt 0 ] || { echo "usage: $0 <pr-number>..." >&2; exit 2; }

git fetch -q origin "$BASE"
# a second batch on the same day gets a suffix
if git ls-remote --exit-code --heads origin "$NAME" >/dev/null 2>&1; then NAME="${NAME}-$(date +%H%M)"; fi
git switch -q -c "$NAME" "origin/$BASE"

for pr in "$@"; do
  head=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
  git fetch -q origin "pull/$pr/head"
  # cherry-pick only commits whose patch is not already on the base (git cherry marks those with "+")
  picks=$(git cherry "origin/$BASE" "$head" | awk '$1 == "+" { print $2 }')
  if [ -z "$picks" ]; then echo "#$pr: nothing new, skipped"; continue; fi
  echo "#$pr: $(echo "$picks" | wc -l | tr -d ' ') commit(s)"
  git cherry-pick -x $picks
done

git push -q -u origin "$NAME"
gh pr create --base "$BASE" --head "$NAME" \
  --title "$NAME: $(printf '#%s ' "$@")" \
  --body "Integration batch of $(printf '#%s ' "$@"). Each member was approved by Audit at its head; Audit runs a final identity check on this branch."
