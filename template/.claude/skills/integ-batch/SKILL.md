---
name: integ-batch
description: Build an integration batch from approved lane PRs, check every member is green at its approved head, open the integ PR and hand it to Audit for the final identity check. Use when the Architect is ready to merge lane work.
disable-model-invocation: true
---

Build an integration batch from the lane PRs in $ARGUMENTS.

1. For each PR, check:
   - the latest `AUDIT:` comment is `APPROVE` for the PR's current head;
   - `gh pr checks <n>` is green at that head (an approval is not a green build);
   - its files do not overlap another member's (`gh pr diff <n> --name-only`).
   Drop any PR that fails and say why.
2. Run `scripts/integ.sh <prs>`. Commits already on `dev` are skipped automatically.
3. Wait for the full CI run on the integ PR, including the count gate. If the executed count differs from `tests/BASELINE`, find the missing or extra tests before anything else.
4. Ask Audit for the final identity check: every commit on the integ traces to an approved lane head.
5. Merge with `gh pr merge <integ> --rebase --match-head-commit <sha>`, then close the member PRs with a link to the integ.
6. Report to the owner in two lines: what is now live on staging, and what is next.
