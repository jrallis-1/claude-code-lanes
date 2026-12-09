#!/usr/bin/env node
/**
 * Test-count gate: fail the build when the number of EXECUTED tests differs from the committed BASELINE.
 *
 * Why: with several agents changing code in parallel, tests can disappear without failing anything:
 * a filter that matches nothing, a class that stops compiling into the test assembly, a shard that
 * silently runs zero tests. "All green" then means less than it did yesterday. Pinning the executed
 * count makes a missing test as loud as a failing one. A lane that adds tests updates BASELINE in
 * the same PR, so the change is visible in review.
 *
 * Usage:  <your test command> | tee test.log ; node scripts/count-gate.mjs test.log [tests/BASELINE]
 * Understands the summary lines of dotnet test, vitest/jest, pytest, go test -v and node --test.
 */
import { readFileSync } from "node:fs";

const PATTERNS = [
  // dotnet: "Passed!  - Failed: 0, Passed: 812, Skipped: 0, Total: 812"
  { name: "dotnet", re: /Total:\s*(\d+)/g, sum: true },
  // vitest: "Tests  46 passed | 1 skipped (47)"   jest: "Tests:       1 skipped, 46 passed, 47 total"
  { name: "vitest", re: /^\s*Tests\s+.*?\((\d+)\)\s*$/gm },
  { name: "jest", re: /^Tests:.*?(\d+) total/gm },
  // pytest: "== 28 passed, 1 skipped in 0.87s =="
  { name: "pytest", re: /=+ (?:(\d+) passed)?.*? in [\d.]+s =+/gm, pytest: true },
  // node --test: "# tests 12"
  { name: "node", re: /^# tests (\d+)$/gm },
  // go test -v: one "=== RUN" per test
  { name: "go", re: /^=== RUN\s+\S+$/gm, countMatches: true },
];

/** Returns the number of executed tests found in a runner's output, or null if none recognised. */
export function executedCount(output) {
  for (const p of PATTERNS) {
    const matches = [...output.matchAll(p.re)];
    if (!matches.length) continue;
    if (p.countMatches) return matches.length;
    if (p.pytest) {
      // count every outcome on the summary line: passed, failed, skipped, errors, xfailed, xpassed
      const line = matches.at(-1)[0];
      return [...line.matchAll(/(\d+) (?:passed|failed|skipped|errors?|xfailed|xpassed)/g)].reduce((s, m) => s + Number(m[1]), 0);
    }
    // sharded runners print one summary per shard: add them up
    return p.sum ? matches.reduce((s, m) => s + Number(m[1]), 0) : Number(matches.at(-1)[1]);
  }
  return null;
}

export function check(output, baseline) {
  const n = executedCount(output);
  if (n === null) return { ok: false, message: "No test summary found in the output; is the runner supported?" };
  if (n === baseline) return { ok: true, message: `Executed ${n} tests = BASELINE.` };
  const what = n < baseline ? `${baseline - n} test(s) went missing` : `${n - baseline} new test(s) not in BASELINE`;
  return { ok: false, message: `Executed ${n} tests, BASELINE is ${baseline}: ${what}. Update BASELINE in the PR if intended.` };
}

if (process.argv[1]?.endsWith("count-gate.mjs") && process.argv[2]) {
  const output = readFileSync(process.argv[2], "utf8");
  const baseline = Number(readFileSync(process.argv[3] ?? "tests/BASELINE", "utf8").trim());
  const result = check(output, baseline);
  console.log(result.message);
  process.exit(result.ok ? 0 : 1);
}
