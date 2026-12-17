#!/usr/bin/env node
// =============================================================================
// w4-breakpoint.js — TÌM ĐIỂM GÃY CO GIÃN TỪ HỒ SƠ W4 (Bảng VII, đoạn cuối)
//
// Hồ sơ W4 (k6/w4-spike.js) là ramping-arrival-rate: 5 → 60 đơn/giây trong 60 s,
// giữ đỉnh 120 s, rồi giảm. Điểm gãy là mức tải mà p95 vượt 20 % so với vùng
// tuyến tính (giao thức §6, hồ sơ W4).
//
// Cách tính: chia các điểm của `w4_place_latency` thành cửa sổ 5 giây, lấy p95
// của từng cửa sổ, rồi so với p95 của vùng tuyến tính (xem ghi chú ở dưới).
//
// Hai cơ sở tốc độ (bổ sung 02/12/2026, §14.8):
//   * mặc định — suy từ LỊCH RAMP: r(t) = 5 + 55·t/60. Đây là con số đã dùng
//     trong bản thảo đầu (16,5 đơn/giây), nhưng ở đỉnh 60 đơn/s k6 đã BỎ 4 302
//     lượt, nên tốc độ danh nghĩa không phải tốc độ hệ thống thực nhận.
//   * --achieved — lấy số vòng lặp HOÀN TẤT trong cửa sổ (metric `iterations`)
//     làm trục tốc độ; đây là thông lượng phục vụ thật, dao động mạnh vì độ
//     trễ 10–17 s làm các lượt hoàn tất dồn thành từng đợt.
//
// Dùng: node scripts/research/w4-breakpoint.js [E1-W4-r1] [--achieved] [--write]
// =============================================================================
"use strict";

const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..", "..");
const runId = process.argv[2] || "E1-W4-r1";
const k6Path = path.join(repoRoot, "logs", runId, "k6.json");

const START_RATE = 5; // đơn/giây ở đầu ramp
const PEAK_RATE = 60; // đơn/giây ở đỉnh
const RAMP_SECONDS = 60; // thời lượng ramp
const BUCKET_S = 5; // độ rộng cửa sổ
const THRESHOLD = 1.2; // p95 vượt 20 % ⇒ quá điểm gãy
// Chế độ đo tốc độ ĐẾN ĐO ĐƯỢC (bổ sung 02/12/2026, §14.8): mặc định vẫn suy
// tốc độ từ lịch ramp để giữ nguyên số cũ; --achieved lấy số request thật đã
// bắt đầu trong từng cửa sổ (đo được cả các đợt bùng phát do k6 bắt kịp lịch).
const achievedMode = process.argv.includes("--achieved");

if (!fs.existsSync(k6Path)) {
  console.error(`Không thấy ${k6Path}`);
  process.exit(1);
}

