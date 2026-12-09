# Running Claude Code in lanes on a real AI product

*How a very small team builds an AI product with six to eight Claude Code sessions working in parallel, and the mechanisms that keep them from stepping on each other.*

**TL;DR.** Each session is a *lane* with one job and one area of the code. An Architect lane plans and merges. An independent Audit lane proves every fix with a *revert-probe* before it can merge. Work lands in small integration batches that run the full test suite once, and the build fails if the number of executed tests changes unexpectedly. In Cortex9 these rules are kept by convention, review and CI. The template in this repository turns them into hooks and required checks.

## The product and the numbers

[Cortex9](https://cortex9.ai) is an AI assistant platform for small businesses, with chat and voice agents that answer questions, take bookings and hand over to a human. It is .NET, PostgreSQL with pgvector, several LLM providers and real telephony, built by a very small team. It is pre-launch: it runs on dev and demo environments with real phone numbers and scripted test traffic. The lanes model below has been the way of working since October 2026.

| | |
|---|---|
| Repository age | since 31 March 2026 |
| Commits on the integration branch | ≈ 3,350 |
| Pull requests opened | ≈ 1,200 (456 merged directly; most lane PRs are folded into an integration batch and closed) |
| Tests executed per CI run | 14,151 |
| Lanes running at the peak | 8 |
| Dev-environment deploys | ≈ 5 a day since late November (71 in about 15 days) |
| Conversation benchmark | ≈ 130 replayed scenarios, scored per class; target ≈ 95%, and no class may drop |

## The lanes

| Lane | Owns | Writes product code |
|---|---|---|
| **Architect** | decisions, splitting work, integration batches, merges, promotions, reporting to the owner | no |
| **Backend / Frontend** | the API and domain; the admin app and the embeddable widget | yes |
| **Booking** | voice and booking flows | yes |
| **Prompt** | prompts, plus the frozen benchmark and its scoring | yes |
| **Audit** | independent review | **never** |
| **Server** | deploys, gates, read-only checks on the demo environment | no |
| **QA** | browser testing with dedicated test accounts | no |

Code lanes each work in their **own git worktree and branch**. Lanes talk through direct session-to-session messages, with the Architect as the hub; the only lane-to-lane traffic is Audit with the lane under review. The owner reads the Architect, not seven windows.

## A change, end to end

```
 decision ──► lane PR ──► Audit ───────────────► integration batch
 Architect    one lane,   revert-probe;          1–5 approved PRs,
              worktree    verdict pinned to      cherry-picked
                          a commit

 ──► full CI + count gate ──► dev ──► gates ──────────────► demo
     once per batch                       benchmark per class,
                                          domain gates
```

1. **Decision.** The Architect writes the decision and its *acceptance pins*: the tests that must fail without the change. Anything structural gets a short design doc first.
2. **Lane PR.** The owning lane builds it on its own branch and runs every test class it touched. If it adds tests, it updates the expected test count (`BASELINE`) in the same PR.
3. **Audit.** Audit does not just read the diff. It **reverts the fix and runs the pins**; a pin that still passes does not test the change. The verdict is a PR comment that starts with `AUDIT: APPROVE <sha>` or `AUDIT: CHANGES <sha>`, followed by numbered findings. Choices only the Architect can make are marked as decisions, not findings.
4. **Integration batch.** The Architect cherry-picks one to five approved PRs onto an `integ/devMMDD` branch. The full sharded suite runs here and only here; lane-PR runs are cancelled to save CI minutes. Audit does a final identity check: every commit on the batch traces to an approved head.
5. **Merge and promote.** A rebase merge pinned to the reviewed head commit deploys to the dev environment. Promotion to the demo environment is pre-approved by the owner *only if no benchmark class drops*; otherwise the Architect reports first. Domain gates come before that: scripted robot phone calls for voice, and a check that every email, SMS and booking matches its conversation transcript.

## The mechanisms that made it work

**One area, one writer.** Most multi-agent failures are not bad code; they are two sessions editing the same file, or creating migrations on top of each other. Ownership is by path, and a follow-up goes to the lane that already has the context. In Cortex9 this is a written rule that the Architect keeps when it splits work. The template adds a `PreToolUse` hook that blocks an edit tool outside the lane's area and says who owns the file, plus a CI check that catches shell-written changes the hook cannot see.

**An auditor that never writes code.** Self-review by the same session that wrote the change catches typos, not wrong assumptions. A separate lane with a fixed method (revert-probe, look for the bug class, verdict pinned to a commit) catches tests that pass for the wrong reason, which is the failure mode AI-written code is most prone to.

**Batches, not a stream.** Merging every lane PR as it lands means a full CI run and a deploy for each. Batching 1–5 PRs gives one full run, one deploy and one identity check, and 2–5 deploys a day is a pace humans can follow.

**Count the tests you ran.** "All green" stopped meaning anything the day tests started disappearing silently: a filter that matched nothing, a class that dropped out of the build, a shard that ran zero tests. Cortex9's CI now fails when fewer tests ran than the committed `BASELINE`, so a missing test is as loud as a failing one. The template's version is stricter: any difference fails, including new tests that were not added to the baseline.

**Write the pause down.** Before any break, the Architect writes the in-flight PRs, each lane's queue, and *the first step on resume*. While the owner is away, a running digest lists only what needs them. Standing decisions live in a memory index, so nobody asks the owner the same question twice.

## What broke, and what changed because of it

- **Patches on patches.** Per-case guards for one hand-off problem kept multiplying until they were replaced by a single rule: *code's line is the reply, and the model adds only through typed fields*. The rule since then: fix the bug class in one place, and treat a second special case for the same symptom as a design smell.
- **Regexes reading meaning.** Word lists for understanding Greek caller intent were brittle and grew without end. Now the model passes structured fields, and code validates them and acts. *The model understands; code acts.*
- **Tests vanished silently.** That is why the count gate exists.
- **Tokens are a budget.** Lane chatter, screenshots and full CI per PR all cost money. The fixes: fewer, batched messages; text instead of screenshots; full CI only on batches; and a cap on how much benchmark judging a release may spend.
- **Live-call code is different.** Changes to telephony hooks deploy only after Audit approves, at a moment with no calls in progress.
- **A failing test is not a reason to weaken the rule.** When a test fails only because the rule moved, the pin moves to where the rule now applies.

## What it costs, honestly

- **The owner is still the bottleneck for decisions.** The lanes remove typing, not judgement. The Architect's job is to turn every question into one decision the owner can answer in a line.
- **Coordination is work.** The hub lane spends a real share of its time routing, batching and checking. Without that, parallel lanes produce conflicts faster than features.
- **Cherry-picked batches can conflict.** Small PRs and clear ownership make that rare, but not impossible.
- **Shared accounts blur authorship.** All lanes use one GitHub account. That is why the template's audit gate keys on the verdict line and the commit, and accepts verdicts only from repository collaborators.
- **Hooks are a guide, not a wall.** A session can still write files through the shell. The hooks catch the common case at the moment it happens, and the PR checks and branch protection are the real boundary.

## Try it

The [`template/`](https://github.com/jrallis-1/claude-code-lanes/tree/main/template) folder is the generic version. It contains:

- a `CLAUDE.md` with the rules;
- one role file per lane;
- **hooks** that enforce ownership and the end-of-turn handoff;
- an **audit-gate** GitHub Action;
- the **count gate**;
- an integration-batch script;
- skills for the Architect and Audit, plus a revert-probe subagent.

Start with two lanes and Audit, and add lanes only when one is clearly overloaded.
