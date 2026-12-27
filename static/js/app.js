async function refresh() {
  const grid = document.getElementById("grid");

  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const names = Object.keys(data).sort();

    if (!names.length) {
      grid.textContent = "No nodes reporting yet.";
      return;
    }

    grid.innerHTML = "";
    for (const name of names) {
      grid.appendChild(createNodeCard(name, data[name]));
    }
  } catch (err) {
    console.error("Gagal ambil status:", err);
  }
}

function createNodeCard(name, node) {
  const card = document.createElement("div");
  card.className = "card" + (node.online ? "" : " offline");

  const title = document.createElement("h3");
  title.textContent = name;

  const status = document.createElement("p");
  status.textContent = "Status: ";
  const statusBadge = document.createElement("span");
  statusBadge.className = node.online ? "up" : "down";
  statusBadge.textContent = node.online ? "ONLINE" : "OFFLINE";
  status.appendChild(statusBadge);

  const metrics = document.createElement("p");
  metrics.textContent = `CPU: ${node.cpu}% | RAM: ${node.ram}% | Disk: ${node.disk}%`;

  const serviceList = Array.isArray(node.services) ? node.services : [];
  const svcLabel = document.createElement("p");
  svcLabel.className = "services-label";
  svcLabel.textContent = `Running Services (${serviceList.length}):`;

  const svcWrap = document.createElement("div");
  svcWrap.className = "services";
  if (serviceList.length === 0) {
    const empty = document.createElement("span");
    empty.className = "empty";
    empty.textContent = "No service data yet";
    svcWrap.appendChild(empty);
  } else {
    for (const svc of serviceList) {
      const pill = document.createElement("span");
      pill.className = "badge";
      pill.textContent = svc;
      svcWrap.appendChild(pill);
    }
  }

  const seen = document.createElement("small");
  seen.textContent = `IP: ${node.ip} | Last seen: ${node.last_seen} (${node.age}s ago)`;

  card.append(title, status, metrics, svcLabel, svcWrap, seen);
  return card;
}

refresh();
setInterval(refresh, 2000);
