#!/usr/bin/env node
// =============================================================================
// fault-window.js — TÍNH LẠI HAI CỬA SỔ ĐO CỦA E5 THEO MỐC THỜI GIAN THẬT
//
// Vì sao cần script này (xem 03_EXPERIMENT_PROTOCOL.md §14.7):
//   * Giai đoạn baseline của E5 bị nhiễm vì job tiêm lỗi hẹn giờ tuyệt đối
//     trong khi k6 còn đang chạy setup() ~45–50 s. Đo được: E5-F2-r1 có 22 mẫu
//     baseline ≥ 30 s và p95 = 59 992 ms; nếu chỉ lấy các request KHỞI ĐỘNG
//     trước khi tiêm lỗi thì baseline đạt 407/407 = 100 %.
//   * Lệnh revert lại chạy trước khi pha fault kết thúc (F2: tắt lúc +264 s,
//     pha fault kéo tới +300 s), nên ~36 s cuối của pha fault thực chất là
//     dịch vụ ĐÃ sống ⇒ tỉ lệ hoàn tất bị báo CAO hơn thực tế.
//
// Nguyên tắc: KHÔNG sửa summary.json của các run cũ (giữ làm vết kiểm toán).
// Script chỉ sinh thêm logs/<RunId>/fault-window.json từ dữ liệu thô.
//
// Cách chia cửa sổ — theo THỜI ĐIỂM BẮT ĐẦU của từng request
// (start = data.time − duration):
//   baselineRaw      : mọi mẫu phase=baseline (đúng như summary.json cũ)
//   baselineClean    : start + duration ≤ thời điểm dịch vụ chết
//   faultRaw         : mọi mẫu phase=fault (đúng như summary.json cũ)
//   faultDownToReady : start ∈ [dịch vụ chết, dịch vụ healthy trở lại)  ← số dùng
//   faultDownToRevert: start ∈ [dịch vụ chết, lúc phát lệnh start)      ← cận trên
//
// Dùng:
//   node scripts/research/fault-window.js E5-F2-sync-r1
//   node scripts/research/fault-window.js --all
//   node scripts/research/fault-window.js --all --quiet
// =============================================================================
"use strict";

const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..", "..");
const logsRoot = path.join(repoRoot, "logs");

const args = process.argv.slice(2);
const all = args.includes("--all");
const quiet = args.includes("--quiet");
const runArg = args.find((a) => !a.startsWith("--"));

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

const round = (x, d = 2) =>
  x === null || x === undefined ? null : Number(x.toFixed(d));
const parseTime = (s) => (s ? Date.parse(s) : NaN);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Đọc các điểm http_req_duration của k6.json.
 * Trả về mảng {start, end, dur, phase, status} — thời gian theo ms epoch.
 */
function readSamples(k6Path) {
  const samples = [];
  let dropped = [];
  const text = fs.readFileSync(k6Path, "utf8");
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    // Lọc thô bằng chuỗi trước khi JSON.parse để giữ tốc độ (k6.json ~10 MB).
    const isDuration = line.includes('"http_req_duration"');
    const isDropped = !isDuration && line.includes('"dropped_iterations"');
    if (!isDuration && !isDropped) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== "Point" || !rec.data) continue;
    const t = parseTime(rec.data.time);
    if (Number.isNaN(t)) continue;
    if (isDropped) {
      if (rec.metric === "dropped_iterations") dropped.push(t);
      continue;
    }
    if (rec.metric !== "http_req_duration") continue;
    const tags = rec.data.tags || {};
    const phase = tags.phase;
    if (phase !== "baseline" && phase !== "fault") continue;
    const dur = Number(rec.data.value);
    if (!Number.isFinite(dur)) continue;
    samples.push({ start: t - dur, end: t, dur, phase, status: Number(tags.status) });
  }
  dropped = dropped.sort((a, b) => a - b);
  samples.sort((a, b) => a.start - b.start);
  return { samples, dropped };
}

function stats(window, dropped, from, to) {
  const durations = window.map((s) => s.dur).sort((a, b) => a - b);
  const completed = window.filter((s) => s.status === 201).length;
  const statusCounts = {};
  for (const s of window) statusCounts[s.status] = (statusCounts[s.status] || 0) + 1;
  const droppedInWindow =
    from === null || to === null
      ? null
      : dropped.filter((t) => t >= from && t < to).length;
  return {
    n: window.length,
    completed,
    completionRate: window.length ? round(completed / window.length, 4) : null,
    completionPercent: window.length ? round((100 * completed) / window.length) : null,
    droppedIterations: droppedInWindow,
    statusCounts,
    p50: round(percentile(durations, 0.5)),
    p95: round(percentile(durations, 0.95)),
    p99: round(percentile(durations, 0.99)),
    max: durations.length ? round(durations[durations.length - 1]) : null,
    min: durations.length ? round(durations[0]) : null,
  };
}

