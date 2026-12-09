// End-to-end: run the hooks the way Claude Code does (JSON on stdin, exit code / stdout).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const template = new URL("../template/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function project(lane) {
  const dir = mkdtempSync(join(tmpdir(), "lanes-"));
  cpSync(join(template, ".claude"), join(dir, ".claude"), { recursive: true });
  if (lane) writeFileSync(join(dir, ".claude", "lane.json"), JSON.stringify({ lane }));
  return dir;
}

const run = (dir, script, event) =>
  spawnSync(process.execPath, [join(dir, ".claude", "hooks", script)], {
    input: JSON.stringify(event),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: "utf8",
  });

describe("hooks as Claude Code runs them", () => {
  it("lane-guard exits 2 with a reason on stderr when a lane edits outside its area", () => {
    const dir = project("frontend");
    const r = run(dir, "lane-guard.mjs", { tool_name: "Write", tool_input: { file_path: join(dir, "src/api/x.ts") }, cwd: dir });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /owned by backend/);
  });

  it("lane-guard allows the edit (exit 0) inside the lane's area", () => {
    const dir = project("frontend");
    const r = run(dir, "lane-guard.mjs", { tool_name: "Edit", tool_input: { file_path: join(dir, "src/web/x.tsx") }, cwd: dir });
    assert.equal(r.status, 0);
  });

  it("lane-guard does nothing in a checkout that is not a lane", () => {
    const dir = project(null);
    const r = run(dir, "lane-guard.mjs", { tool_name: "Write", tool_input: { file_path: join(dir, "CLAUDE.md") }, cwd: dir });
    assert.equal(r.status, 0);
  });

  it("lane-guard fails closed (exit 2) when it cannot read its input", () => {
    const dir = project("backend");
    const r = spawnSync(process.execPath, [join(dir, ".claude", "hooks", "lane-guard.mjs")], {
      input: "not json",
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /blocking to be safe/);
  });
});
