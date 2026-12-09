/**
 * Audit gate: a pull request may merge only when the Audit lane has approved its CURRENT head.
 *
 * The Audit lane posts its verdict as a PR comment whose first line is
 *
 *     AUDIT: APPROVE <sha>      or      AUDIT: CHANGES <sha>
 *
 * (<sha> = at least 7 characters of the head commit it reviewed). Lanes often share one GitHub
 * account, so the gate keys on the verdict line and the reviewed commit, not on the author.
 *
 * Rules:
 *  - only verdicts for the current head count: a new push needs a new review;
 *  - the latest verdict for that head wins (CHANGES after APPROVE blocks again);
 *  - an edited verdict does not count (post a new one), so an old approval cannot be re-pointed;
 *  - who may give a verdict is filtered by the workflow (repository collaborators only);
 *  - no verdict for the head = pending.
 *
 * Pure function + a tiny CLI wrapper for GitHub Actions (see audit-gate.yml).
 */

const VERDICT = /^\s*AUDIT:\s*(APPROVE|CHANGES)\s+([0-9a-f]{7,40})\b/i;

/**
 * @param {string} headSha full head sha of the PR
 * @param {{ body: string, created_at: string, updated_at?: string }[]} comments
 * @returns {{ state: "success" | "failure" | "pending", description: string }}
 */
export function decide(headSha, comments) {
  const head = headSha.toLowerCase();
  const verdicts = comments
    .filter((c) => !c.updated_at || c.updated_at === c.created_at)
    .map((c) => ({ m: c.body.match(VERDICT), at: c.created_at }))
    .filter((v) => v.m && head.startsWith(v.m[2].toLowerCase()))
    .sort((a, b) => a.at.localeCompare(b.at));

  const latest = verdicts.at(-1);
  if (!latest) {
    const stale = comments.some((c) => VERDICT.test(c.body));
    return {
      state: "pending",
      description: stale ? `Audit reviewed an older commit; ${head.slice(0, 7)} needs review` : "Waiting for Audit",
    };
  }
  return latest.m[1].toUpperCase() === "APPROVE"
    ? { state: "success", description: `Audit approved ${head.slice(0, 7)}` }
    : { state: "failure", description: `Audit requested changes on ${head.slice(0, 7)}` };
}

// CLI: node audit-gate.mjs <headSha> < comments.json   (prints the decision as JSON, exit 1 unless success)
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("audit-gate.mjs")) {
  const head = process.argv[2];
  if (head) {
    let raw = "";
    process.stdin.on("data", (d) => (raw += d));
    process.stdin.on("end", () => {
      const result = decide(head, JSON.parse(raw || "[]"));
      console.log(JSON.stringify(result));
      process.exit(result.state === "success" ? 0 : 1);
    });
  }
}
