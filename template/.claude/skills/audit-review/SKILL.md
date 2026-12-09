---
name: audit-review
description: Review a lane pull request the Audit way. Revert-probe the fix to prove the pins fail without it, check the test-count baseline, look for the bug class, and post an AUDIT verdict comment. Use for every lane PR before it can join an integration batch.
---

Review PR $ARGUMENTS.

1. `gh pr view <n>` and the linked decision. Write down the claims: what is fixed, and which tests pin it.
2. Check out the head. Run the touched test classes and record the executed count against `tests/BASELINE`.
3. **Revert-probe:** revert the non-test changes, keep the tests, and run the pins. Every pin must fail. A pin that passes is a finding (M1): it does not test the change. Use the `revert-probe` subagent for large PRs.
4. Look one level up: is this the same mistake as an earlier fix? Is there a rule that would make the special case unnecessary?
5. Post one comment whose **first line is exactly** `AUDIT: APPROVE <head-sha>` or `AUDIT: CHANGES <head-sha>`. Then list the findings:
   - `M1`, `M2`: must fix before merge
   - `Low`: fix in this PR if cheap, otherwise file it
   - `nit`
   - `D1 (decision · Architect)`: a choice only the Architect can make
6. Send the Architect a two-line summary. When the lane pushes fixes, review the new head; old verdicts do not carry over.
