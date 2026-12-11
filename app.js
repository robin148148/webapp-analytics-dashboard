const DEFAULT_WORKER_URL = "https://webapp-tracker.sunnyrobin148.workers.dev";

const state = {
  ghData: null,
  workerData: null,
  workerUrl: DEFAULT_WORKER_URL,
  account: "all",
  metric: "combined",
  range: "14",
  typeFilter: "all",
  search: "",
  sortBy: "clones_all",
  mainChart: null,
  drawerChart: null,
};

const fmt = new Intl.NumberFormat("vi-VN");

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2200);
}

function formatTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatRelDate(iso) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} giờ trước`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} ngày trước`;
  return new Date(iso).toLocaleDateString("vi-VN");
}

function getSnippet(siteId) {
  const clean = (siteId || "").trim();
  if (clean) {
    return `<script defer src="${state.workerUrl}/t.js" data-site="${clean}"><\/script>`;
  }
  return `<script defer src="${state.workerUrl}/t.js"><\/script>`;
}

function getWorkerSite(siteKey) {
  if (!state.workerData || !state.workerData.sites) return null;
  return state.workerData.sites[siteKey.toLowerCase()] || null;
}

async function loadAllData() {
  const statusEl = document.getElementById("workerStatus");
  try {
    const ghResp = await fetch(`data/latest.json?t=${Date.now()}`);
    if (ghResp.ok) {
      state.ghData = await ghResp.json();
      if (state.ghData.worker_url) {
        state.workerUrl = state.ghData.worker_url;
      }
      document.getElementById("lastSyncText").textContent =
        `GitHub sync: ${formatTime(state.ghData.generated_at)}`;
    }
  } catch (e) {
    console.error("Failed loading data/latest.json", e);
  }

  try {
    const wResp = await fetch(`${state.workerUrl}/api/stats?days=365&t=${Date.now()}`);
    if (wResp.ok) {
      state.workerData = await wResp.json();
      statusEl.className = "status-pill";
      statusEl.innerHTML = `<span class="pulse-dot"></span> Live Worker • ${state.workerData.summary.tracked_sites} sites`;
    } else {
      throw new Error("HTTP " + wResp.status);
    }
  } catch (e) {
    statusEl.className = "status-pill offline";
    statusEl.innerHTML = `<span class="pulse-dot"></span> Worker tạm gián đoạn`;
  }

  renderAll();
}

function getFilteredRepos() {
  const repos = (state.ghData && state.ghData.repos) || [];
  return repos.filter((r) => {
    if (state.account !== "all" && r.owner !== state.account) return false;
    return true;
  });
}

function renderKPIs(repos) {
  let webViews = 0;
  let webToday = 0;
  let webUniques = 0;
  let clonesAll = 0;
  let clones14 = 0;
  let clonesUniques = 0;
  let viewsAll = 0;
  let views14 = 0;
  let viewsUniques = 0;
  let liveCount = 0;
  let onlineCount = 0;
  let trackedCount = 0;
  let stars = 0;
  let forks = 0;

  const knownKeys = new Set();

  for (const r of repos) {
    knownKeys.add(r.id);
    const ws = getWorkerSite(r.id);
    if (ws) {
      webViews += ws.total_views || 0;
      webToday += ws.today_views || 0;
      webUniques += ws.total_uniques || 0;
    }
    clonesAll += r.traffic.clones_all_time || 0;
    clones14 += r.traffic.clones_14d || 0;
    clonesUniques += r.traffic.clones_uniques_14d || 0;
    viewsAll += r.traffic.views_all_time || 0;
    views14 += r.traffic.views_14d || 0;
    viewsUniques += r.traffic.views_uniques_14d || 0;
    if (r.live_url) liveCount++;
    if (r.live_status && r.live_status.online) onlineCount++;
    if ((r.live_status && r.live_status.has_tracker) || ws) trackedCount++;
    stars += r.stars || 0;
    forks += r.forks || 0;
  }

  // Include external sites when viewing "all"
  if (state.account === "all" && state.workerData && state.workerData.sites) {
    for (const [key, ws] of Object.entries(state.workerData.sites)) {
      if (!knownKeys.has(key)) {
        webViews += ws.total_views || 0;
        webToday += ws.today_views || 0;
        webUniques += ws.total_uniques || 0;
      }
    }
  }

  document.getElementById("kpiWebViews").textContent = fmt.format(webViews);
  document.getElementById("kpiWebToday").textContent = fmt.format(webToday);
  document.getElementById("kpiWebUniques").textContent = fmt.format(webUniques);

  document.getElementById("kpiClonesTotal").textContent = fmt.format(clonesAll);
  document.getElementById("kpiClones14").textContent = fmt.format(clones14);
  document.getElementById("kpiClonesUniques").textContent = fmt.format(clonesUniques);

  document.getElementById("kpiViewsTotal").textContent = fmt.format(viewsAll);
  document.getElementById("kpiViews14").textContent = fmt.format(views14);
  document.getElementById("kpiViewsUniques").textContent = fmt.format(viewsUniques);

  document.getElementById("kpiOnline").textContent = `${onlineCount} / ${liveCount}`;
  document.getElementById("kpiTrackerBadge").textContent = `${trackedCount} đã gắn`;
  document.getElementById("kpiTotalRepos").textContent = fmt.format(repos.length);
  document.getElementById("kpiStars").textContent = fmt.format(stars);
  document.getElementById("kpiForks").textContent = fmt.format(forks);
}

