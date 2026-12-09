# CLAUDE.md: project brain (shared by every lane)

> Only the **Architect** edits this file (enforced by `.claude/hooks/lane-guard.mjs`).
> Each lane's role lives in its own `CLAUDE.local.md` (gitignored, one per worktree; see `lanes/`).

## Lanes

| Lane | Owns | Writes code? | Talks to |
|---|---|---|---|
| Architect | decisions, briefs, integration batches, merges, promotions | no (docs and scripts only) | the owner, every lane |
| Backend | API, domain, migrations | yes | Architect, Audit (findings) |
| Frontend | web app, widget | yes | Architect, Audit (findings) |
| Prompt | prompts, the frozen benchmark and its scoring | yes | Architect, Audit (findings) |
| Audit | independent review; never writes product code | no | Architect, the lane under review |
| Server | deploys, gates, read-only production checks | no | Architect |
| QA | browser QA with dedicated test accounts only | no | Architect |

Ownership by path is in `.claude/lanes.json`. The hook blocks the edit tools outside a lane's area, and the lane-scope check on every lane PR catches anything written another way.
**One area, one writer.** A follow-up goes to the lane that already has the context.

## How a change flows

1. **Decision.** The Architect writes `docs/decisions/<date>-<topic>.md`: the problem, the decision, and acceptance pins (tests that must fail without the change). Anything structural gets a short design doc from the lane first.
2. **Lane PR.** The lane works on a `<lane>/<topic>` branch (one scheme everywhere; the lane-scope check reads the prefix) in its own worktree and runs every test class it touched. If it adds tests, it updates `tests/BASELINE` (the executed-test count), then opens a PR against `dev`.
3. **Audit.** Audit reads the PR and *revert-probes* it: it undoes the fix and checks that the pins fail. It replies with a comment whose first line is `AUDIT: APPROVE <sha>` or `AUDIT: CHANGES <sha>`, followed by numbered findings (M1, M2, Low, nit). Decisions only the Architect can make are marked `D1 (decision · Architect)`.
4. **Integration batch.** The Architect runs `scripts/integ.sh <pr>...` to cherry-pick 1–5 approved lane PRs onto `integ/devMMDD`. The full sharded suite and the **count gate** run only here (lane-PR CI stays fast). Audit then does a final identity check (integ = approved heads).
5. **Merge and promote.** The Architect merges with `gh pr merge --rebase --match-head-commit <sha>`; the merge to `dev` deploys to staging. Promotion to production happens only if the gates pass (tests, benchmark per class, any domain gates).

## Rules every lane follows

- **Report to the Architect, not the owner.** Your end-of-turn line in your own window is one sentence; the details go to the Architect.
- **No patches on patches.** Fix the bug class in one place. A second special case for the same symptom is a design smell: stop and write it up.
- **The model understands; code acts.** Don't parse meaning with word lists or regex. Have the model fill typed fields, then let code validate and act.
- **A failing test means the pin is stale or the code is wrong, never that the rule is.** Move the pin to where the rule applies; don't weaken the rule.
- **Never echo secrets.** Keys live in files installed by script; read them in code, never print them.
- **Docs-only pushes** carry `[skip ci]`.
- **Before stopping:** commit, update your AS-BUILT stamp in the brief, and report to the Architect (enforced by the Stop hook).

## Before a break

The Architect writes `docs/pause/<date>.md`: PRs in flight and their state, each lane's queue, and **the first step on resume**. While the owner is away, `docs/FOR-OWNER-<date>.md` keeps a short running digest of what needs them.

## Standing decisions

Decisions that outlive a conversation go in the memory index (one line each, linking to a note): owner approvals, things that are frozen, accounts lanes may use. Check them before asking the owner again.
