#!/usr/bin/env node
/**
 * PreToolUse hook: enforce lane ownership mechanically, instead of hoping every session remembers.
 *
 *   - a lane may edit only the paths it owns (two writers never touch the same files)
 *   - paths marked architectOnly (e.g. CLAUDE.md) only the Architect may change; `shared` paths any lane may
 *   - some commands are never run by any lane (force-push), or only by the Architect (merging)
 *
 * Which lane this session is comes from `.claude/lane.json` ({"lane": "backend"}), a gitignored file
 * written once per worktree by scripts/new-lane.sh. Ownership lives in the committed `.claude/lanes.json`.
 * Blocking = exit code 2 with the reason on stderr, which Claude Code shows to the model.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** "src/api/**" -> RegExp. Supports ** (any depth), * (one segment) and exact paths. */
export function globToRegExp(glob) {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/?/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${re}$`);
}

const matchesAny = (path, globs = []) => globs.some((g) => globToRegExp(g).test(path));

/**
 * @param {{ tool_name: string, tool_input: Record<string, any>, cwd?: string }} event
 * @param {{ lanes: Record<string, { owns?: string[] }>, shared?: string[], architectOnly?: string[], forbiddenCommands?: string[], architectCommands?: string[] }} config
 * @param {string} lane
 * @param {string} root project root
 * @returns {string | null} a reason to block, or null to allow
 */
export function check(event, config, lane, root) {
  const isArchitect = lane === "architect";
  const { tool_name: tool, tool_input: input = {} } = event;

  if (tool === "Bash" || tool === "PowerShell") {
    const cmd = String(input.command ?? "");
    for (const bad of config.forbiddenCommands ?? []) {
      if (cmd.includes(bad)) return `Blocked: "${bad}" is not allowed in any lane.`;
    }
    if (!isArchitect) {
      for (const only of config.architectCommands ?? []) {
        if (cmd.includes(only)) return `Blocked: "${only}" is the Architect's job. Report to the Architect instead.`;
      }
    }
    return null;
  }

  const file = input.file_path ?? input.notebook_path;
  if (!file || !["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) return null;
  const rel = relative(root, resolve(event.cwd ?? root, file)).replace(/\\/g, "/");
  if (rel.startsWith("..")) return null; // outside the repo (scratch files etc.)

  if (matchesAny(rel, config.architectOnly)) {
    return isArchitect ? null : `Blocked: only the Architect edits ${rel}. Send the change to the Architect.`;
  }
  if (isArchitect) return null;
  // files every lane touches in its own PR: the test-count BASELINE, its AS-BUILT stamp in the brief
  if (matchesAny(rel, config.shared)) return null;
  const owns = config.lanes[lane]?.owns;
  if (!owns) return `Blocked: lane "${lane}" is not defined in .claude/lanes.json.`;
  if (!matchesAny(rel, owns)) {
    const owner = Object.entries(config.lanes).find(([, l]) => matchesAny(rel, l.owns))?.[0];
    return `Blocked: ${rel} is outside the ${lane} lane${owner ? ` (owned by ${owner})` : ""}. Ask the Architect to route it.`;
  }
  return null;
}

if (process.argv[1]?.endsWith("lane-guard.mjs")) {
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    const laneFile = join(root, ".claude", "lane.json");
    if (!existsSync(laneFile)) process.exit(0); // not a lane worktree: no rules
    const { lane } = JSON.parse(readFileSync(laneFile, "utf8"));
    const config = JSON.parse(readFileSync(join(root, ".claude", "lanes.json"), "utf8"));
    const reason = check(JSON.parse(raw), config, lane, root);
    if (reason) {
      process.stderr.write(`${reason}\n`);
      process.exit(2);
    }
    process.exit(0);
  });
}