function buildDateRange(daysCount, allDatesSet) {
  if (daysCount === "all") {
    return Array.from(allDatesSet).sort();
  }
  const n = parseInt(daysCount, 10) || 14;
  const arr = [];
  const nowVn = Date.now() + 7 * 3600000;
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(nowVn - i * 86400000).toISOString().slice(0, 10);
    arr.push(d);
  }
  return arr;
}

function renderMainChart(repos) {
  const dailyMap = {};
  const allDates = new Set();

  const knownKeys = new Set();
  for (const r of repos) {
    knownKeys.add(r.id);
    for (const d of r.traffic.daily || []) {
      allDates.add(d.date);
      if (!dailyMap[d.date]) {
        dailyMap[d.date] = { web: 0, clones: 0, ghViews: 0 };
      }
      dailyMap[d.date].clones += d.clones || 0;
      dailyMap[d.date].ghViews += d.views || 0;
    }
    const ws = getWorkerSite(r.id);
    if (ws && ws.daily) {
      for (const d of ws.daily) {
        allDates.add(d.date);
        if (!dailyMap[d.date]) {
          dailyMap[d.date] = { web: 0, clones: 0, ghViews: 0 };
        }
        dailyMap[d.date].web += d.views || 0;
      }
    }
  }

  if (state.account === "all" && state.workerData && state.workerData.sites) {
    for (const [key, ws] of Object.entries(state.workerData.sites)) {
      if (!knownKeys.has(key) && ws.daily) {
        for (const d of ws.daily) {
          allDates.add(d.date);
          if (!dailyMap[d.date]) {
            dailyMap[d.date] = { web: 0, clones: 0, ghViews: 0 };
          }
          dailyMap[d.date].web += d.views || 0;
        }
      }
    }
  }

  const dates = buildDateRange(state.range, allDates);
  const labels = dates.map((d) => d.slice(5));
  const webSeries = dates.map((d) => (dailyMap[d] ? dailyMap[d].web : 0));
  const cloneSeries = dates.map((d) => (dailyMap[d] ? dailyMap[d].clones : 0));
  const viewSeries = dates.map((d) => (dailyMap[d] ? dailyMap[d].ghViews : 0));

  const datasets = [];
  if (state.metric === "combined" || state.metric === "web_views") {
    datasets.push({
      label: "Web-App Visits (Live)",
      data: webSeries,
      borderColor: "#10b981",
      backgroundColor: "rgba(16, 185, 129, 0.16)",
      fill: true,
      tension: 0.3,
      borderWidth: 2.2,
      pointRadius: 3,
    });
  }
  if (state.metric === "combined" || state.metric === "clones") {
    datasets.push({
      label: "GitHub Clones",
      data: cloneSeries,
      borderColor: "#38bdf8",
      backgroundColor: "rgba(56, 189, 248, 0.14)",
      fill: state.metric !== "combined",
      tension: 0.3,
      borderWidth: 2.2,
      pointRadius: 3,
    });
  }
  if (state.metric === "combined" || state.metric === "gh_views") {
    datasets.push({
      label: "GitHub Views",
      data: viewSeries,
      borderColor: "#a78bfa",
      backgroundColor: "rgba(167, 139, 250, 0.14)",
      fill: state.metric !== "combined",
      tension: 0.3,
      borderWidth: 2.2,
      pointRadius: 3,
    });
  }

  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const gridColor = isLight ? "rgba(15,23,42,0.08)" : "rgba(148,163,184,0.12)";
  const tickColor = isLight ? "#475569" : "#94a3b8";

  if (state.mainChart) state.mainChart.destroy();
  const ctx = document.getElementById("trendChart").getContext("2d");
  state.mainChart = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: { color: tickColor, usePointStyle: true, boxWidth: 8 },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor } },
        y: {
          beginAtZero: true,
          grid: { color: gridColor },
          ticks: { color: tickColor, precision: 0 },
        },
      },
    },
  });
}

