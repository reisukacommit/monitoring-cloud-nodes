const POLL_INTERVAL_MS = 2000;
const NOISE_SERVICE_PATTERN = /^(console-getty|container-getty|getty@|user@)/;

let lastData = {};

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
  card.className = "card" + (node.online ? "" : " offline");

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
    empty.textContent = rawServices.length === 0 ? "No service data yet" : "All services hidden by filter";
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
  seen.textContent = `Last seen: ${node.last_seen || "—"}`;

  const age = document.createElement("span");
  age.textContent = node.age !== undefined ? `${node.age}s ago` : "";

  footer.append(seen, age);

  card.append(header, metrics, svcHeader, svcWrap, footer);
  return card;
}

function render() {
  updateSummary(lastData);

  const names = Object.keys(lastData).sort();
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

  gridEl.replaceChildren(...filteredNames.map((name) => createNodeCard(name, lastData[name], hideNoise)));
}

async function refresh() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    lastData = await res.json();
    render();

    liveIndicatorEl.classList.remove("disconnected");
    const now = new Date().toLocaleTimeString([], { hour12: false });
    liveTextEl.textContent = `Live · ${now}`;
  } catch (err) {
    console.error("Failed to fetch status:", err);
    liveIndicatorEl.classList.add("disconnected");
    liveTextEl.textContent = "Disconnected";
  }
}

searchInputEl.addEventListener("input", render);
hideNoiseEl.addEventListener("change", render);

refresh();
setInterval(refresh, POLL_INTERVAL_MS);
