const POLL_INTERVAL_MS = 2000;
const CLUSTER_KEY = "__cluster__";
const NOISE_SERVICE_PATTERN = /^(console-getty|container-getty|getty@|user@)/;

const SERIES_META = [
  { key: "cpu", label: "CPU", color: "#38bdf8", fill: "rgba(56, 189, 248, 0.20)" },
  { key: "ram", label: "RAM", color: "#4ade80", fill: "rgba(74, 222, 128, 0.16)" },
  { key: "disk", label: "Disk", color: "#c084fc", fill: "rgba(192, 132, 252, 0.14)" },
];

const RANGE_LABELS = {
  5: "5m",
  15: "15m",
  60: "1h",
  360: "6h",
  1440: "24h",
};

let lastData = {};
let historyPoints = [];
let selectedNode = CLUSTER_KEY;
let selectedMinutes = 15;
let autoScale = true;
let visibleSeries = { cpu: true, ram: true, disk: true };
let hoverIndex = null;
let chartLayout = null;
let tickCount = 0;

const gridEl = document.getElementById("grid");
const searchInputEl = document.getElementById("searchInput");
const hideNoiseEl = document.getElementById("hideNoiseToggle");
const liveIndicatorEl = document.getElementById("liveIndicator");
const liveTextEl = document.getElementById("liveText");

const statTotalEl = document.getElementById("statTotal");
const statOnlineEl = document.getElementById("statOnline");
const statOfflineEl = document.getElementById("statOffline");
const statAvgCpuEl = document.getElementById("statAvgCpu");
const statAvgRamEl = document.getElementById("statAvgRam");

const chartPanelEl = document.getElementById("chartPanel");
const chartSubtitleEl = document.getElementById("chartSubtitle");
const nodePillsEl = document.getElementById("nodePills");
const rangeSelectorEl = document.getElementById("rangeSelector");
const autoScaleBtnEl = document.getElementById("autoScaleBtn");
const seriesTogglesEl = document.getElementById("seriesToggles");
const chartWrapEl = document.getElementById("chartWrap");
const chartCanvasEl = document.getElementById("historyChart");
const chartTooltipEl = document.getElementById("chartTooltip");
const chartEmptyEl = document.getElementById("chartEmpty");
const chartStatsEl = document.getElementById("chartStats");

const eventsListEl = document.getElementById("eventsList");
const eventCountEl = document.getElementById("eventCount");

function clampPercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, num));
}

function formatPercent(value) {
  return `${clampPercent(value).toFixed(1)}%`;
}

function getBarClass(value) {
  const pct = clampPercent(value);
  if (pct >= 85) return "bar-crit";
  if (pct >= 60) return "bar-warn";
  return "bar-ok";
}