function renderTable(repos) {
  const q = state.search.trim().toLowerCase();
  let list = repos.filter((r) => {
    const ws = getWorkerSite(r.id);
    const hasTracker = Boolean((r.live_status && r.live_status.has_tracker) || ws);
    if (state.typeFilter === "live" && !r.live_url) return false;
    if (state.typeFilter === "tracked" && !hasTracker) return false;
    if (q) {
      const hay = `${r.full_name} ${r.description || ""} ${r.live_url || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    const wa = getWorkerSite(a.id);
    const wb = getWorkerSite(b.id);
    if (state.sortBy === "web_views") {
      return ((wb && wb.total_views) || 0) - ((wa && wa.total_views) || 0) ||
        b.traffic.clones_all_time - a.traffic.clones_all_time;
    }
    if (state.sortBy === "clones_all") {
      return b.traffic.clones_all_time - a.traffic.clones_all_time ||
        ((wb && wb.total_views) || 0) - ((wa && wa.total_views) || 0);
    }
    if (state.sortBy === "gh_views_all") {
      return b.traffic.views_all_time - a.traffic.views_all_time;
    }
    if (state.sortBy === "updated") {
      return new Date(b.pushed_at || 0) - new Date(a.pushed_at || 0);
    }
    return a.name.localeCompare(b.name);
  });

  const tbody = document.getElementById("repoTableBody");
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">Không có kết quả phù hợp</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((r) => {
      const ws = getWorkerSite(r.id);
      const webTotal = ws ? ws.total_views : 0;
      const webToday = ws ? ws.today_views : 0;
      const webUniques = ws ? ws.total_uniques : 0;
      const hasTracker = Boolean((r.live_status && r.live_status.has_tracker) || ws);
      const ownerBadge = r.owner === "robin148148" ? "badge-robin" : "badge-lee";

      let statusHtml = `<span class="badge badge-muted">Chỉ Repo</span>`;
      if (r.live_url) {
        if (r.live_status && r.live_status.online) {
          statusHtml = `<span class="badge badge-ok">● Online${r.live_status.latency_ms ? ` · ${r.live_status.latency_ms}ms` : ""}</span>`;
        } else {
          statusHtml = `<span class="badge badge-off">● Offline</span>`;
        }
      }

      const trackerBadge = hasTracker
        ? `<span class="badge badge-ok">Đã gắn</span>`
        : r.live_url
        ? `<span class="badge badge-warn">Chưa gắn</span>`
        : "";

      return `
        <tr data-repo-id="${r.id}">
          <td>
            <div class="app-name">
              <span>${r.name}</span>
              <span class="badge ${ownerBadge}">${r.owner}</span>
            </div>
            <div class="app-meta">
              <span>${r.language || "HTML"}</span>
              <span>· Cập nhật ${formatRelDate(r.pushed_at)}</span>
            </div>
          </td>
          <td>
            <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">
              ${statusHtml}
              ${trackerBadge}
            </div>
          </td>
          <td class="num">
            <div class="metric-main mono" style="color:${webTotal > 0 ? "var(--emerald)" : "var(--text-muted)"}">${fmt.format(webTotal)}</div>
            <div class="metric-sub mono">Hôm nay: ${fmt.format(webToday)} · U: ${fmt.format(webUniques)}</div>
          </td>
          <td class="num">
            <div class="metric-main mono" style="color:${r.traffic.clones_all_time > 0 ? "var(--sky)" : "var(--text-muted)"}">${fmt.format(r.traffic.clones_all_time)}</div>
            <div class="metric-sub mono">14d: ${fmt.format(r.traffic.clones_14d)} (U: ${fmt.format(r.traffic.clones_uniques_14d)})</div>
          </td>
          <td class="num">
            <div class="metric-main mono" style="color:${r.traffic.views_all_time > 0 ? "var(--violet)" : "var(--text-muted)"}">${fmt.format(r.traffic.views_all_time)}</div>
            <div class="metric-sub mono">14d: ${fmt.format(r.traffic.views_14d)} (U: ${fmt.format(r.traffic.views_uniques_14d)})</div>
          </td>
          <td class="num mono">
            ${fmt.format(r.stars)} / ${fmt.format(r.forks)}
          </td>
          <td class="num" onclick="event.stopPropagation()">
            <div class="quick-links">
              ${r.live_url ? `<a class="icon-link" href="${r.live_url}" target="_blank" rel="noopener">App ↗</a>` : ""}
              <a class="icon-link" href="${r.repo_url}" target="_blank" rel="noopener">GitHub</a>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("tr[data-repo-id]").forEach((tr) => {
    tr.addEventListener("click", () => {
      const id = tr.getAttribute("data-repo-id");
      const repo = repos.find((x) => x.id === id);
      if (repo) openDrawer(repo);
    });
  });
}

function renderExternalSites() {
  const section = document.getElementById("externalSection");
  const tbody = document.getElementById("externalTableBody");
  if (!state.workerData || !state.workerData.sites) {
    section.style.display = "none";
    return;
  }

  const ghIds = new Set(((state.ghData && state.ghData.repos) || []).map((r) => r.id));
  const externals = Object.values(state.workerData.sites).filter((s) => !ghIds.has(s.site));

  if (!externals.length) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  tbody.innerHTML = externals
    .sort((a, b) => (b.total_views || 0) - (a.total_views || 0))
    .map(
      (s) => `
      <tr>
        <td><strong>${s.site}</strong></td>
        <td class="num mono" style="color:var(--emerald); font-weight:700;">${fmt.format(s.total_views || 0)}</td>
        <td class="num mono">${fmt.format(s.today_views || 0)}</td>
        <td class="num mono">${fmt.format(s.total_uniques || 0)}</td>
        <td class="num mono">${s.last_country || "—"}</td>
        <td class="num">${formatRelDate(s.last_seen)}</td>
      </tr>
    `
    )
    .join("");
}

function openDrawer(repo) {
  const ws = getWorkerSite(repo.id);
  document.getElementById("drawerTitle").textContent = repo.full_name;
  document.getElementById("drawerSub").textContent = repo.description || "Không có mô tả";

  const links = [];
  if (repo.live_url) {
    links.push(`<a class="btn btn-primary" href="${repo.live_url}" target="_blank" rel="noopener">Mở Web-App ↗</a>`);
  }
  links.push(`<a class="btn" href="${repo.repo_url}" target="_blank" rel="noopener">Xem Repo GitHub</a>`);
  links.push(`<a class="btn" href="${repo.repo_url}/graphs/traffic" target="_blank" rel="noopener">GitHub Insights</a>`);
  document.getElementById("drawerLinks").innerHTML = links.join("");

  document.getElementById("dWebViews").textContent = fmt.format(ws ? ws.total_views : 0);
  document.getElementById("dWebSub").textContent =
    `Hôm nay: ${fmt.format(ws ? ws.today_views : 0)} · Unique: ${fmt.format(ws ? ws.total_uniques : 0)}`;

  document.getElementById("dClones").textContent = fmt.format(repo.traffic.clones_all_time);
  document.getElementById("dClonesSub").textContent =
    `14d: ${fmt.format(repo.traffic.clones_14d)} · Unique: ${fmt.format(repo.traffic.clones_uniques_14d)}`;

  document.getElementById("dViews").textContent = fmt.format(repo.traffic.views_all_time);
  document.getElementById("dViewsSub").textContent =
    `14d: ${fmt.format(repo.traffic.views_14d)} · Unique: ${fmt.format(repo.traffic.views_uniques_14d)}`;

  // Chart
  const map = {};
  const allDates = new Set();
  for (const d of repo.traffic.daily || []) {
    allDates.add(d.date);
    map[d.date] = { web: 0, clones: d.clones || 0, views: d.views || 0 };
  }
  if (ws && ws.daily) {
    for (const d of ws.daily) {
      allDates.add(d.date);
      if (!map[d.date]) map[d.date] = { web: 0, clones: 0, views: 0 };
      map[d.date].web = d.views || 0;
    }
  }
  const dates = Array.from(allDates).sort().slice(-30);
  if (state.drawerChart) state.drawerChart.destroy();
  const ctx = document.getElementById("drawerChart").getContext("2d");
  state.drawerChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: dates.map((d) => d.slice(5)),
      datasets: [
        { label: "Web-App Visits", data: dates.map((d) => map[d].web), backgroundColor: "#10b981" },
        { label: "GH Clones", data: dates.map((d) => map[d].clones), backgroundColor: "#38bdf8" },
        { label: "GH Views", data: dates.map((d) => map[d].views), backgroundColor: "#a78bfa" },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { grid: { display: false }, ticks: { color: "#94a3b8" } },
        y: { beginAtZero: true, ticks: { color: "#94a3b8", precision: 0 } },
      },
      plugins: { legend: { labels: { color: "#94a3b8", boxWidth: 10 } } },
    },
  });

  // Dimensions
  const renderList = (title, items) => {
    if (!items || !items.length) {
      return `<div class="dim-card"><h4>${title}</h4><div class="panel-sub">Chưa có dữ liệu</div></div>`;
    }
    return `
      <div class="dim-card">
        <h4>${title}</h4>
        ${items
          .slice(0, 6)
          .map((i) => `<div class="dim-row"><span>${i.name || i.referrer}</span><strong class="mono">${fmt.format(i.count)}</strong></div>`)
          .join("")}
      </div>
    `;
  };

  const dims = (ws && ws.dimensions) || { country: [], device: [], referrer: [] };
  document.getElementById("drawerDims").innerHTML =
    renderList("Quốc gia (Web-App 30d)", dims.country) +
    renderList("Thiết bị (Web-App 30d)", dims.device) +
    renderList("Nguồn tới Web-App (30d)", dims.referrer) +
    renderList("Nguồn tới GitHub Repo (14d)", repo.traffic.referrers);

  const snippet = getSnippet(repo.id);
  document.getElementById("drawerSnippet").textContent = snippet;
  document.getElementById("btnCopyDrawerSnippet").onclick = () => {
    navigator.clipboard.writeText(snippet);
    showToast("Đã sao chép mã tracking!");
  };

  document.getElementById("detailBackdrop").classList.add("open");
}