/**
 * Mốc thời gian của lần tiêm lỗi: ưu tiên stop-service.json (mốc docker thật)
 * rồi mới tới fault.json/meta.json.
 */
function readFaultBounds(runDir, meta) {
  const fault = readJson(path.join(runDir, "fault.json"));
  const stopSvc = readJson(path.join(runDir, "stop-service.json"));
  const appliedAt = parseTime(fault?.appliedAt || meta?.faultAppliedAt);
  const revertedAt = parseTime(fault?.revertedAt || meta?.faultRevertedAt);

  let downAt = null;
  let startRequestedAt = null;
  let readyAt = null;
  for (const ph of stopSvc?.phases || []) {
    if (ph.phase === "apply") downAt = parseTime(ph.doneAt) || parseTime(ph.requestedAt);
    if (ph.phase === "revert") {
      startRequestedAt = parseTime(ph.requestedAt);
      readyAt = parseTime(ph.healthyAt);
    }
  }
  return {
    appliedAt: Number.isNaN(appliedAt) ? null : appliedAt,
    revertedAt: Number.isNaN(revertedAt) ? null : revertedAt,
    downAt: downAt || (Number.isNaN(appliedAt) ? null : appliedAt),
    startRequestedAt: startRequestedAt || (Number.isNaN(revertedAt) ? null : revertedAt),
    readyAt: readyAt || null,
    service: stopSvc?.service || null,
    phases: stopSvc?.phases || null,
  };
}

function analyse(runId) {
  const runDir = path.join(logsRoot, runId);
  const k6Path = path.join(runDir, "k6.json");
  if (!fs.existsSync(k6Path)) return { runId, error: "không thấy k6.json" };

  const metaPath = path.join(runDir, "meta.json");
  const meta = readJson(metaPath) || {};
  // Run đang chạy dở: chưa có meta.json ⇒ fault.json mới chỉ có mốc bật lỗi,
  // mọi thống kê lúc này là rác. Bỏ qua để --all không ghi đè tệp sai.
  if (!fs.existsSync(metaPath)) return { runId, error: "run chưa xong (chưa có meta.json)" };
  const bounds = readFaultBounds(runDir, meta);
  if (!bounds.downAt) return { runId, error: "không xác định được mốc dịch vụ chết" };

  const { samples, dropped } = readSamples(k6Path);
  const baseline = samples.filter((s) => s.phase === "baseline");
  const fault = samples.filter((s) => s.phase === "fault");
  if (!baseline.length || !fault.length)
    return { runId, error: "thiếu mẫu baseline hoặc fault" };

  const t0 = baseline[0].start;
  const faultEnd = bounds.readyAt || bounds.startRequestedAt;
  const baselineSeconds = Number(meta.baselineSeconds || 0) || null;
  const faultPhaseStart = baselineSeconds ? t0 + baselineSeconds * 1000 : null;

  const w = {
    baselineRaw: baseline,
    baselineClean: baseline.filter((s) => s.end <= bounds.downAt),
    faultRaw: fault,
    faultDownToRevert: fault.filter(
      (s) => s.start >= bounds.downAt && s.start < bounds.startRequestedAt,
    ),
    faultDownToReady: fault.filter((s) => s.start >= bounds.downAt && s.start < faultEnd),
  };

  const out = {
    runId,
    experiment: meta.experiment || null,
    faultScript: meta.faultApplyScript || path.basename(bounds.service || "") || null,
    service: bounds.service,
    protocol: meta.faultSyncEnabled ? "sync" : "absolute-timer",
    // Run -Quick chỉ để kiểm tra đường ống: cửa sổ lỗi ngắn (30–50 s) nên hành
    // vi khác hẳn run thật, phải loại khỏi mọi tổng hợp.
    quickMode: meta.quickMode === true,
    targetRateRps: meta.targetRateRps ?? null,
    timings: {
      scenarioStart: new Date(t0).toISOString(),
      faultPhaseStart: faultPhaseStart ? new Date(faultPhaseStart).toISOString() : null,
      faultAppliedAt: bounds.appliedAt ? new Date(bounds.appliedAt).toISOString() : null,
      serviceDownAt: new Date(bounds.downAt).toISOString(),
      revertRequestedAt: bounds.startRequestedAt
        ? new Date(bounds.startRequestedAt).toISOString()
        : null,
      serviceReadyAt: bounds.readyAt ? new Date(bounds.readyAt).toISOString() : null,
      faultPhaseEnd: faultPhaseStart
        ? new Date(faultPhaseStart + Number(meta.faultSeconds || 0) * 1000).toISOString()
        : null,
      // Độ lệch của đồng hồ tiêm lỗi so với thiết kế (dương = bật SỚM hơn).
      applyOffsetFromFaultPhaseSeconds:
        faultPhaseStart === null ? null : round((faultPhaseStart - bounds.downAt) / 1000, 1),
    },
    sync: meta.faultSyncEnabled
      ? {
          enabled: true,
          firstPointAt: meta.faultSyncFirstPointAt,
          fallback: meta.faultSyncFallback,
        }
      : { enabled: false },
    windows: {
      baselineRaw: stats(w.baselineRaw, dropped, t0, bounds.downAt),
      baselineClean: stats(w.baselineClean, dropped, t0, bounds.downAt),
      faultRaw: stats(w.faultRaw, dropped, bounds.downAt, faultEnd),
      faultDownToRevert: stats(
        w.faultDownToRevert,
        dropped,
        bounds.downAt,
        bounds.startRequestedAt,
      ),
      faultDownToReady: stats(w.faultDownToReady, dropped, bounds.downAt, faultEnd),
    },
  };

  const b = out.windows.baselineClean.completionPercent;
  const f = out.windows.faultDownToReady.completionPercent;
  out.deltaPp = {
    baselineCleanToFaultReady: b !== null && f !== null ? round(f - b) : null,
    baselineCleanToFaultRevert:
      b !== null && out.windows.faultDownToRevert.completionPercent !== null
        ? round(out.windows.faultDownToRevert.completionPercent - b)
        : null,
    baselineRawToFaultRaw:
      out.windows.baselineRaw.completionPercent !== null &&
      out.windows.faultRaw.completionPercent !== null
        ? round(
            out.windows.faultRaw.completionPercent -
              out.windows.baselineRaw.completionPercent,
          )
        : null,
  };
  return out;
}