function formatAxisTime(ts, minutes) {
  const date = new Date(ts * 1000);
  if (minutes <= 60) {
    return date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  return date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit" });
}

function niceCeiling(maxValue) {
  if (!autoScale) return 100;
  const target = maxValue * 1.25;
  const steps = [10, 15, 20, 25, 30, 40, 50, 60, 75, 100];
  for (const step of steps) {
    if (step >= target) return step;
  }
  return 100;
}

function updateSummary(nodes) {
  const entries = Object.values(nodes);
  const onlineNodes = entries.filter((n) => n.online);
  const offlineCount = entries.length - onlineNodes.length;

  statTotalEl.textContent = String(entries.length);
  statOnlineEl.textContent = String(onlineNodes.length);
  statOfflineEl.textContent = String(offlineCount);

  if (onlineNodes.length === 0) {
    statAvgCpuEl.textContent = "—";
    statAvgRamEl.textContent = "—";
    return;
  }

  const avgCpu = onlineNodes.reduce((sum, n) => sum + clampPercent(n.cpu), 0) / onlineNodes.length;
  const avgRam = onlineNodes.reduce((sum, n) => sum + clampPercent(n.ram), 0) / onlineNodes.length;

  statAvgCpuEl.textContent = `${avgCpu.toFixed(1)}%`;
  statAvgRamEl.textContent = `${avgRam.toFixed(1)}%`;
}

function renderNodePills(names) {
  const items = [{ key: CLUSTER_KEY, label: "Cluster Avg" }];
  for (const name of names) {
    items.push({ key: name, label: name });
  }

  if (selectedNode !== CLUSTER_KEY && !names.includes(selectedNode)) {
    selectedNode = CLUSTER_KEY;
  }

  const buttons = items.map((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "node-pill" + (selectedNode === item.key ? " active" : "");
    btn.textContent = item.label;
    btn.addEventListener("click", () => selectChartNode(item.key, false));
    return btn;
  });

  nodePillsEl.replaceChildren(...buttons);
  const nodeLabel = selectedNode === CLUSTER_KEY ? "Cluster Avg" : selectedNode;
  const rangeLabel = RANGE_LABELS[selectedMinutes] || `${selectedMinutes}m`;
  chartSubtitleEl.textContent = `${nodeLabel} · Last ${rangeLabel}`;
}

function selectChartNode(key, shouldScroll) {
  selectedNode = key;
  hoverIndex = null;
  chartTooltipEl.classList.add("hidden");
  renderNodePills(Object.keys(lastData).sort());
  highlightSelectedCard();
  fetchHistory();
  if (shouldScroll) {
    chartPanelEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function highlightSelectedCard() {
  for (const card of gridEl.querySelectorAll(".card")) {
    card.classList.toggle("selected", card.dataset.node === selectedNode);
  }
}

function drawSparkline(canvas, samples) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 10 || h < 10) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (!Array.isArray(samples) || samples.length < 2) {
    ctx.strokeStyle = "#1f2937";
    ctx.beginPath();
    ctx.moveTo(0, h - 4);
    ctx.lineTo(w, h - 4);
    ctx.stroke();
    return;
  }

  let maxVal = 10;
  for (const s of samples) {
    maxVal = Math.max(maxVal, clampPercent(s.cpu), clampPercent(s.ram));
  }
  const yMax = Math.min(100, Math.max(10, maxVal * 1.2));
  const padY = 4;
  const plotH = h - padY * 2;
  const stepX = w / (samples.length - 1);

  const drawLine = (key, color, fill) => {
    ctx.beginPath();
    samples.forEach((s, idx) => {
      const x = idx * stepX;
      const y = padY + plotH - (clampPercent(s[key]) / yMax) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    if (fill) {
      ctx.lineTo((samples.length - 1) * stepX, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
  };

  drawLine("ram", "#4ade80", "rgba(74, 222, 128, 0.10)");
  drawLine("cpu", "#38bdf8", "rgba(56, 189, 248, 0.12)");
}

function drawAllSparklines() {
  for (const canvas of gridEl.querySelectorAll(".sparkline-canvas")) {
    const nodeName = canvas.dataset.node;
    const node = lastData[nodeName];
    if (node) drawSparkline(canvas, node.sparkline);
  }
}

function renderChartStats() {
  if (historyPoints.length === 0) {
    chartStatsEl.replaceChildren();
    return;
  }

  const items = [];
  for (const series of SERIES_META) {
    if (!visibleSeries[series.key]) continue;
    let sum = 0;
    let peak = 0;
    for (const pt of historyPoints) {
      const v = clampPercent(pt[series.key]);
      sum += v;
      if (v > peak) peak = v;
    }
    const avg = sum / historyPoints.length;
    const latest = clampPercent(historyPoints[historyPoints.length - 1][series.key]);

    const wrap = document.createElement("span");
    wrap.className = "chart-stat-item";

    const dot = document.createElement("span");
    dot.className = "swatch";
    dot.style.background = series.color;

    const text = document.createElement("span");
    text.append(
      document.createTextNode(`${series.label}: now `),
      Object.assign(document.createElement("strong"), { textContent: `${latest.toFixed(1)}%` }),
      document.createTextNode(` · avg ${avg.toFixed(1)}% · peak ${peak.toFixed(1)}%`)
    );

    wrap.append(dot, text);
    items.push(wrap);
  }

  chartStatsEl.replaceChildren(...items);
}

function drawMainChart() {
  const w = chartWrapEl.clientWidth;
  const h = chartWrapEl.clientHeight;
  if (w < 40 || h < 40) return;

  const dpr = window.devicePixelRatio || 1;
  chartCanvasEl.width = Math.round(w * dpr);
  chartCanvasEl.height = Math.round(h * dpr);
  chartCanvasEl.style.width = `${w}px`;
  chartCanvasEl.style.height = `${h}px`;

  const ctx = chartCanvasEl.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const activeSeries = SERIES_META.filter((s) => visibleSeries[s.key]);
  const points = historyPoints;

  if (points.length === 0 || activeSeries.length === 0) {
    chartEmptyEl.textContent =
      activeSeries.length === 0 ? "Enable a metric above to plot." : "Collecting samples...";
    chartEmptyEl.classList.remove("hidden");
    chartTooltipEl.classList.add("hidden");
    chartLayout = null;
    renderChartStats();
    return;
  }

  chartEmptyEl.classList.add("hidden");

  const pad = { top: 16, right: 16, bottom: 28, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  let maxVal = 0;
  for (const pt of points) {
    for (const s of activeSeries) {
      maxVal = Math.max(maxVal, clampPercent(pt[s.key]));
    }
  }
  const yMax = niceCeiling(maxVal);

  const minTs = points[0].ts;
  const maxTs = points[points.length - 1].ts;
  const spanTs = Math.max(1, maxTs - minTs);

  const xFor = (ts) =>
    points.length === 1 ? pad.left + plotW / 2 : pad.left + ((ts - minTs) / spanTs) * plotW;
  const yFor = (val) => pad.top + plotH - (clampPercent(val) / yMax) * plotH;

  chartLayout = { w, h, pad, plotW, plotH, points, activeSeries, xFor, yFor };

  // Horizontal grid + Y labels
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const gridSteps = 4;
  for (let i = 0; i <= gridSteps; i++) {
    const ratio = i / gridSteps;
    const val = yMax * (1 - ratio);
    const y = pad.top + ratio * plotH;

    ctx.strokeStyle = i === gridSteps ? "#334155" : "#1f2937";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();

    ctx.fillStyle = "#6b7280";
    const label = Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`;
    ctx.fillText(label, pad.left - 8, y);
  }

  // X time labels
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const tickCountX = Math.min(5, Math.max(2, Math.floor(plotW / 120)));
  if (points.length === 1) {
    ctx.fillStyle = "#6b7280";
    ctx.fillText(formatAxisTime(minTs, selectedMinutes), pad.left + plotW / 2, pad.top + plotH + 8);
  } else {
    for (let i = 0; i < tickCountX; i++) {
      const ratio = i / (tickCountX - 1);
      const ts = minTs + ratio * spanTs;
      const x = pad.left + ratio * plotW;
      ctx.fillStyle = "#6b7280";
      ctx.fillText(formatAxisTime(ts, selectedMinutes), x, pad.top + plotH + 8);
    }
  }

  // Series lines + gradient fills
  for (const s of activeSeries) {
    if (points.length === 1) {
      const x = xFor(points[0].ts);
      const y = yFor(points[0][s.key]);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    points.forEach((pt, idx) => {
      const x = xFor(pt.ts);
      const y = yFor(pt[s.key]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.stroke();

    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, s.fill);
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");

    ctx.lineTo(xFor(points[points.length - 1].ts), pad.top + plotH);
    ctx.lineTo(xFor(points[0].ts), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Hover crosshair + dots
  if (hoverIndex !== null && points[hoverIndex]) {
    const pt = points[hoverIndex];
    const cx = xFor(pt.ts);

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, pad.top);
    ctx.lineTo(cx, pad.top + plotH);
    ctx.stroke();
    ctx.restore();

    for (const s of activeSeries) {
      const cy = yFor(pt[s.key]);
      ctx.fillStyle = "#0b1120";
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    updateTooltip(pt, cx, w);
  }

  renderChartStats();
}

function updateTooltip(pt, cx, totalWidth) {
  const timeEl = document.createElement("div");
  timeEl.className = "tooltip-time";
  timeEl.textContent = formatAxisTime(pt.ts, selectedMinutes);

  const rows = [timeEl];
  for (const s of SERIES_META) {
    if (!visibleSeries[s.key]) continue;
    const row = document.createElement("div");
    row.className = "tooltip-row";

    const key = document.createElement("span");
    key.className = "tooltip-key";
    const dot = document.createElement("span");
    dot.className = "swatch";
    dot.style.background = s.color;
    key.append(dot, document.createTextNode(s.label));

    const val = document.createElement("strong");
    val.textContent = formatPercent(pt[s.key]);

    row.append(key, val);
    rows.push(row);
  }

  chartTooltipEl.replaceChildren(...rows);
  chartTooltipEl.classList.remove("hidden");

  if (cx > totalWidth * 0.62) {
    chartTooltipEl.style.left = "auto";
    chartTooltipEl.style.right = `${Math.max(12, totalWidth - cx + 14)}px`;
  } else {
    chartTooltipEl.style.right = "auto";
    chartTooltipEl.style.left = `${cx + 14}px`;
  }
}

function handleChartMouseMove(e) {
  if (!chartLayout || chartLayout.points.length === 0) return;
  const rect = chartCanvasEl.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const { pad, w, points, xFor } = chartLayout;

  if (mx < pad.left - 8 || mx > w - pad.right + 8) {
    hoverIndex = null;
    chartTooltipEl.classList.add("hidden");
    drawMainChart();
    return;
  }

  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < points.length; i++) {
    const dist = Math.abs(xFor(points[i].ts) - mx);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  if (bestIdx !== hoverIndex) {
    hoverIndex = bestIdx;
    drawMainChart();
  }
}

function createMetricRow(label, value) {
  const pct = clampPercent(value);

  const row = document.createElement("div");

  const head = document.createElement("div");
  head.className = "metric-head";

  const nameEl = document.createElement("span");
  nameEl.className = "metric-label";
  nameEl.textContent = label;

  const valEl = document.createElement("span");
  valEl.className = "metric-value";
  valEl.textContent = formatPercent(pct);

  head.append(nameEl, valEl);

  const track = document.createElement("div");
  track.className = "progress-track";

  const fill = document.createElement("div");
  fill.className = `progress-fill ${getBarClass(pct)}`;
  fill.style.width = `${pct}%`;

  track.appendChild(fill);
  row.append(head, track);
  return row;
}

function createNodeCard(name, node, hideNoise) {
  const card = document.createElement("article");
  card.className =
    "card" + (node.online ? "" : " offline") + (selectedNode === name ? " selected" : "");
  card.dataset.node = name;

  card.addEventListener("click", () => {
    if (window.getSelection && window.getSelection().toString()) return;
    selectChartNode(name, false);
  });

  const header = document.createElement("div");
  header.className = "card-header";

  const titleGroup = document.createElement("div");
  const title = document.createElement("h2");
  title.className = "node-name";
  title.textContent = name;

  const ip = document.createElement("span");
  ip.className = "node-ip";
  ip.textContent = node.ip || "—";
  titleGroup.append(title, ip);

  const statusBadge = document.createElement("span");
  statusBadge.className = "status-pill " + (node.online ? "pill-online" : "pill-offline");
  const dot = document.createElement("span");
  dot.className = "status-dot";
  statusBadge.append(dot, document.createTextNode(node.online ? "ONLINE" : "OFFLINE"));

  header.append(titleGroup, statusBadge);

  const sparkBox = document.createElement("div");
  sparkBox.className = "sparkline-box";
  const sparkHead = document.createElement("div");
  sparkHead.className = "sparkline-head";
  const sparkTitle = document.createElement("span");
  sparkTitle.textContent = "Recent trend";
  const sparkLegend = document.createElement("span");
  sparkLegend.className = "sparkline-legend";
  const cpuLbl = document.createElement("span");
  cpuLbl.style.color = "#38bdf8";
  cpuLbl.textContent = "CPU";
  const ramLbl = document.createElement("span");
  ramLbl.style.color = "#4ade80";
  ramLbl.textContent = "RAM";
  sparkLegend.append(cpuLbl, ramLbl);
  sparkHead.append(sparkTitle, sparkLegend);

  const sparkCanvas = document.createElement("canvas");
  sparkCanvas.className = "sparkline-canvas";
  sparkCanvas.dataset.node = name;
  sparkBox.append(sparkHead, sparkCanvas);

  const metrics = document.createElement("div");
  metrics.className = "metrics";
  metrics.append(
    createMetricRow("CPU", node.cpu),
    createMetricRow("RAM", node.ram),
    createMetricRow("Disk", node.disk)
  );

  const rawServices = Array.isArray(node.services) ? node.services : [];
  const visibleServices = hideNoise
    ? rawServices.filter((svc) => !NOISE_SERVICE_PATTERN.test(svc))
    : rawServices;
  const hiddenCount = rawServices.length - visibleServices.length;

  const svcHeader = document.createElement("div");
  svcHeader.className = "services-header";
  svcHeader.textContent =
    hiddenCount > 0
      ? `Services (${visibleServices.length} shown · ${hiddenCount} hidden)`
      : `Running Services (${rawServices.length})`;

  const svcWrap = document.createElement("div");
  svcWrap.className = "services";

  if (visibleServices.length === 0) {
    const empty = document.createElement("span");
    empty.className = "empty-services";
    empty.textContent =
      rawServices.length === 0 ? "No service data yet" : "All services hidden by filter";
    svcWrap.appendChild(empty);
  } else {
    for (const svc of visibleServices) {
      const pill = document.createElement("span");
      pill.className = "badge";
      pill.textContent = svc;
      svcWrap.appendChild(pill);
    }
  }

  const footer = document.createElement("div");
  footer.className = "card-footer";

  const seen = document.createElement("span");
  seen.textContent = `${node.last_seen || "—"} (${node.age ?? 0}s ago)`;

  const focusHint = document.createElement("span");
  focusHint.className = "focus-hint";
  focusHint.textContent = selectedNode === name ? "Plotting ↑" : "Click to plot";

  footer.append(seen, focusHint);

  card.append(header, sparkBox, metrics, svcHeader, svcWrap, footer);
  return card;
}

function render() {
  updateSummary(lastData);

  const names = Object.keys(lastData).sort();
  renderNodePills(names);

  if (names.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No nodes reporting yet.";
    gridEl.replaceChildren(empty);
    return;
  }

  const query = searchInputEl.value.trim().toLowerCase();
  const hideNoise = hideNoiseEl.checked;

  const filteredNames = names.filter((name) => {
    if (!query) return true;
    const node = lastData[name];
    const services = Array.isArray(node.services) ? node.services : [];
    return (
      name.toLowerCase().includes(query) ||
      String(node.ip || "").toLowerCase().includes(query) ||
      services.some((svc) => svc.toLowerCase().includes(query))
    );
  });

  if (filteredNames.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No nodes or services match your filter.";
    gridEl.replaceChildren(empty);
    return;
  }

  gridEl.replaceChildren(
    ...filteredNames.map((name) => createNodeCard(name, lastData[name], hideNoise))
  );
  drawAllSparklines();
}

function renderEvents(events) {
  eventCountEl.textContent = String(events.length);

  if (!Array.isArray(events) || events.length === 0) {
    const empty = document.createElement("div");
    empty.className = "events-empty";
    empty.textContent = "No events recorded yet.";
    eventsListEl.replaceChildren(empty);
    return;
  }

  const rows = events.map((ev) => {
    const row = document.createElement("div");
    row.className = "event-row";

    const dot = document.createElement("span");
    const lvl = ["ok", "info", "warn", "error"].includes(ev.level) ? ev.level : "info";
    dot.className = `event-dot level-${lvl}`;

    const timeEl = document.createElement("span");
    timeEl.className = "event-time";
    timeEl.textContent = ev.time_str || "";

    const nodeEl = document.createElement("span");
    nodeEl.className = "event-node";
    nodeEl.textContent = ev.node || "—";

    const msgEl = document.createElement("span");
    msgEl.className = "event-msg";
    msgEl.textContent = ev.message || "";

    row.append(dot, timeEl, nodeEl, msgEl);
    return row;
  });

  eventsListEl.replaceChildren(...rows);
}

async function fetchHistory() {
  try {
    const url = `/api/history/${encodeURIComponent(selectedNode)}?minutes=${selectedMinutes}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    historyPoints = Array.isArray(payload.points) ? payload.points : [];
    drawMainChart();
  } catch (err) {
    console.error("Failed to fetch history:", err);
  }
}

async function fetchEvents() {
  try {
    const res = await fetch("/api/events?limit=30");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const events = await res.json();
    renderEvents(events);
  } catch (err) {
    console.error("Failed to fetch events:", err);
  }
}

async function refresh() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    lastData = await res.json();
    render();

    if (tickCount % 2 === 0) {
      fetchHistory();
      fetchEvents();
    }
    tickCount++;

    liveIndicatorEl.classList.remove("disconnected");
    const now = new Date().toLocaleTimeString([], { hour12: false });
    liveTextEl.textContent = `Live · ${now}`;
  } catch (err) {
    console.error("Failed to fetch status:", err);
    liveIndicatorEl.classList.add("disconnected");
    liveTextEl.textContent = "Disconnected";
  }
}

rangeSelectorEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  const mins = Number(btn.dataset.minutes);
  if (!Number.isFinite(mins)) return;
  selectedMinutes = mins;
  hoverIndex = null;
  chartTooltipEl.classList.add("hidden");
  for (const b of rangeSelectorEl.querySelectorAll(".seg-btn")) {
    b.classList.toggle("active", b === btn);
  }
  renderNodePills(Object.keys(lastData).sort());
  fetchHistory();
});

autoScaleBtnEl.addEventListener("click", () => {
  autoScale = !autoScale;
  autoScaleBtnEl.classList.toggle("active", autoScale);
  drawMainChart();
});

seriesTogglesEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".series-chip");
  if (!btn) return;
  const key = btn.dataset.series;
  if (!(key in visibleSeries)) return;
  visibleSeries[key] = !visibleSeries[key];
  btn.classList.toggle("active", visibleSeries[key]);
  drawMainChart();
});

chartCanvasEl.addEventListener("mousemove", handleChartMouseMove);
chartCanvasEl.addEventListener("mouseleave", () => {
  hoverIndex = null;
  chartTooltipEl.classList.add("hidden");
  drawMainChart();
});

let resizeFrame = null;
window.addEventListener("resize", () => {
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    drawMainChart();
    drawAllSparklines();
  });
});

searchInputEl.addEventListener("input", render);
hideNoiseEl.addEventListener("change", render);

refresh();
setInterval(refresh, POLL_INTERVAL_MS);