function renderAll() {
  const repos = getFilteredRepos();
  renderKPIs(repos);
  renderMainChart(repos);
  renderTable(repos);
  renderExternalSites();
}

// Event Wiring
document.getElementById("accountPills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-btn");
  if (!btn) return;
  document.querySelectorAll("#accountPills .pill-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  state.account = btn.dataset.account;
  renderAll();
});

document.getElementById("metricPills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-btn");
  if (!btn) return;
  document.querySelectorAll("#metricPills .pill-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  state.metric = btn.dataset.metric;
  renderMainChart(getFilteredRepos());
});

document.getElementById("rangePills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-btn");
  if (!btn) return;
  document.querySelectorAll("#rangePills .pill-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  state.range = btn.dataset.range;
  renderMainChart(getFilteredRepos());
});

document.getElementById("typePills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-btn");
  if (!btn) return;
  document.querySelectorAll("#typePills .pill-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  state.typeFilter = btn.dataset.type;
  renderTable(getFilteredRepos());
});

document.getElementById("searchInput").addEventListener("input", (e) => {
  state.search = e.target.value;
  renderTable(getFilteredRepos());
});

document.getElementById("sortSelect").addEventListener("change", (e) => {
  state.sortBy = e.target.value;
  renderTable(getFilteredRepos());
});

