#!/usr/bin/env node
// =============================================================================
// w4-breakpoint-summary.js — GỘP NHIỀU LẦN LẶP ĐIỂM GÃY CO GIÃN (Bảng VII)
//
// Đọc mọi `logs/w4-breakpoint-{nominal,delivered}-<RunId>.json` do
// w4-breakpoint.js --write sinh ra, rồi báo trung vị [min–max] theo từng cơ sở
// tốc độ. Reviewer B yêu cầu n > 1 cho mọi con số trong bài, nên điểm gãy phải
// có ít nhất ba lần lặp (E1-W4-r2..r4) thay vì một run duy nhất.
//
// Dùng: node scripts/research/w4-breakpoint-summary.js
// =============================================================================
"use strict";

const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..", "..");
const logsRoot = path.join(repoRoot, "logs");

const round = (x, d = 2) => (x === null || x === undefined ? null : Number(x.toFixed(d)));
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const range = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x));
  return s.length ? { min: Math.min(...s), max: Math.max(...s) } : { min: null, max: null };
};

const files = fs
  .readdirSync(logsRoot)
  .filter((f) => /^w4-breakpoint-(nominal|delivered)-.+\.json$/.test(f))
  .sort();

if (!files.length) {
  console.error(
    "Không thấy tệp w4-breakpoint-{nominal,delivered}-*.json. " +
      "Chạy: node scripts/research/w4-breakpoint.js E1-W4-r2 --write",
  );
  process.exit(1);
}

const groups = { nominal: [], delivered: [] };
for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(logsRoot, file), "utf8"));
  const basis = file.includes("-delivered-") ? "delivered" : "nominal";
  groups[basis].push(data);
}

const summary = [];
for (const [basis, list] of Object.entries(groups)) {
  if (!list.length) continue;
  const bp = list.map((d) => d.breakpointRps);
  const base = list.map((d) => d.baselineP95);
  const delivered = list.map((d) => d.breakpointDeliveredRps);
  const dropped = list.map((d) => d.totalDroppedIterations);
  const served = list.map((d) => d.totalCompletedIterations);
  const bpRange = range(bp);
  const baseRange = range(base);
  summary.push({
    rateBasis: basis,
    runs: list.map((d) => d.runId),
    n: list.length,
    breakpointRps: { median: round(median(bp)), min: round(bpRange.min), max: round(bpRange.max) },
    baselineP95: {
      median: round(median(base)),
      min: round(baseRange.min),
      max: round(baseRange.max),
    },
    breakpointDeliveredRps: round(median(delivered)),
    droppedIterationsMedian: round(median(dropped)),
    completedIterationsMedian: round(median(served)),
  });
}

const outPath = path.join(logsRoot, "w4-breakpoint-summary.json");
fs.writeFileSync(
  outPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), summary }, null, 2) + "\n",
  "utf8",
);

console.log("| Cơ sở tốc độ | n | p95 nền (ms) | Điểm gãy (đơn/giây, trung vị [min–max]) | Phục vụ tại điểm gãy | Lượt bỏ |");
console.log("|---|---|---|---|---|---|");
for (const s of summary) {
  console.log(
    `| ${s.rateBasis} | ${s.n} | ${s.baselineP95.median} [${s.baselineP95.min}–${s.baselineP95.max}] | ` +
      `${s.breakpointRps.median} [${s.breakpointRps.min}–${s.breakpointRps.max}] | ` +
      `${s.breakpointDeliveredRps} | ${s.droppedIterationsMedian} |`,
  );
}
console.log("");
for (const s of summary) console.log(`${s.rateBasis}: ${s.runs.join(", ")}`);
console.log(`Đã ghi ${outPath}`);
