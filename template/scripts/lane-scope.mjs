#!/usr/bin/env node
/**
 * CI check for lane PRs: every changed file must be inside the lane's area (or shared).
 *
 * The PreToolUse hook guards the edit tools, but a shell command (`sed -i`, `cp`, a redirect, even
 * turning hooks off) can still write anywhere. This check catches that where it cannot be skipped:
 * on the PR. The lane is the branch prefix (`backend/<topic>` -> backend).
 *
 *   git diff --name-only origin/dev...HEAD | node scripts/lane-scope.mjs <branch>
 */
import { readFileSync } from "node:fs";
import { matchesAny } from "../.claude/hooks/lane-guard.mjs";

export function violations(branch, files, config) {
  const lane = branch.split("/")[0];
  if (!config.lanes[lane]) return { lane: null, bad: [] }; // not a lane branch (architect, integ/*)
  const bad = files.filter(
    (f) => f && !matchesAny(f, config.shared) && !matchesAny(f, config.lanes[lane].owns),
  );
  return { lane, bad };
}

if (process.argv[1]?.endsWith("lane-scope.mjs")) {
  const branch = process.argv[2] ?? "";
  const config = JSON.parse(readFileSync(new URL("../.claude/lanes.json", import.meta.url), "utf8"));
  const files = readFileSync(0, "utf8").split("\n").map((f) => f.trim());
  const { lane, bad } = violations(branch, files, config);
  if (!lane) {
    console.log(`${branch}: not a lane branch, nothing to check`);
  } else if (bad.length) {
    console.log(`Lane ${lane} changed files outside its area:\n${bad.map((f) => `  ${f}`).join("\n")}`);
    process.exit(1);
  } else {
    console.log(`Lane ${lane}: all changed files are inside its area.`);
  }
}