document.getElementById("btnRefresh").addEventListener("click", () => {
  loadAllData();
  showToast("Đã làm mới dữ liệu Live!");
});

document.getElementById("btnCloseDrawer").addEventListener("click", () => {
  document.getElementById("detailBackdrop").classList.remove("open");
});
document.getElementById("detailBackdrop").addEventListener("click", (e) => {
  if (e.target.id === "detailBackdrop") e.target.classList.remove("open");
});

// Embed modal
function updateCustomSnippet() {
  const val = document.getElementById("customSiteInput").value;
  document.getElementById("customSnippetPreview").textContent = getSnippet(val);
}
document.getElementById("btnEmbed").addEventListener("click", () => {
  updateCustomSnippet();
  document.getElementById("embedBackdrop").classList.add("open");
});
document.getElementById("customSiteInput").addEventListener("input", updateCustomSnippet);
document.getElementById("btnCopyCustomSnippet").addEventListener("click", () => {
  navigator.clipboard.writeText(document.getElementById("customSnippetPreview").textContent);
  showToast("Đã sao chép mã gắn Web-App!");
});
document.getElementById("btnCloseEmbed").addEventListener("click", () => {
  document.getElementById("embedBackdrop").classList.remove("open");
});
document.getElementById("embedBackdrop").addEventListener("click", (e) => {
  if (e.target.id === "embedBackdrop") e.target.classList.remove("open");
});

// Theme toggle
const savedTheme = localStorage.getItem("wa_theme") || "dark";
document.documentElement.setAttribute("data-theme", savedTheme);
document.getElementById("btnTheme").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("wa_theme", next);
  renderMainChart(getFilteredRepos());
});

loadAllData();
