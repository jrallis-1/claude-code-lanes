#!/usr/bin/env node
/**
 * CI check for lane PRs: every changed file must be inside the lane's area (or shared).
 *
 * The PreToolUse hook guards the edit tools, but a shell command (`sed -i`, `cp`, a redirect, even
 * turning hooks off) can still write anywhere. This check catches that where it cannot be skipped:
 * on the PR. The lane is the branch prefix (`backend/<topic>` -> backend). Runs from the base
 * branch via pull_request_target (see lane-scope.yml), so a PR cannot edit the check itself.
 *
 *   git diff --name-only <base>...<head> | node scripts/lane-scope.mjs <branch>
 */
import { readFileSync } from "node:fs";
import { matchesAny } from "../.claude/hooks/lane-guard.mjs";

/**
 * Branch scheme: `<lane>/<topic>` (e.g. backend/orders-retry). Prefixes listed in
 * `unscopedBranchPrefixes` (integ/, architect/ ...) are not lane work and are not checked.
 * Any other prefix fails: naming a branch `fix/sneaky` must not dodge the check.
 */
export function violations(branch, files, config) {
  const prefix = branch.split("/")[0];
  if ((config.unscopedBranchPrefixes ?? []).includes(prefix)) return { lane: null, bad: [], unscoped: true };
  if (!config.lanes[prefix]) return { lane: null, bad: [], unknown: prefix };
  const bad = files.filter((f) => f && !matchesAny(f, config.shared) && !matchesAny(f, config.lanes[prefix].owns));
  return { lane: prefix, bad };
}

if (process.argv[1]?.endsWith("lane-scope.mjs")) {
  const branch = process.argv[2] ?? "";
  const config = JSON.parse(readFileSync(new URL("../.claude/lanes.json", import.meta.url), "utf8"));
  const files = readFileSync(0, "utf8").split("\n").map((f) => f.trim());
  const { lane, bad, unscoped, unknown } = violations(branch, files, config);
  if (unscoped) {
    console.log(`${branch}: not lane work, nothing to check`);
  } else if (unknown) {
    console.log(`${branch}: "${unknown}" is not a lane. Name lane branches <lane>/<topic> (lanes: ${Object.keys(config.lanes).join(", ")}).`);
    process.exit(1);
  } else if (bad.length) {
    console.log(`Lane ${lane} changed files outside its area:\n${bad.map((f) => `  ${f}`).join("\n")}`);
    process.exit(1);
  } else {
    console.log(`Lane ${lane}: all changed files are inside its area.`);
  }
}
