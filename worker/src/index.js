/**
 * Web-App Analytics Tracker Worker (Cloudflare Workers + D1)
 * Lightweight, privacy-friendly visitor & pageview tracking across all hosted web-apps.
 */

const BOT_RE = /bot|crawl|spider|slurp|mediapartners|headless|lighthouse|pagespeed|curl|wget|python-requests|go-http-client|uptime|monitor|pingdom/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const PIXEL_GIF = Uint8Array.from([
  71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 0, 0, 0,
  255, 255, 255, 33, 249, 4, 1, 0, 0, 0, 0, 44, 0, 0, 0, 0,
  1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59,
]);

function getUtcDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  // Use UTC+7 (Vietnam time) for daily buckets so "Today" matches local day
  const vn = new Date(d.getTime() + 7 * 3600000);
  return vn.toISOString().slice(0, 10);
}

function sanitizeSite(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9._/-]/g, "")
    .replace(/\/+$/, "")
    .slice(0, 120);
}

function parseReferrerHost(rawRef, currentHost) {
  if (!rawRef || typeof rawRef !== "string") return "Direct";
  try {
    const u = new URL(rawRef);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (!host || (currentHost && host === currentHost.replace(/^www\./, "").toLowerCase())) {
      return "Direct";
    }
    return host.slice(0, 80);
  } catch {
    return "Direct";
  }
}

