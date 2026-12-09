import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { decide as auditGate } from "../template/.github/scripts/audit-gate.mjs";
import { decide as handoff } from "../template/.claude/hooks/handoff-check.mjs";
import { check as guard, globToRegExp } from "../template/.claude/hooks/lane-guard.mjs";
import { check as countGate, executedCount } from "../template/scripts/count-gate.mjs";

const config = JSON.parse(readFileSync(new URL("../template/.claude/lanes.json", import.meta.url), "utf8"));
const ROOT = "/repo";
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path }, cwd: ROOT });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: ROOT });

describe("lane-guard (PreToolUse hook)", () => {
  it("lets a lane edit what it owns", () => {
    assert.equal(guard(edit("/repo/src/api/orders.ts"), config, "backend", ROOT), null);
    assert.equal(guard(edit("src/web/app.tsx"), config, "frontend", ROOT), null); // relative paths resolve against cwd
  });

  it("blocks edits in another lane's area and names the owner", () => {
    const reason = guard(edit("/repo/src/web/app.tsx"), config, "backend", ROOT);
    assert.match(reason, /outside the backend lane \(owned by frontend\)/);
  });

  it("keeps CLAUDE.md and the lane map for the Architect", () => {
    assert.match(guard(edit("/repo/CLAUDE.md"), config, "backend", ROOT), /only the Architect/);
    assert.equal(guard(edit("/repo/CLAUDE.md"), config, "architect", ROOT), null);
  });

  it("lets every lane update shared files (test BASELINE, its AS-BUILT stamp)", () => {
    assert.equal(guard(edit("/repo/tests/BASELINE"), config, "frontend", ROOT), null);
    assert.equal(guard(edit("/repo/docs/briefs/0412-orders.md"), config, "backend", ROOT), null);
  });

  it("allows files outside the repository (scratch work)", () => {
    assert.equal(guard(edit("/tmp/notes.md"), config, "audit", ROOT), null);
  });

  it("blocks force-pushes for everyone and merges for lanes", () => {
    assert.match(guard(bash("git push --force origin lane/x"), config, "architect", ROOT), /not allowed in any lane/);
    assert.match(guard(bash("gh pr merge 412 --rebase"), config, "backend", ROOT), /Architect's job/);
    assert.equal(guard(bash("gh pr merge 412 --rebase"), config, "architect", ROOT), null);
    assert.equal(guard(bash("npm test"), config, "backend", ROOT), null);
  });

  it("rejects an unknown lane instead of allowing everything", () => {
    assert.match(guard(edit("/repo/src/api/x.ts"), config, "mystery", ROOT), /not defined/);
  });

  it("matches globs the usual way", () => {
    assert.ok(globToRegExp("src/api/**").test("src/api/a/b/c.ts"));
    assert.ok(globToRegExp("docs/*.md").test("docs/a.md"));
    assert.ok(!globToRegExp("docs/*.md").test("docs/x/a.md"));
    assert.ok(globToRegExp("CLAUDE.md").test("CLAUDE.md"));
    assert.ok(!globToRegExp("CLAUDE.md").test("CLAUDExmd"));
  });
});

describe("handoff-check (Stop hook)", () => {
  it("sends the lane back once when work is uncommitted", () => {
    assert.match(handoff({}, " M src/api/a.ts\n?? docs/briefs/b.md\n"), /2 uncommitted file\(s\)/);
  });
  it("does not loop and ignores the lane marker file", () => {
    assert.equal(handoff({ stop_hook_active: true }, " M src/api/a.ts\n"), null);
    assert.equal(handoff({}, "?? .claude/lane.json\n"), null);
    assert.equal(handoff({}, ""), null);
  });
});

describe("audit-gate", () => {
  const head = "4c41dd38fe2a9b1c0d7e6f5a4b3c2d1e0f9a8b7c";
  const c = (body, at) => ({ body, created_at: at });

  it("is pending until Audit reviews the current head", () => {
    assert.equal(auditGate(head, []).state, "pending");
    const r = auditGate(head, [c("AUDIT: APPROVE 1111111", "2026-12-01T10:00:00Z")]);
    assert.equal(r.state, "pending");
    assert.match(r.description, /older commit/);
  });

  it("passes on an approval of the head (short sha is enough)", () => {
    assert.equal(auditGate(head, [c("AUDIT: APPROVE 4c41dd3\n\nM1 none", "2026-12-01T10:00:00Z")]).state, "success");
  });

  it("the latest verdict for the head wins", () => {
    const comments = [
      c("AUDIT: APPROVE 4c41dd38", "2026-12-01T10:00:00Z"),
      c("AUDIT: CHANGES 4c41dd38\nM1 pin passes without the fix", "2026-12-01T11:00:00Z"),
    ];
    assert.equal(auditGate(head, comments).state, "failure");
    assert.equal(auditGate(head, [...comments, c("AUDIT: APPROVE 4c41dd38", "2026-12-01T12:00:00Z")]).state, "success");
  });

  it("ignores verdict-like text that is not on the first line", () => {
    assert.equal(auditGate(head, [c("I think AUDIT: APPROVE 4c41dd3 later", "2026-12-01T10:00:00Z")]).state, "pending");
  });
});

describe("count-gate", () => {
  it("reads the common runners' summaries", () => {
    assert.equal(executedCount("Passed!  - Failed: 0, Passed: 810, Skipped: 2, Total: 812, Duration: 3 s"), 812);
    assert.equal(executedCount("Total: 500\n...\nTotal: 312"), 812); // sharded dotnet output
    assert.equal(executedCount(" Test Files  4 passed | 1 skipped (5)\n      Tests  46 passed | 1 skipped (47)\n"), 47);
    assert.equal(executedCount("Tests:       1 skipped, 46 passed, 47 total"), 47);
    assert.equal(executedCount("===== 28 passed, 1 skipped, 2 failed in 0.87s ====="), 31);
    assert.equal(executedCount("# tests 12\n# pass 12"), 12);
    assert.equal(executedCount("=== RUN   TestA\n=== RUN   TestB\n--- PASS"), 2);
    assert.equal(executedCount("nothing here"), null);
  });

  it("fails when tests go missing or appear without a BASELINE update", () => {
    assert.equal(countGate("# tests 100", 100).ok, true);
    assert.match(countGate("# tests 97", 100).message, /3 test\(s\) went missing/);
    assert.match(countGate("# tests 104", 100).message, /4 new test\(s\) not in BASELINE/);
    assert.equal(countGate("no summary", 100).ok, false);
  });
});

describe("site build", async () => {
  const { inline, render } = await import("../site/build.mjs");
  it("escapes markup before formatting", () => {
    assert.equal(inline("<script>x</script> **b**"), "&lt;script&gt;x&lt;/script&gt; <strong>b</strong>");
    assert.equal(inline("[ok](https://x.y) [bad](javascript:alert(1))"), '<a href="https://x.y">ok</a> [bad](javascript:alert(1))');
  });
  it("renders tables, lists and code blocks", () => {
    const html = render("| a | b |\n|---|---|\n| 1 | 2 |\n\n- x\n- y\n\n```\n<raw>\n```");
    assert.match(html, /<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
    assert.match(html, /<ul><li>x<\/li><li>y<\/li><\/ul>/);
    assert.match(html, /<pre><code>&lt;raw&gt;<\/code><\/pre>/);
  });
});

describe("site build: tables without a header", async () => {
  const { render } = await import("../site/build.mjs");
  it("keeps the first data row as data when the header row is empty", () => {
    const html = render("| | |\n|---|---|\n| Age | 8 months |");
    assert.doesNotMatch(html, /<thead>/);
    assert.match(html, /<td>Age<\/td><td>8 months<\/td>/);
  });
});
