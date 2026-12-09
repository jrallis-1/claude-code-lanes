#!/usr/bin/env node
/**
 * PreToolUse hook: enforce lane ownership on the edit tools, and guard dangerous git/gh commands.
 *
 *   - Edit/Write/NotebookEdit: a lane may edit only the paths it owns; architect-only paths are the
 *     Architect's; `shared` paths any lane may edit; nothing in another worktree of the repo
 *   - Bash/PowerShell: no force-pushes; pushes to protected branches and merges are the Architect's
 *
 * What this does NOT do: stop a determined shell (`sed -i`, `cp`, redirects) from writing a file.
 * Shell writes are caught after the fact by the lane-scope CI check (scripts/lane-scope.mjs), and
 * branch protection on the integration branch is the real backstop. The hook is the fast, friendly
 * layer: it explains the rule to the model at the moment it matters.
 *
 * Lane identity: `.claude/lane.json` ({"lane": "backend"}), written once per worktree by
 * scripts/new-lane.sh. Rules: the committed `.claude/lanes.json`.
 * Blocking = exit code 2 with the reason on stderr (shown to the model). Errors also block: a
 * guard that fails open is not a guard.
 */
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/** "src/api/**" -> RegExp. `**` any depth (incl. none), `*` one segment, `?` one character. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

const matchesAny = (path, globs = []) => globs.some((g) => globToRegExp(g).test(path));
const norm = (p) => p.replace(/\\/g, "/");
const isInside = (child, parent) => {
  const rel = norm(relative(parent, child));
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../"));
};

/** Minimal shell tokenizer: splits on whitespace and ; && || |, respecting quotes. */
export function segments(command) {
  const out = [[]];
  let cur = "";
  let quote = null;
  const push = () => {
    if (cur) out.at(-1).push(cur);
    cur = "";
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
    } else if (c === "'" || c === '"') quote = c;
    else if (/\s/.test(c)) push();
    else if (c === ";" || c === "|" || c === "&") {
      push();
      if (out.at(-1).length) out.push([]);
      if ((c === "&" || c === "|") && command[i + 1] === c) i++;
    } else cur += c;
  }
  push();
  return out.filter((s) => s.length);
}

/** Drops leading wrappers: VAR=value, env, sudo, command, nice, time, nohup, exec, eval, xargs. */
export function unwrap(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || ["env", "sudo", "command", "nice", "time", "nohup", "exec", "eval", "xargs"].includes(t)) i++;
    else if ((t === "-u" || t === "-E") && i > 0) i += t === "-u" ? 2 : 1; // sudo -u user / -E
    else break;
  }
  return tokens.slice(i);
}

/** All command segments, including those inside `bash -c '...'`, `pwsh -c '...'` and `eval '...'`. */
export function allSegments(command, depth = 0) {
  const out = [];
  for (const raw of segments(command)) {
    const seg = unwrap(raw);
    const shell = /^(?:(?:ba|z|da)?sh|pwsh|powershell)(?:\.exe)?$/i.test(seg[0] ?? "");
    const flag = /^-(?:c|command)$/i.test(seg[1] ?? "");
    if (depth < 3 && shell && flag && seg[2]) out.push(...allSegments(seg.slice(2).join(" "), depth + 1));
    else if (depth < 3 && raw[0] === "eval" && seg.length) out.push(...allSegments(seg.join(" "), depth + 1));
    else out.push(seg);
  }
  return out;
}

/** Branch names a `git checkout -b X` / `git switch -c|--create X` / `git branch X` / `git worktree add -b X` would create. */
export function createdBranches(tokens) {
  if (tokens[0] !== "git") return [];
  const sub = tokens.findIndex((t, i) => i > 0 && !t.startsWith("-"));
  const cmd = tokens[sub];
  const args = tokens.slice(sub + 1);
  if (cmd === "checkout" || cmd === "switch") {
    const i = args.findIndex((a) => /^(?:-[bBcC]|--create|--force-create)$/.test(a));
    return i >= 0 && args[i + 1] ? [args[i + 1]] : [];
  }
  if (cmd === "worktree" && args[0] === "add") {
    const i = args.findIndex((a) => /^-[bB]$/.test(a));
    return i >= 0 && args[i + 1] ? [args[i + 1]] : [];
  }
  if (cmd === "branch") {
    const names = args.filter((a) => !a.startsWith("-"));
    return args.some((a) => /^-(?:d|D|m|M|-delete|-move|-list)$/.test(a)) ? [] : names.slice(0, 1);
  }
  return [];
}

