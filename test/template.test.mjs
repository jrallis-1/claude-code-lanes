import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { decide as handoff } from "../template/.claude/hooks/handoff-check.mjs";
import { check as guard, globToRegExp, parsePush, segments } from "../template/.claude/hooks/lane-guard.mjs";
import { decide as auditGate } from "../template/.github/scripts/audit-gate.mjs";
import { check as countGate, executedCount } from "../template/scripts/count-gate.mjs";
import { violations } from "../template/scripts/lane-scope.mjs";

const config = JSON.parse(readFileSync(new URL("../template/.claude/lanes.json", import.meta.url), "utf8"));
const ROOT = join(tmpdir(), "repo-lanes", "backend");
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path }, cwd: ROOT });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: ROOT });
const at = (p) => join(ROOT, p);

describe("lane-guard: edit tools", () => {
  it("lets a lane edit what it owns, and resolves relative paths against cwd", () => {
    assert.equal(guard(edit(at("src/api/orders.ts")), config, "backend", ROOT), null);
    assert.equal(guard(edit("src/web/app.tsx"), config, "frontend", ROOT), null);
  });

  it("blocks edits in another lane's area and names the owner", () => {
    assert.match(guard(edit(at("src/web/app.tsx")), config, "backend", ROOT), /outside the backend lane \(owned by frontend\)/);
  });

  it("keeps CLAUDE.md, .claude/, .github/ and scripts/ for the Architect", () => {
    for (const p of ["CLAUDE.md", ".claude/lanes.json", ".github/scripts/audit-gate.mjs", "scripts/integ.sh"]) {
      assert.match(guard(edit(at(p)), config, "backend", ROOT), /only the Architect/, p);
      assert.equal(guard(edit(at(p)), config, "architect", ROOT), null, p);
    }
  });

  it("lets every lane update shared files (test BASELINE, its AS-BUILT stamp)", () => {
    assert.equal(guard(edit(at("tests/BASELINE")), config, "frontend", ROOT), null);
    assert.equal(guard(edit(at("docs/briefs/0412-orders.md")), config, "backend", ROOT), null);
  });

  it("allows the temp dir, but not the main checkout or a sibling lane's worktree", () => {
    assert.equal(guard(edit(join(tmpdir(), "notes.md")), config, "audit", ROOT), null);
    assert.match(guard(edit(join(ROOT, "..", "frontend", "src", "web", "x.ts")), config, "backend", ROOT), /another lane's worktree/);
    assert.match(guard(edit("/home/me/repo/src/web/x.ts"), config, "backend", ROOT), /outside this lane's worktree/);
  });

  it("treats an in-repo folder named '..foo' as inside the repo", () => {
    assert.match(guard(edit(at("..foo/x.ts")), config, "backend", ROOT), /outside the backend lane/);
  });

  it("rejects an unknown lane instead of allowing everything", () => {
    assert.match(guard(edit(at("src/api/x.ts")), config, "mystery", ROOT), /not defined/);
  });

  it("matches globs the usual way", () => {
    assert.ok(globToRegExp("src/api/**").test("src/api/a/b/c.ts"));
    assert.ok(globToRegExp("docs/**/x.md").test("docs/x.md"));
    assert.ok(globToRegExp("docs/**/x.md").test("docs/a/b/x.md"));
    assert.ok(!globToRegExp("docs/**/x.md").test("docs/ax.md"));
    assert.ok(globToRegExp("docs/*.md").test("docs/a.md"));
    assert.ok(!globToRegExp("docs/*.md").test("docs/x/a.md"));
    assert.ok(globToRegExp("v?.md").test("v1.md"));
    assert.ok(!globToRegExp("CLAUDE.md").test("CLAUDExmd"));
  });
});

describe("lane-guard: git and gh commands", () => {
  const blockedForAll = [
    "git push --force origin lane/x",
    "git push origin --force x",
    "git push -f origin x",
    "git push origin +backend/x",
    "git -c core.askPass=x push --force origin x",
    "git  push   --force-with-lease origin x",
    "git push origin --delete backend/x",
    "npm test && git push --force",
    "GIT_TRACE=1 git push -f origin x",
    "env git push -f origin x",
    "sudo git push --force origin x",
    "bash -c 'git push --force origin x'",
    "sh -c \"npm test; git push -f\"",
    "eval 'git push -f'",
    "echo origin | xargs git push -f",
    "pwsh -c 'git push -f'",
  ];
  for (const cmd of blockedForAll) {
    it(`blocks for everyone: ${cmd}`, () => {
      assert.match(guard(bash(cmd), config, "architect", ROOT), /not allowed in any lane/);
    });
  }

  const architectOnly = ["git push origin HEAD:dev", "git push upstream main", "git push origin backend/x:main", "gh pr merge 412 --rebase"];
  for (const cmd of architectOnly) {
    it(`blocks lanes, allows the Architect: ${cmd}`, () => {
      assert.ok(guard(bash(cmd), config, "backend", ROOT));
      assert.equal(guard(bash(cmd), config, "architect", ROOT), null);
    });
  }

  it("allows ordinary lane pushes and commands that merely mention dangerous words", () => {
    assert.equal(guard(bash("git push -u origin backend/orders"), config, "backend", ROOT), null);
    assert.equal(guard(bash("git push origin backend/dev-feature"), config, "backend", ROOT), null);
    assert.equal(guard(bash('git commit -m "never git push --force here"'), config, "backend", ROOT), null);
    assert.equal(guard(bash("npm test"), config, "backend", ROOT), null);
  });

  it("keeps lanes on <lane>/<topic> branches (unscoped prefixes would skip lane-scope)", () => {
    assert.match(guard(bash("git checkout -b architect/sneaky"), config, "backend", ROOT), /lane branches are named backend\//);
    assert.match(guard(bash("git push origin HEAD:architect/x"), config, "backend", ROOT), /is not/);
    assert.match(guard(bash("git switch -c fix/thing"), config, "backend", ROOT), /is not/);
    assert.match(guard(bash("git switch --create fix/y"), config, "backend", ROOT), /is not/);
    assert.match(guard(bash("git worktree add -b fix/w ../w"), config, "backend", ROOT), /is not/);
    assert.equal(guard(bash("git checkout -b backend/orders"), config, "backend", ROOT), null);
    assert.equal(guard(bash("git push -u origin HEAD"), config, "backend", ROOT), null);
    assert.equal(guard(bash("git checkout -b architect/decision"), config, "architect", ROOT), null);
    assert.equal(guard(bash("git branch -D backend/old"), config, "backend", ROOT), null);
  });

  it("blocks --no-verify", () => {
    assert.match(guard(bash("git commit --no-verify -m x"), config, "backend", ROOT), /--no-verify/);
  });

  it("tokenizes like a shell (quotes, operators)", () => {
    assert.deepEqual(segments(`git commit -m "a; b" && git push origin x`), [
      ["git", "commit", "-m", "a; b"],
      ["git", "push", "origin", "x"],
    ]);
    assert.deepEqual(parsePush(["git", "push", "origin", "+a:b"]), { force: true, targets: ["b"] });
  });
});

describe("handoff-check (Stop hook)", () => {
  it("sends the lane back once when work is uncommitted (porcelain -z)", () => {
    assert.match(handoff({}, " M src/api/a.ts\0?? docs/briefs/b.md\0"), /2 uncommitted file\(s\)/);
  });
  it("does not loop and ignores the lane marker file", () => {
    assert.equal(handoff({ stop_hook_active: true }, " M src/api/a.ts\0"), null);
    assert.equal(handoff({}, "?? .claude/lane.json\0"), null);
    assert.equal(handoff({}, ""), null);
  });
});

describe("audit-gate", () => {
  const head = "4c41dd38fe2a9b1c0d7e6f5a4b3c2d1e0f9a8b7c";
  const c = (body, created_at, updated_at = created_at) => ({ body, created_at, updated_at });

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

  it("ignores an old verdict edited to name the new head", () => {
    const edited = c("AUDIT: APPROVE 4c41dd38", "2026-12-01T10:00:00Z", "2026-12-02T09:00:00Z");
    assert.equal(auditGate(head, [edited]).state, "pending");
  });

  it("ignores verdict-like text that is not on the first line", () => {
    assert.equal(auditGate(head, [c("I think AUDIT: APPROVE 4c41dd3 later", "2026-12-01T10:00:00Z")]).state, "pending");
  });
});

describe("count-gate", () => {
  it("reads the common runners' summaries and sums shards", () => {
    assert.equal(executedCount("Passed!  - Failed: 0, Passed: 810, Skipped: 2, Total: 812, Duration: 3 s"), 812);
    assert.equal(executedCount("Coverage Total: 85%\nPassed!  - Failed: 0, Passed: 10, Skipped: 0, Total: 10"), 10);
    assert.equal(executedCount("Failed!  - Failed: 1, Passed: 499, Skipped: 0, Total: 500\nPassed!  - Failed: 0, Passed: 312, Skipped: 0, Total: 312"), 812);
    const vitestShards = [101, 102, 103, 104].map((n) => `      Tests  ${n} passed (${n})`).join("\n");
    assert.equal(executedCount(vitestShards), 410);
    assert.equal(executedCount("Tests:       5 passed, 5 total\nTests:       5 passed, 5 total"), 10);
    assert.equal(executedCount("===== 28 passed, 1 skipped, 2 failed in 0.87s =====\n===== 3 passed in 0.1s ====="), 34);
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

describe("lane-scope (CI check for lane PRs)", () => {
  it("flags files outside the lane, including shell-written ones the hook could not see", () => {
    const r = violations("backend/orders", ["src/api/o.ts", "tests/BASELINE", "src/web/app.tsx", "CLAUDE.md"], config);
    assert.equal(r.lane, "backend");
    assert.deepEqual(r.bad, ["src/web/app.tsx", "CLAUDE.md"]);
  });
  it("skips declared non-lane prefixes (integ/, architect/)", () => {
    assert.equal(violations("integ/dev1209", ["CLAUDE.md"], config).unscoped, true);
    assert.equal(violations("architect/decision-0412", ["CLAUDE.md"], config).unscoped, true);
  });
  it("fails closed for any other prefix, so renaming a branch does not dodge the check", () => {
    assert.equal(violations("fix/sneaky", ["src/web/x.ts"], config).unknown, "fix");
    assert.equal(violations("lane/backend", ["src/web/x.ts"], config).unknown, "lane");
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
  it("keeps the first data row as data when the header row is empty", () => {
    const html = render("| | |\n|---|---|\n| Age | 8 months |");
    assert.doesNotMatch(html, /<thead>/);
    assert.match(html, /<td>Age<\/td><td>8 months<\/td>/);
  });
});
