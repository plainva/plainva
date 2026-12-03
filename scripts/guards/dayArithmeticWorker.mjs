/**
 * One worker of the day guard (`dayArithmetic.mjs`): it reads its share of the sources, every file parsed and its
 * syntax tree dropped before the next — first the exports (only files that can export a constant), then the counts.
 */
import { parentPort, workerData } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { dayConstants, readFile } from "./dayConstants.mjs";

const { parseSync } = await import(workerData.parserPath);
const EXPORTS = /export\s+(const|let|var|default)\b|export\s*\{/;
const called = (program) => {
  const names = new Set();
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "CallExpression" && node.callee?.type === "Identifier") names.add(node.callee.name);
    for (const key in node) {
      if (key === "start" || key === "end" || key === "type") continue;
      const v = node[key];
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === "object") visit(v);
    }
  };
  visit(program);
  return [...names];
};

parentPort.on("message", (msg) => {
  if (msg.phase === "exports") {
    const out = [];
    for (const { path, rel } of workerData.files) {
      const code = readFileSync(path, "utf8");
      if (!EXPORTS.test(code)) continue;
      const r = readFile(code, rel, parseSync);
      if (r.exported.size || r.reexports.length || r.defaultExport !== null) out.push({ file: rel, exported: [...r.exported], reexports: r.reexports, defaultExport: r.defaultExport });
    }
    parentPort.postMessage({ phase: "exports", out });
  } else if (msg.phase === "count") {
    const exports = { everywhere: new Map(msg.everywhere), defaults: new Map(msg.defaults) };
    const sites = new Set(msg.sites);
    const out = [];
    for (const { path, rel } of workerData.files) {
      const r = readFile(readFileSync(path, "utf8"), rel, parseSync);
      const { count, grid } = dayConstants(r, exports);
      out.push({ file: rel, count, grid, called: sites.has(rel) ? called(r.program) : null });
    }
    parentPort.postMessage({ phase: "count", out });
  }
});
parentPort.postMessage({ phase: "ready" });
