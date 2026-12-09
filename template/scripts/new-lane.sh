#!/usr/bin/env bash
# Create a lane: its own git worktree and branch, its role file, and its lane marker.
#
#   scripts/new-lane.sh backend            # -> ../<repo>-lanes/backend on branch backend/workspace
#
# Branches follow one scheme, <lane>/<topic>: the lane works on backend/<topic> branches for its PRs.
#
# Each lane gets:
#   - a separate worktree, so parallel sessions never share a working tree;
#   - CLAUDE.local.md from lanes/<lane>.md (its role; local to the worktree, never committed);
#   - .claude/lane.json, which the lane-guard hook reads to know whose rules apply.
# Per-lane test resources (a separate test database, ports) belong in a gitignored local config;
# lanes running tests in parallel against one database is the next collision after files.
set -euo pipefail

lane="${1:?usage: $0 <lane>}"
root=$(git rev-parse --show-toplevel)
role="$root/lanes/$lane.md"
[ -f "$role" ] || { echo "no role file at lanes/$lane.md" >&2; exit 2; }
node -e 'const c = require(process.argv[1]); process.exit(c.lanes[process.argv[2]] ? 0 : 1)' "$root/.claude/lanes.json" "$lane" \
  || { echo "lane \"$lane\" is not in .claude/lanes.json" >&2; exit 2; }

dir="$(dirname "$root")/$(basename "$root")-lanes/$lane"
git -C "$root" fetch -q origin dev
git -C "$root" worktree add -b "$lane/workspace" "$dir" origin/dev

cp "$role" "$dir/CLAUDE.local.md"
mkdir -p "$dir/.claude"
printf '{ "lane": "%s" }\n' "$lane" > "$dir/.claude/lane.json"

# keep both files out of git. info/exclude is shared by every worktree of the repo, which is fine:
# every lane has the same two local files. (Adding them to .gitignore works too.)
exclude="$(git -C "$dir" rev-parse --git-common-dir)/info/exclude"
mkdir -p "$(dirname "$exclude")"
grep -qx "CLAUDE.local.md" "$exclude" 2>/dev/null || printf 'CLAUDE.local.md\n.claude/lane.json\n' >> "$exclude"

echo "lane $lane ready at $dir (branch $lane/workspace; PR branches: $lane/<topic>). Open a Claude Code session there."
