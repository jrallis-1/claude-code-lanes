#!/usr/bin/env node
/**
 * Builds site/index.html from docs/write-up.md. Zero dependencies: a deliberately small Markdown
 * subset (headings, paragraphs, lists, tables, code blocks, quotes, bold, italics, code, links)
 * is all the write-up uses. Input is escaped first, so the page can never inject markup.
 *
 *   node site/build.mjs        # -> site/index.html
 */
import { readFileSync, writeFileSync } from "node:fs";

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

export function render(md) {
  const lines = md.replace(/\r/g, "").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith("```")) {
      const body = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) body.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(body.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)/);
    if (h) {
      const level = h[1].length;
      const id = h[2].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      out.push(`<h${level}${level > 1 ? ` id="${id}"` : ""}>${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) {
        // a separator row has dashes ("|---|---|"); an empty header row ("| | |") does not
        if (/^\|[\s:|-]+\|$/.test(lines[i].trim()) && lines[i].includes("-")) continue;
        rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => inline(c.trim())));
      }
      const [head, ...body] = rows;
      const hasHead = head.some((c) => c);
      out.push(
        `<table>${hasHead ? `<thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead>` : ""}<tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }
    if (/^\s*(?:[-*]|\d+\.)\s/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      for (; i < lines.length && /^\s*(?:[-*]|\d+\.)\s/.test(lines[i]); i++) items.push(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ""));
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (line.startsWith("> ")) {
      out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
      i++;
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !/^(#|\||```|\s*(?:[-*]|\d+\.)\s|> )/.test(lines[i]); i++) para.push(lines[i]);
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

const PAGE = (body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Running Claude Code in lanes on a production AI product</title>
<meta name="description" content="How a very small team ships a production AI SaaS with several Claude Code sessions in parallel: ownership, an independent audit lane, integration batches and a test-count gate.">
<meta property="og:title" content="Running Claude Code in lanes on a production AI product">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 rx=%223%22 fill=%22%230f766e%22/%3E%3Cpath d=%22M3 4h10v2H3zm0 3h10v2H3zm0 3h10v2H3z%22 fill=%22white%22/%3E%3C/svg%3E">
<style>
  :root { --bg: #f6f8f8; --panel: #fff; --ink: #14212b; --muted: #5b6b76; --line: #dde5e8; --accent: #0f766e; --code: #0f1b22; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.65 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { background: var(--panel); border-bottom: 1px solid var(--line); }
  .bar { max-width: 760px; margin: 0 auto; padding: 14px 22px; display: flex; justify-content: space-between; font-size: 14px; }
  .bar a { color: var(--accent); text-decoration: none; margin-left: 16px; }
  article { max-width: 760px; margin: 0 auto; padding: 28px 22px 80px; }
  h1 { font-size: 34px; line-height: 1.2; letter-spacing: -0.02em; margin: 10px 0 6px; }
  h2 { font-size: 23px; margin: 44px 0 8px; letter-spacing: -0.01em; }
  h1 + p em { color: var(--muted); font-style: normal; font-size: 19px; }
  a { color: var(--accent); }
  code { font: 0.86em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #eaf0f1; padding: 1px 5px; border-radius: 4px; }
  pre { background: var(--code); color: #d7e3e8; padding: 16px; border-radius: 8px; overflow-x: auto; font-size: 13.5px; line-height: 1.5; }
  pre code { background: none; padding: 0; color: inherit; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 15px; display: block; overflow-x: auto; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid var(--line); }
  th { color: var(--muted); font-weight: 600; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; }
  td:first-child { white-space: nowrap; }
  li { margin: 6px 0; }
  footer { max-width: 760px; margin: 0 auto; padding: 0 22px 60px; color: var(--muted); font-size: 14px; }
  @media (max-width: 600px) { body { font-size: 16px; } h1 { font-size: 27px; } td:first-child { white-space: normal; } }
</style>
</head>
<body>
<header><div class="bar"><span>claude-code-lanes</span><span><a href="https://github.com/jrallis-1/claude-code-lanes">Template on GitHub</a><a href="https://cortex9.ai">Cortex9</a></span></div></header>
<article>
${body}
</article>
<footer>Written from the working notes of the Cortex9 lanes. Numbers are approximate, as of December 2026. Companion projects: <a href="https://trials.pandorapc.gr">clinical-trials-mcp</a> · <a href="https://rag.pandorapc.gr">hybrid-rag-evals</a> · <a href="https://medinfo.pandorapc.gr">medinfo-agent</a>.</footer>
</body>
</html>
`;

if (process.argv[1]?.endsWith("build.mjs")) {
  const md = readFileSync(new URL("../docs/write-up.md", import.meta.url), "utf8");
  writeFileSync(new URL("./index.html", import.meta.url), PAGE(render(md)));
  console.log("site/index.html written");
}