function markdown(res) {
  if (res.error) return `- ${res.runId}: **${res.error}**`;
  const w = res.windows;
  const t = res.timings;
  const line = (label, s) =>
    `| ${label} | ${s.n} | ${s.completed} | ${s.completionPercent}% | ${s.p50} | ${s.p95} | ${s.droppedIterations} |`;
  return [
    `### ${res.runId} — ${res.faultScript || "?"} (${res.protocol})`,
    "",
    `- Pha baseline bắt đầu ${t.scenarioStart}; dịch vụ chết ${t.serviceDownAt}; ` +
      `healthy lại ${t.serviceReadyAt || "—"}`,
    `- Lỗi bật **${t.applyOffsetFromFaultPhaseSeconds} s** so với mốc pha fault thiết kế ` +
      `(dương = bật sớm hơn thiết kế, âm = bật muộn)`,
    "",
    "| Cửa sổ | n | Hoàn tất | Tỉ lệ | p50 (ms) | p95 (ms) | Lượt bỏ |",
    "|---|---|---|---|---|---|---|",
    line("baseline thô", w.baselineRaw),
    line("baseline sạch", w.baselineClean),
    line("fault thô", w.faultRaw),
    line("fault → lúc start lại", w.faultDownToRevert),
    line("**fault → lúc healthy**", w.faultDownToReady),
    "",
    `Δ = **${res.deltaPp.baselineCleanToFaultReady} điểm %** ` +
      `(baseline sạch → fault đến healthy); Δ thô cũ = ${res.deltaPp.baselineRawToFaultRaw} điểm %.`,
  ].join("\n");
}

const targets = all
  ? fs
      .readdirSync(logsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^E5-/.test(d.name))
      .map((d) => d.name)
      .sort()
  : [runArg || "E5-F2-r1"];

if (!targets.length) {
  console.error("Không có run E5 nào trong logs/.");
  process.exit(1);
}

const results = [];
for (const runId of targets) {
  const res = analyse(runId);
  results.push(res);
  if (res.error) {
    if (!quiet) console.log(`- ${runId}: ${res.error}`);
    continue;
  }
  const outPath = path.join(logsRoot, runId, "fault-window.json");
  fs.writeFileSync(outPath, JSON.stringify(res, null, 2) + "\n", "utf8");
  if (!quiet) {
    console.log(markdown(res));
    console.log("");
  }
}

// Bảng gọn cho mọi run (tiện dán vào nhật ký thực nghiệm).
const ok = results.filter((r) => !r.error);
if (ok.length > 1) {
  console.log("| Run | Giao thức | Baseline sạch | Fault → healthy | Δ (điểm %) | n fault |");
  console.log("|---|---|---|---|---|---|");
  for (const r of ok) {
    console.log(
      `| ${r.runId} | ${r.protocol} | ${r.windows.baselineClean.completionPercent}% ` +
        `(n=${r.windows.baselineClean.n}) | ${r.windows.faultDownToReady.completionPercent}% ` +
        `(n=${r.windows.faultDownToReady.n}) | ${r.deltaPp.baselineCleanToFaultReady} | ` +
        `${r.windows.faultDownToReady.n} |`,
    );
  }
}
