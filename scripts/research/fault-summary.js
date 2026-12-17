#!/usr/bin/env node
// =============================================================================
// fault-summary.js — GỘP NHIỀU LẦN LẶP CỦA E5 THEO KỊCH BẢN TIÊM LỖI
//
// Vì sao cần: report-matrix.js gộp E5 theo khoá "E5|W2|M2" nên F1–F4 bị TRỘN
// vào một ô — không thể tính trung vị cho từng kịch bản, cũng không thấy được
// phương sai giữa các lần lặp. Reviewer B chất vấn đúng điểm này ("n = 1").
//
// Đầu vào: logs/<RunId>/fault-window.json do fault-window.js sinh ra (đã lọc
// đúng cửa sổ theo mốc thời gian thật, xem §14.7).
// Đầu ra : logs/fault-summary.json + bảng Markdown.
//
// Dùng:
//   node scripts/research/fault-summary.js
//   node scripts/research/fault-summary.js --protocol sync      # chỉ run r2
//   node scripts/research/fault-summary.js --ndjson
// =============================================================================
"use strict";

const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..", "..");
const logsRoot = path.join(repoRoot, "logs");

const args = process.argv.slice(2);
const onlyProtocol = args.includes("--protocol")
  ? args[args.indexOf("--protocol") + 1]
  : null;
// Run -Quick (kiểm tra đường ống) không được trộn vào số liệu: cửa sổ lỗi của
// nó chỉ 30–50 s nên hành vi khác hẳn run thật.
const includeQuick = args.includes("--include-quick");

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

const dirs = fs
  .readdirSync(logsRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(logsRoot, d.name, "fault-window.json")))
  .map((d) => d.name)
  .sort();

const runs = [];
for (const runId of dirs) {
  const data = JSON.parse(
    fs.readFileSync(path.join(logsRoot, runId, "fault-window.json"), "utf8"),
  );
  if (!data || data.error) continue;
  if (data.quickMode && !includeQuick) continue;
  if (onlyProtocol && data.protocol !== onlyProtocol) continue;
  runs.push(data);
}

if (!runs.length) {
  console.error("Không có fault-window.json nào. Chạy fault-window.js --all trước.");
  process.exit(1);
}

// Nhóm theo kịch bản + giao thức: số liệu hai giao thức KHÔNG được trộn.
const groups = new Map();
for (const r of runs) {
  const key = `${r.faultScript || "?"}|${r.protocol}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r);
}

const summary = [];
for (const [key, list] of [...groups.entries()].sort()) {
  const [faultScript, protocol] = key.split("|");
  const baseline = list.map((r) => r.windows.baselineClean.completionPercent);
  const fault = list.map((r) => r.windows.faultDownToReady.completionPercent);
  const delta = list.map((r) => r.deltaPp.baselineCleanToFaultReady);
  const faultP50 = list.map((r) => r.windows.faultDownToReady.p50);
  const faultP95 = list.map((r) => r.windows.faultDownToReady.p95);
  const nFault = list.map((r) => r.windows.faultDownToReady.n);
  const bRange = range(baseline);
  const fRange = range(fault);
  const dRange = range(delta);
  summary.push({
    faultScript,
    protocol,
    repeats: list.length,
    runs: list.map((r) => r.runId),
    baselineCleanPercent: {
      median: round(median(baseline)),
      min: round(bRange.min),
      max: round(bRange.max),
      values: baseline,
    },
    faultPercent: {
      median: round(median(fault)),
      min: round(fRange.min),
      max: round(fRange.max),
      values: fault,
    },
    deltaPp: {
      median: round(median(delta)),
      min: round(dRange.min),
      max: round(dRange.max),
      values: delta,
    },
    faultLatency: {
      p50Median: round(median(faultP50)),
      p95Median: round(median(faultP95)),
      p50Min: round(range(faultP50).min),
      p50Max: round(range(faultP50).max),
    },
    baselineLatency: {
      p50Median: round(median(list.map((r) => r.windows.baselineClean.p50))),
      p95Median: round(median(list.map((r) => r.windows.baselineClean.p95))),
      p50Min: round(range(list.map((r) => r.windows.baselineClean.p50)).min),
      p50Max: round(range(list.map((r) => r.windows.baselineClean.p50)).max),
    },
    baselineSamples: { min: Math.min(...list.map((r) => r.windows.baselineClean.n)),
                       max: Math.max(...list.map((r) => r.windows.baselineClean.n)) },
    faultSamples: { min: Math.min(...nFault), max: Math.max(...nFault) },
    droppedMedian: median(list.map((r) => r.windows.faultDownToReady.droppedIterations)),
    faultWindowSamplesMedian: median(nFault),
  });
}

const outPath = path.join(logsRoot, "fault-summary.json");
fs.writeFileSync(
  outPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), runs: runs.length, summary }, null, 2) +
    "\n",
  "utf8",
);

// ---- In bảng Markdown (dán thẳng vào bài / nhật ký) -------------------------
const fmtRange = (o, unit = "%") =>
  o.median === null ? "—" : `${o.median}${unit} [${o.min}–${o.max}]`;

console.log(`# Tổng hợp E5 — ${runs.length} run, ${summary.length} nhóm kịch bản×giao thức`);
console.log("");
console.log("| Kịch bản | Giao thức | n | Nền sạch (trung vị [min–max]) | Trong lỗi | Δ (điểm %) | p50/p95 lỗi (ms) | Mẫu lỗi |");
console.log("|---|---|---|---|---|---|---|---|");
for (const s of summary) {
  console.log(
    `| ${s.faultScript} | ${s.protocol} | ${s.repeats} | ${fmtRange(s.baselineCleanPercent)} | ` +
      `${fmtRange(s.faultPercent)} | ${fmtRange(s.deltaPp, "")} | ` +
      `${s.faultLatency.p50Median}/${s.faultLatency.p95Median} | ${s.faultWindowSamplesMedian} |`,
  );
}
console.log("");
console.log("Chi tiết từng run:");
console.log("");
console.log("| Run | Nền sạch % | Trong lỗi % | Δ điểm % | n nền | n lỗi |");
console.log("|---|---|---|---|---|---|");
for (const r of runs) {
  console.log(
    `| ${r.runId} | ${r.windows.baselineClean.completionPercent} | ` +
      `${r.windows.faultDownToReady.completionPercent} | ${r.deltaPp.baselineCleanToFaultReady} | ` +
      `${r.windows.baselineClean.n} | ${r.windows.faultDownToReady.n} |`,
  );
}
console.log("");
console.log(`Đã ghi ${outPath}`);

if (args.includes("--ndjson")) {
  for (const s of summary) console.log(JSON.stringify(s));
}

