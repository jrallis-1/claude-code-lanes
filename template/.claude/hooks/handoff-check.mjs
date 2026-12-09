#!/usr/bin/env node
/**
 * Stop hook: a lane does not end its turn with work only it can see.
 *
 * If the worktree has uncommitted changes, Claude is sent back once with a reminder: commit,
 * stamp the AS-BUILT section of the brief, and report to the Architect. The rule was "every lane
 * commits its docs and AS-BUILT stamp at the end of every session"; this hook makes it automatic.
 * stop_hook_active prevents a loop: the hook asks once per turn, then lets the session stop.
 */
import { execFileSync } from "node:child_process";

/** `porcelain` is `git status --porcelain -z` output: NUL-separated "XY path" entries. */
export function decide(event, porcelain) {
  if (event.stop_hook_active) return null;
  const changed = porcelain
    .split(/\0|\n/)
    .map((l) => l.slice(3).trim())
    .filter(Boolean)
    .filter((p) => !p.startsWith(".claude/lane.json"));
  if (!changed.length) return null;
  return (
    `${changed.length} uncommitted file(s) (${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ", …" : ""}). ` +
    "Before stopping: commit, update your AS-BUILT stamp in the brief, and send the Architect a one-paragraph report."
  );
}

if (process.argv[1]?.endsWith("handoff-check.mjs")) {
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    let porcelain = "";
    try {
      // the hook's cwd follows the session's `cd`; always look at the project itself
      const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
      porcelain = execFileSync("git", ["-C", root, "status", "--porcelain", "-z"], { encoding: "utf8" });
    } catch {
      process.exit(0); // not a git repo: nothing to check
    }
    const reason = decide(JSON.parse(raw || "{}"), porcelain);
    if (reason) {
      process.stdout.write(JSON.stringify({ decision: "block", reason }));
    }
    process.exit(0);
  });
}