function detectDevice(ua) {
  if (!ua) return "Desktop";
  if (/tablet|ipad/i.test(ua)) return "Tablet";
  if (/mobile|android|iphone|ipod|blackberry|iemobile|opera mini/i.test(ua)) return "Mobile";
  return "Desktop";
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function buildTrackerScript(origin) {
  return `(function(){try{var s=document.currentScript;var site=(s&&s.getAttribute('data-site'))||(location.hostname+location.pathname.split('/').slice(0,2).join('/')).replace(/\\/$/,'');if(!site)return;var payload=JSON.stringify({site:site,path:location.pathname,ref:document.referrer||'',host:location.hostname});var url='${origin}/api/hit';if(navigator.sendBeacon){var b=new Blob([payload],{type:'text/plain'});navigator.sendBeacon(url,b);}else{fetch(url,{method:'POST',body:payload,keepalive:true,mode:'cors'}).catch(function(){});}}catch(e){}})();`;
}

async function handleHit(request, env) {
  const url = new URL(request.url);
  const ua = request.headers.get("User-Agent") || "";
  const isTest = url.searchParams.get("test") === "1";

  if (!isTest && BOT_RE.test(ua)) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  let site = "";
  let path = "/";
  let rawRef = "";
  let host = "";

  if (request.method === "POST") {
    try {
      const text = await request.text();
      if (text) {
        const body = JSON.parse(text);
        site = sanitizeSite(body.site);
        path = typeof body.path === "string" ? body.path.slice(0, 120) : "/";
        rawRef = typeof body.ref === "string" ? body.ref : "";
        host = typeof body.host === "string" ? body.host : "";
      }
    } catch {
      // Ignore malformed body
    }
  } else {
    site = sanitizeSite(url.searchParams.get("s") || url.searchParams.get("site") || "");
    path = (url.searchParams.get("p") || "/").slice(0, 120);
    rawRef = url.searchParams.get("r") || request.headers.get("Referer") || "";
    host = url.searchParams.get("h") || "";
  }

  if (!site) {
    return new Response(JSON.stringify({ ok: false, error: "missing site" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const today = getUtcDate(0);
  const nowIso = new Date().toISOString();
  const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
  const country = (request.cf && request.cf.country) ? String(request.cf.country) : "UN";
  const device = detectDevice(ua);
  const referrer = parseReferrerHost(rawRef, host);
  const visitorHash = await sha256Hex(`${site}|${today}|${ip}|${ua}`);

  const visitorInsert = await env.DB.prepare(
    "INSERT OR IGNORE INTO daily_visitors (site, date, visitor_hash) VALUES (?, ?, ?)"
  )
    .bind(site, today, visitorHash)
    .run();

  const isUnique = visitorInsert.meta && visitorInsert.meta.changes > 0 ? 1 : 0;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO daily_stats (site, date, views, uniques)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(site, date) DO UPDATE SET
         views = views + 1,
         uniques = uniques + excluded.uniques`
    ).bind(site, today, isUnique),
    env.DB.prepare(
      `INSERT INTO daily_dimensions (site, date, dim_type, dim_val, count)
       VALUES (?, ?, 'country', ?, 1)
       ON CONFLICT(site, date, dim_type, dim_val) DO UPDATE SET count = count + 1`
    ).bind(site, today, country),
    env.DB.prepare(
      `INSERT INTO daily_dimensions (site, date, dim_type, dim_val, count)
       VALUES (?, ?, 'device', ?, 1)
       ON CONFLICT(site, date, dim_type, dim_val) DO UPDATE SET count = count + 1`
    ).bind(site, today, device),
    env.DB.prepare(
      `INSERT INTO daily_dimensions (site, date, dim_type, dim_val, count)
       VALUES (?, ?, 'referrer', ?, 1)
       ON CONFLICT(site, date, dim_type, dim_val) DO UPDATE SET count = count + 1`
    ).bind(site, today, referrer),
    env.DB.prepare(
      `INSERT INTO site_meta (site, last_seen, last_country, last_referrer, last_path)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(site) DO UPDATE SET
         last_seen = excluded.last_seen,
         last_country = excluded.last_country,
         last_referrer = excluded.last_referrer,
         last_path = excluded.last_path`
    ).bind(site, nowIso, country, referrer, path),
  ]);

  if (url.searchParams.get("pixel") === "1") {
    return new Response(PIXEL_GIF, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "image/gif",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  }

  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function handleStats(request, env) {
  const url = new URL(request.url);
  const daysParam = parseInt(url.searchParams.get("days") || "90", 10);
  const days = Number.isFinite(daysParam) ? Math.min(Math.max(daysParam, 1), 365) : 90;

  const today = getUtcDate(0);
  const sinceDate = getUtcDate(-(days - 1));
  const since14 = getUtcDate(-13);
  const since30 = getUtcDate(-29);

  const [totalsRes, dailyRes, dimsRes, metaRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         site,
         SUM(views) AS total_views,
         SUM(uniques) AS total_uniques,
         SUM(CASE WHEN date = ? THEN views ELSE 0 END) AS today_views,
         SUM(CASE WHEN date = ? THEN uniques ELSE 0 END) AS today_uniques,
         SUM(CASE WHEN date >= ? THEN views ELSE 0 END) AS views_14d,
         SUM(CASE WHEN date >= ? THEN uniques ELSE 0 END) AS uniques_14d,
         SUM(CASE WHEN date >= ? THEN views ELSE 0 END) AS views_30d,
         SUM(CASE WHEN date >= ? THEN uniques ELSE 0 END) AS uniques_30d
       FROM daily_stats
       GROUP BY site`
    ).bind(today, today, since14, since14, since30, since30),
    env.DB.prepare(
      `SELECT site, date, views, uniques
       FROM daily_stats
       WHERE date >= ?
       ORDER BY date ASC`
    ).bind(sinceDate),
    env.DB.prepare(
      `SELECT site, dim_type, dim_val, SUM(count) AS total
       FROM daily_dimensions
       WHERE date >= ?
       GROUP BY site, dim_type, dim_val
       ORDER BY total DESC`
    ).bind(since30),
    env.DB.prepare(`SELECT site, last_seen, last_country, last_referrer, last_path FROM site_meta`),
  ]);

  const metaMap = {};
  for (const row of metaRes.results || []) {
    metaMap[row.site] = row;
  }

  const dimsBySite = {};
  for (const row of dimsRes.results || []) {
    if (!dimsBySite[row.site]) {
      dimsBySite[row.site] = { country: [], device: [], referrer: [] };
    }
    const bucket = dimsBySite[row.site][row.dim_type];
    if (bucket && bucket.length < 10) {
      bucket.push({ name: row.dim_val, count: row.total });
    }
  }

  const dailyBySite = {};
  const globalDailyMap = {};
  for (const row of dailyRes.results || []) {
    if (!dailyBySite[row.site]) dailyBySite[row.site] = [];
    dailyBySite[row.site].push({ date: row.date, views: row.views, uniques: row.uniques });

    if (!globalDailyMap[row.date]) {
      globalDailyMap[row.date] = { date: row.date, views: 0, uniques: 0 };
    }
    globalDailyMap[row.date].views += row.views;
    globalDailyMap[row.date].uniques += row.uniques;
  }

  const sites = {};
  let totalViews = 0;
  let totalUniques = 0;
  let todayViews = 0;
  let todayUniques = 0;

  for (const row of totalsRes.results || []) {
    totalViews += row.total_views || 0;
    totalUniques += row.total_uniques || 0;
    todayViews += row.today_views || 0;
    todayUniques += row.today_uniques || 0;

    const meta = metaMap[row.site] || {};
    sites[row.site] = {
      site: row.site,
      total_views: row.total_views || 0,
      total_uniques: row.total_uniques || 0,
      today_views: row.today_views || 0,
      today_uniques: row.today_uniques || 0,
      views_14d: row.views_14d || 0,
      uniques_14d: row.uniques_14d || 0,
      views_30d: row.views_30d || 0,
      uniques_30d: row.uniques_30d || 0,
      last_seen: meta.last_seen || null,
      last_country: meta.last_country || null,
      last_referrer: meta.last_referrer || null,
      daily: dailyBySite[row.site] || [],
      dimensions: dimsBySite[row.site] || { country: [], device: [], referrer: [] },
    };
  }

  const globalDaily = Object.values(globalDailyMap).sort((a, b) => a.date.localeCompare(b.date));

  return new Response(
    JSON.stringify({
      ok: true,
      generated_at: new Date().toISOString(),
      today,
      summary: {
        total_views: totalViews,
        total_uniques: totalUniques,
        today_views: todayViews,
        today_uniques: todayUniques,
        tracked_sites: Object.keys(sites).length,
      },
      global_daily: globalDaily,
      sites,
    }),
    {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/t.js") {
      return new Response(buildTrackerScript(url.origin), {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    if (url.pathname === "/api/hit") {
      return handleHit(request, env);
    }

    if (url.pathname === "/api/stats") {
      return handleStats(request, env);
    }

    if (url.pathname === "/api/health" || url.pathname === "/") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "webapp-tracker",
          time: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
  },
};
