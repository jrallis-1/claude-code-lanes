# claude-code-lanes

[![CI](https://github.com/jrallis-1/claude-code-lanes/actions/workflows/ci.yml/badge.svg)](https://github.com/jrallis-1/claude-code-lanes/actions/workflows/ci.yml)

A template for running **several Claude Code sessions on one codebase at once**, with:

- one owner per area;
- an independent auditor;
- integration batches;
- a CI gate that notices when tests silently disappear.

It is the generic version of how [Cortex9](https://cortex9.ai), a production AI assistant platform, has been built since October 2026: up to 8 lanes in parallel, ≈ 5 staging deploys a day, and 14,151 tests on every CI run.

**Read the write-up: https://lanes.pandorapc.gr** (source: [`docs/write-up.md`](docs/write-up.md)).

## What is in `template/`

| File | What it does |
|---|---|
| `CLAUDE.md` | The rules every lane shares: lanes and ownership, how a change flows, standing rules, the pause document |
| `lanes/<lane>.md` | One role file per lane (Architect, Backend, Frontend, Audit, Server, QA). It becomes that worktree's gitignored `CLAUDE.local.md` |
| `.claude/lanes.json` | Who owns which paths, what only the Architect may touch, commands no lane may run |
| `.claude/hooks/lane-guard.mjs` | **PreToolUse hook**: blocks edits outside the lane's area (and names the owner), changes to architect-only files, force-pushes, and merges by anyone but the Architect |
| `.claude/hooks/handoff-check.mjs` | **Stop hook**: a lane with uncommitted work is sent back once, to commit, stamp AS-BUILT and report |
| `.claude/skills/` | `integ-batch` (Architect), `audit-review` (Audit), `pause-resume` |
| `.claude/agents/revert-probe.md` | A subagent that reverts a PR's fix in a scratch worktree and reports which tests still pass, i.e. test nothing |
| `.github/workflows/audit-gate.yml` | A required status that is green only when the latest `AUDIT: APPROVE <sha>` comment matches the PR's **current** head |
| `.github/workflows/ci.yml` | Fast checks on lane PRs; the full sharded suite and the count gate only on `integ/*` and the integration branch |
| `scripts/count-gate.mjs` | Fails when the number of **executed** tests differs from `tests/BASELINE` (dotnet, vitest, jest, pytest, go, node) |
| `scripts/integ.sh` | Cherry-picks approved lane PRs onto `integ/devMMDD` (skipping commits already on the base) and opens one PR |
| `scripts/new-lane.sh` | Creates a lane: worktree, branch, role file, lane marker, all kept out of git |
| `docs/templates/` | Decision (with acceptance pins and an AS-BUILT stamp), pause document, owner digest |

## Quick start

```bash
cp -r template/. /path/to/your/repo/       # then edit .claude/lanes.json to match your folders
cd /path/to/your/repo
echo "CLAUDE.local.md" >> .gitignore && echo ".claude/lane.json" >> .gitignore
scripts/new-lane.sh backend                 # ../<repo>-lanes/backend, branch lane/backend
scripts/new-lane.sh audit
# open one Claude Code session per worktree; the Architect works in the main checkout
```

Make **audit-gate** and **count-gate** required checks on your integration branch. Start with two code lanes plus Audit, and add lanes only when one is clearly overloaded.

## Design choices

- **Rules that matter are enforced, not requested.** Ownership, architect-only files and forbidden commands live in a hook that exits with code 2 and gives the reason. Claude Code shows that reason to the model, which then routes the change correctly instead of retrying.
- **The lane identity is a file, not an environment variable.** `.claude/lane.json` is written once per worktree. Hook processes reliably see the project directory, while documentation does not promise that `settings.local.json` `env` values reach hooks.
- **The audit gate keys on the commit, not the author.** Lanes usually share one GitHub account. A verdict counts only for the exact head it names, so a new push needs a new review, and the latest verdict wins.
- **Count executed tests, not just failures.** A filter that matches nothing or a shard that runs zero tests is otherwise "green".
- **Zero dependencies.** Plain Node ≥ 22 and bash, so the template drops into any stack.

## Tests

```bash
npm test     # 22 tests: lane-guard rules and the real hook run end to end (stdin JSON → exit code),
             # the Stop hook, audit-gate decisions, count-gate parsing for six runners, the site renderer
```

The write-up page is generated from the Markdown with `node site/build.mjs` (escaping first, small Markdown subset, no dependencies).

MIT licensed.
