# claude-code-lanes

[![CI](https://github.com/jrallis-1/claude-code-lanes/actions/workflows/ci.yml/badge.svg)](https://github.com/jrallis-1/claude-code-lanes/actions/workflows/ci.yml)

A template for running **several Claude Code sessions on one codebase at once**, with:

- one owner per area;
- an independent auditor;
- integration batches;
- a CI gate that notices when tests silently disappear.

It is the generic version of how [Cortex9](https://cortex9.ai), an AI assistant platform (pre-launch), has been built since October 2026: up to 8 lanes in parallel, ≈ 5 dev-environment deploys a day, and 14,151 tests on every CI run. In Cortex9 most of these rules are kept by convention and review. The template turns them into hooks and required checks.

**Read the write-up: https://lanes.pandorapc.gr** (source: [`docs/write-up.md`](docs/write-up.md)).

## What is in `template/`

| File | What it does |
|---|---|
| `CLAUDE.md` | The rules every lane shares: lanes and ownership, how a change flows, standing rules, the pause document |
| `lanes/<lane>.md` | One role file per lane (Architect, Backend, Frontend, Audit, Server, QA). It becomes that worktree's gitignored `CLAUDE.local.md` |
| `.claude/lanes.json` | Who owns which paths, what only the Architect may touch, commands no lane may run |
| `.claude/hooks/lane-guard.mjs` | **PreToolUse hook** on the edit tools and shell: blocks edits outside the lane's area (and names the owner), architect-only files, other worktrees, force-pushes (parsed, not substring-matched), and pushes to protected branches or merges by anyone but the Architect. Fails closed |
| `.claude/hooks/handoff-check.mjs` | **Stop hook**: a lane with uncommitted work is sent back once, to commit, stamp AS-BUILT and report |
| `.claude/skills/` | `integ-batch` (Architect), `audit-review` (Audit), `pause-resume` |
| `.claude/agents/revert-probe.md` | A subagent that reverts a PR's fix in a scratch worktree and reports which tests still pass, i.e. test nothing |
| `.github/workflows/audit-gate.yml` | Sets an `audit-gate` status: green only when the latest `AUDIT: APPROVE <sha>` comment from a collaborator matches the PR's **current** head. Edited verdicts don't count. Workflow and script run from the base branch (`pull_request_target`, no PR code executed), so a PR cannot change the gate |
| `.github/workflows/ci.yml` | Fast checks on lane PRs; the full sharded suite and the count gate only on `integ/*` and the integration branch |
| `.github/workflows/lane-scope.yml` + `scripts/lane-scope.mjs` | Fails a lane PR (`<lane>/<topic>`) that changes files outside the lane's area, which catches shell writes the hook cannot see. Unknown branch prefixes fail too. Runs from the base branch (`pull_request_target`), so a PR cannot edit the check |
| `scripts/count-gate.mjs` | Fails when the number of **executed** tests differs from `tests/BASELINE` (dotnet, vitest, jest, pytest, go, node) |
| `scripts/integ.sh` | Checks each PR's Audit verdict, then cherry-picks them onto `integ/devMMDD` in a throwaway worktree (skipping commits already on the base; aborting cleanly on a conflict) and opens one PR |
| `scripts/new-lane.sh` | Creates a lane: worktree, branch, role file, lane marker, all kept out of git |
| `docs/templates/` | Decision (with acceptance pins and an AS-BUILT stamp), pause document, owner digest |

## Quick start

```bash
cp -r template/. /path/to/your/repo/       # then edit .claude/lanes.json to match your folders
cd /path/to/your/repo
echo "CLAUDE.local.md" >> .gitignore && echo ".claude/lane.json" >> .gitignore
scripts/new-lane.sh backend                 # ../<repo>-lanes/backend; PR branches are backend/<topic>
scripts/new-lane.sh audit
# open one Claude Code session per worktree; the Architect works in the main checkout
```

In branch protection for the integration branch, require the **`audit-gate` status** (not the workflow job, which always succeeds after reporting) the **`lane-scope` status** (same pattern), and the **count-gate** job. Set `tests/BASELINE` to your current executed-test count first: it ships as `0`, so the count gate fails until you do. Start with two code lanes plus Audit, and add lanes only when one is clearly overloaded.

## Design choices

- **Three layers.** The hook is the fast, friendly layer: it exits with code 2 and a reason, which Claude Code shows to the model at the moment it matters. It guards the edit tools and git/gh commands, but a shell (`sed -i`, redirects, even turning hooks off) can still write files. The **lane-scope** PR check catches those, and **branch protection** is the real boundary.
- **The lane identity is a file, not an environment variable.** `.claude/lane.json` is written once per worktree. Hook processes reliably see the project directory, while documentation does not promise that `settings.local.json` `env` values reach hooks.
- **The audit gate keys on the commit, not the author.** Lanes usually share one GitHub account. A verdict counts only for the exact head it names, so a new push needs a new review, and the latest verdict wins.
- **Count executed tests, not just failures.** A filter that matches nothing or a shard that runs zero tests is otherwise "green".
- **Zero dependencies.** Plain Node ≥ 22 and bash, so the template drops into any stack.

## Tests

```bash
npm test     # 51 tests: lane-guard rules (incl. the push forms that must and must not be blocked), the real hooks
             # run end to end (stdin JSON → exit code, failing closed), the Stop hook, audit-gate decisions,
             # count-gate parsing and shard summing, lane-scope, the site renderer
```

The write-up page is generated from the Markdown with `node site/build.mjs` (escaping first, small Markdown subset, no dependencies).

MIT licensed.