const percentile = (sorted, p) => {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi
    ? sorted[lo]
    : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

const points = [];
// Bổ sung 02/12/2026 (§14.8): đếm cả `iterations` (vòng lặp HOÀN TẤT) và
// `dropped_iterations` để tính TỐC ĐỘ ĐẠT ĐƯỢC thật. Với W4 ở đỉnh 60 đơn/s,
// k6 đã bỏ 4 302 lượt — nghĩa là tốc độ đến danh nghĩa không bao giờ đạt được,
// nên điểm gãy suy từ lịch ramp là ước lượng thiên lệch.
const iterationTimes = [];
const droppedTimes = [];
for (const line of fs.readFileSync(k6Path, "utf8").split(/\r?\n/)) {
  if (!line) continue;
  const isLatency = line.includes('"w4_place_latency"') && line.includes('"Point"');
  const isIter = !isLatency && line.includes('"iterations"');
  const isDropped = !isLatency && !isIter && line.includes('"dropped_iterations"');
  if (!isLatency && !isIter && !isDropped) continue;
  try {
    const rec = JSON.parse(line);
    if (rec.type !== "Point") continue;
    const t = Date.parse(rec.data.time);
    if (Number.isNaN(t)) continue;
    if (rec.metric === "w4_place_latency") points.push({ t, v: rec.data.value });
    else if (rec.metric === "iterations") iterationTimes.push(t);
    else if (rec.metric === "dropped_iterations") droppedTimes.push(t);
  } catch {
    /* bỏ dòng hỏng */
  }
}

if (!points.length) {
  console.error("Không có điểm w4_place_latency trong k6.json.");
  process.exit(1);
}

const t0 = Math.min(...points.map((p) => p.t));
const buckets = new Map();
for (const p of points) {
  const b = Math.floor((p.t - t0) / 1000 / BUCKET_S);
  if (!buckets.has(b)) buckets.set(b, []);
  buckets.get(b).push(p.v);
}

// Đếm vòng lặp hoàn tất / bị bỏ trong cùng cửa sổ 5 s.
const countIn = (times, from, to) => times.filter((t) => t >= from && t < to).length;

const rows = [...buckets.entries()]
  .sort((a, b) => a[0] - b[0])
  .map(([b, vals]) => {
    const sorted = vals.slice().sort((x, y) => x - y);
    const centre = (b + 0.5) * BUCKET_S;
    const scheduledRate =
      centre <= RAMP_SECONDS
        ? START_RATE + ((PEAK_RATE - START_RATE) * centre) / RAMP_SECONDS
        : PEAK_RATE;
    const from = t0 + b * BUCKET_S * 1000;
    const to = from + BUCKET_S * 1000;
    const completed = countIn(iterationTimes, from, to);
    const deliveredRate = completed / BUCKET_S;
    return {
      seconds: centre,
      scheduledRate,
      completed,
      deliveredRate,
      dropped: countIn(droppedTimes, from, to),
      n: vals.length,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      rate: achievedMode ? deliveredRate : scheduledRate,
      rateBasis: achievedMode ? "delivered" : "schedule",
    };
  });

// Vùng tuyến tính: p95 THẤP NHẤT trong 40 giây đầu của ramp (bỏ cửa sổ đầu —
// đó là warm-up: khởi tạo VU + JIT, p95 vọt lên 3,3 s dù tải chỉ 7 đơn/giây).
// Quy tắc giữ nguyên như bản 11/11 để con số cũ tái lập được.
const linear = rows.slice(1).filter((r) => r.seconds <= 40);
const baseline = Math.min(...linear.map((r) => r.p95));
const breach = rows.slice(1).find((r) => r.p95 > baseline * THRESHOLD);

const fmt = (x) => (x === null ? "—" : Number(x).toFixed(0));
const L = [];
L.push(`# Điểm gãy co giãn — ${runId} (cơ sở tốc độ: ${achievedMode ? "ĐẠT ĐƯỢC" : "lịch ramp"})`);
L.push("");
L.push(
  achievedMode
    ? `Vùng tuyến tính = các cửa sổ có tốc độ đạt được ≤ ${LINEAR_MAX_RPS} đơn/giây: ` +
        `p95 nền = **${fmt(baseline)} ms**; ngưỡng 20 % = ${fmt(baseline * THRESHOLD)} ms.`
    : `Vùng tuyến tính (2 cửa sổ đầu, ~${START_RATE}–14 đơn/giây): p95 nền = **${fmt(baseline)} ms**; ngưỡng 20 % = ${fmt(baseline * THRESHOLD)} ms.`,
);
L.push("");
L.push(
  "| Thời điểm (s) | Tốc độ danh nghĩa | Phục vụ (đơn/giây) | Bỏ | n | p50 (ms) | p95 (ms) |",
);
L.push("|---|---|---|---|---|---|---|");
for (const r of rows)
  L.push(
    `| ${fmt(r.seconds)} | ${r.scheduledRate.toFixed(1)} | ${r.deliveredRate.toFixed(1)} | ` +
      `${r.dropped} | ${r.n} | ${fmt(r.p50)} | ${fmt(r.p95)} |`,
  );
L.push("");
if (breach) {
  L.push(
    `**Điểm gãy: ${breach.rate.toFixed(1)} đơn/giây** ` +
      `(${achievedMode ? "tốc độ đến ĐO ĐƯỢC" : "tốc độ danh nghĩa theo lịch ramp"} tại cửa sổ giây ${fmt(breach.seconds)}, ` +
      `p95 = ${fmt(breach.p95)} ms > ${fmt(baseline * THRESHOLD)} ms; ` +
      `trong cửa sổ đó hệ thống phục vụ ${breach.deliveredRate.toFixed(1)} đơn/giây và k6 bỏ ${breach.dropped} lượt).`,
  );
} else {
  L.push(
    "**Không có cửa sổ nào vượt ngưỡng 20 %** — hồ sơ này chưa tìm được điểm gãy trong dải tải đã đo.",
  );
}
const totalCompleted = rows.reduce((s, r) => s + r.completed, 0);
const totalDropped = rows.reduce((s, r) => s + r.dropped, 0);
const totalRequests = rows.reduce((s, r) => s + r.n, 0);
L.push("");
L.push(
  `Toàn run: ${totalRequests} request đến, ${totalCompleted} lượt hoàn tất, **${totalDropped} lượt bị bỏ** ` +
    `(${((100 * totalDropped) / (totalCompleted + totalDropped)).toFixed(1)} % số lượt k6 định phát) — ` +
    `tốc độ phục vụ trung bình ${(totalCompleted / (rows.length * BUCKET_S)).toFixed(1)} đơn/giây.`,
);
console.log(L.join("\n"));

if (process.argv.includes("--write")) {
  // Tên tệp phải phân biệt cơ sở tốc độ, nếu không sẽ ghi đè số liệu lịch sử
  // của E1-W4-r1 (vết kiểm toán cho Bảng VII của bài báo).
  const file = `w4-breakpoint-${achievedMode ? "delivered-" : "nominal-"}${runId}.json`;
  fs.writeFileSync(
    path.join(repoRoot, "logs", file),
    JSON.stringify(
      {
        runId,
        rateBasis: achievedMode ? "achieved" : "schedule",
        linearMaxRps: achievedMode ? LINEAR_MAX_RPS : null,
        baselineP95: baseline,
        threshold: THRESHOLD,
        thresholdP95: baseline * THRESHOLD,
        breakpointRps: breach ? breach.rate : null,
        breakpointBucketSeconds: breach ? breach.seconds : null,
        breakpointScheduledRps: breach ? breach.scheduledRate : null,
        breakpointDeliveredRps: breach ? breach.deliveredRate : null,
        breakpointDropped: breach ? breach.dropped : null,
        totalCompletedIterations: rows.reduce((sum, r) => sum + r.completed, 0),
        totalDroppedIterations: rows.reduce((sum, r) => sum + r.dropped, 0),
        buckets: rows,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(`Đã ghi logs/${file}`);
}