/** For a `git ... push ...` segment: { force, targets } (target branch names, after ":" if any). */
export function parsePush(tokens) {
  if (tokens[0] !== "git") return null;
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith("-")) i += tokens[i] === "-c" || tokens[i] === "-C" ? 2 : 1;
  if (tokens[i] !== "push") return null;
  const args = tokens.slice(i + 1);
  const force = args.some((a) => /^(--force(-with-lease)?(=.*)?|-[a-zA-Z]*f[a-zA-Z]*|--mirror|--delete|-d)$/.test(a) || a.startsWith("+"));
  const positional = args.filter((a) => !a.startsWith("-"));
  const refspecs = positional.slice(1); // first positional is the remote
  const targets = refspecs.map((r) => r.replace(/^\+/, "").split(":").pop().replace(/^refs\/heads\//, ""));
  return { force, targets };
}

/**
 * @returns {string | null} a reason to block, or null to allow
 */
export function check(event, config, lane, root) {
  const isArchitect = lane === "architect";
  const { tool_name: tool, tool_input: input = {} } = event;

  if (tool === "Bash" || tool === "PowerShell") {
    for (const seg of allSegments(String(input.command ?? ""))) {
      const push = parsePush(seg);
      if (push?.force) return "Blocked: force-pushes, deletes and mirror pushes are not allowed in any lane.";
      if (!isArchitect) {
        const hit = push?.targets.find((t) => (config.protectedBranches ?? []).includes(t));
        if (hit) return `Blocked: only the Architect pushes to ${hit}. Open a PR from your lane branch.`;
        // branches outside the <lane>/<topic> scheme skip the lane-scope check, so lanes may not create them
        const names = [...(push?.targets ?? []), ...createdBranches(seg)];
        const own = config.lanes[lane] ? `${lane}/` : null;
        const odd = names.find((n) => n !== "HEAD" && !(own && n.startsWith(own)));
        if (odd) return `Blocked: lane branches are named ${own ?? "<lane>/"}<topic>; "${odd}" is not.`;
      }
      if (seg[0] === "git" && seg.includes("--no-verify")) return "Blocked: --no-verify skips the checks every lane relies on.";
      if (!isArchitect) {
        const line = seg.join(" ");
        const only = (config.architectCommands ?? []).find((c) => line === c || line.startsWith(`${c} `));
        if (only) return `Blocked: "${only}" is the Architect's job. Report to the Architect instead.`;
      }
    }
    return null;
  }

  const file = input.file_path ?? input.notebook_path;
  if (!file || !["Edit", "Write", "NotebookEdit"].includes(tool)) return null;
  const abs = resolve(event.cwd ?? root, file);

  if (!isInside(abs, root)) {
    // outside this worktree: fine for scratch space, never for another checkout of the same repo
    const lanesDir = dirname(root);
    if (basename(lanesDir).endsWith("-lanes") && isInside(abs, lanesDir)) {
      return `Blocked: ${norm(abs)} is in another lane's worktree. Each lane edits only its own.`;
    }
    const scratch = [tmpdir(), ...(config.scratchDirs ?? [])];
    if (scratch.some((d) => isInside(abs, resolve(root, d)))) return null;
    return `Blocked: ${norm(abs)} is outside this lane's worktree. Edit only inside ${norm(root)} (or a temp dir).`;
  }

  const rel = norm(relative(root, abs));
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

export { matchesAny };

if (process.argv[1]?.endsWith("lane-guard.mjs")) {
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    try {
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
    } catch (err) {
      process.stderr.write(`lane-guard could not evaluate this call (${err.message}); blocking to be safe.\n`);
      process.exit(2);
    }
  });
}
