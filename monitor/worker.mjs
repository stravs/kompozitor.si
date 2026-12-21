import { createRemoteJWKSet, jwtVerify } from "jose";
import { syncSearch } from "./search-console.mjs";
import { searchWindow } from "./combined.mjs";
import { notify } from "./alerts.mjs";
import { day, analytics, deliveries, update } from "./model.mjs";

const api = "https://api.cloudflare.com/client/v4";
async function json(url, options = {}) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    ...options,
  });
  if (!res.ok) throw Error(`Provider returned ${res.status}`);
  return res.json();
}
async function discover(headers) {
  const zones = [];
  for (let page = 1; ; page++) {
    const data = await json(
      `${api}/zones?status=active&per_page=50&page=${page}`,
      { headers },
    );
    if (!data.success) throw Error("Zone discovery failed");
    zones.push(...data.result);
    if (page >= data.result_info.total_pages) return zones;
  }
}
async function probe(name) {
  const start = Date.now();
  try {
    const res = await fetch(`https://${name}/`, {
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });
    await res.body?.cancel();
    return {
      online: res.ok,
      ms: Date.now() - start,
      reason: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch {
    return {
      online: false,
      ms: null,
      reason: "Connection failed or timed out",
    };
  }
}
// Some RDAP servers reject requests without a User-Agent; Workers send none.
const agent = { headers: { "User-Agent": "kompozitor-monitor" } };
// Ask each registry directly, found through IANA's RDAP bootstrap list.
let registries;
function registry(name, now) {
  if (!registries || now - registries.at >= day) {
    const servers = json("https://data.iana.org/rdap/dns.json", agent).then(
      (data) =>
        new Map(
          data.services.flatMap(([tlds, urls]) => {
            const url = urls.find((u) => u.startsWith("https://"));
            return url
              ? tlds.map((tld) => [tld, url.endsWith("/") ? url : url + "/"])
              : [];
          }),
        ),
    );
    servers.catch(() => {
      if (registries?.servers === servers) registries = null;
    });
    registries = { at: now, servers };
  }
  return registries.servers.then((m) => m.get(name.split(".").pop()));
}
async function expiry(name, now) {
  const base = await registry(name, now);
  if (!base) throw Error("No RDAP server");
  const data = await json(base + "domain/" + name, agent);
  const date = Date.parse(
    data.events.find((e) => e.eventAction === "expiration")?.eventDate,
  );
  if (!Number.isFinite(date)) throw Error("No expiry");
  return date;
}
const hourMs = 3600000;
async function metrics(headers, hour, query, scope) {
  const variables = {
    ...scope,
    hour: new Date(hour * hourMs).toISOString().replace(".000Z", "Z"),
  };
  const data = await json(api + "/graphql", {
    headers,
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  if (data.errors?.length) throw Error("Analytics unavailable");
  return data.data.viewer;
}

async function webAnalytics(headers, hour, account, sites, hours = 1) {
  if (!account) throw Error("Missing Cloudflare account");
  const hosts = sites
    .filter((z) => z.account?.id === account)
    .flatMap((z) => [z.name, "www." + z.name]);
  const range = hours > 1;
  const query = `query($account:string!, $hosts:[string!]!, $hour:Time!${range ? ", $start:Time!" : ""}) {
    viewer { accounts(filter:{accountTag:$account}) {
      rows:rumPageloadEventsAdaptiveGroups(limit:10000, filter:{
        ${range ? "datetimeHour_geq:$start, datetimeHour_leq:$hour" : "datetimeHour:$hour"}, requestHost_in:$hosts, bot:0
      }) { dimensions { requestHost datetimeHour } avg { sampleInterval } sum { visits } count }
    } }
  }`;
  const scope = { account, hosts };
  if (range)
    scope.start = new Date((hour + 1 - hours) * hourMs)
      .toISOString()
      .replace(".000Z", "Z");
  const { accounts } = await metrics(headers, hour, query, scope);
  return accounts[0].rows;
}

function verify(rows, hour, interval, hours = 1) {
  if (!Array.isArray(rows) || rows.length >= 10000)
    throw Error("Incomplete analytics");
  for (const row of rows) {
    const time = Date.parse(row.dimensions.datetimeHour) / hourMs;
    if (
      interval(row) !== 1 ||
      !Number.isInteger(time) ||
      time > hour ||
      time <= hour - hours ||
      !Number.isSafeInteger(row.count) ||
      row.count < 0
    )
      throw Error("Invalid or sampled analytics");
  }
}

function trafficSeries(name, rows, hour, hours) {
  const matches = rows.filter(
    ({ dimensions: d }) =>
      d.requestHost === name || d.requestHost === "www." + name,
  );
  if (rows.length >= 10000) throw Error("Truncated traffic");
  verify(matches, hour, (r) => r.avg?.sampleInterval, hours);
  const start = hour + 1 - hours;
  const step = hours === 168 ? 24 : 1;
  const bins = Array.from({ length: hours / step }, (_, i) => ({
    hour: start + i * step,
    visits: 0,
    views: 0,
  }));
  for (const row of matches) {
    if (!Number.isSafeInteger(row.sum.visits) || row.sum.visits < 0)
      throw Error("Invalid visits");
    const index = Date.parse(row.dimensions.datetimeHour) / hourMs - start;
    const bin = bins[Math.floor(index / step)];
    bin.visits += row.sum.visits;
    bin.views += row.count;
  }
  return bins;
}

async function mailEvents(headers, zone, hour, hours = 1) {
  const scope = { zone };
  if (hours > 1)
    scope.start = new Date((hour + 1 - hours) * hourMs)
      .toISOString()
      .replace(".000Z", "Z");
  const time =
    hours > 1
      ? "datetimeHour_geq:$start, datetimeHour_leq:$hour"
      : "datetimeHour:$hour";
  const { zones } = await metrics(
    headers,
    hour,
    `query($zone:string!, $hour:Time!${hours > 1 ? ", $start:Time!" : ""}) {
      viewer { zones(filter:{zoneTag:$zone}) {
        rows:emailSendingAdaptiveGroups(limit:10000,filter:{
          ${time},eventType_in:["newEmail","newEmailSending"],isNDR:0,isLastEvent:1
        }) { dimensions { datetimeHour status sampleInterval } count }
        routing:emailRoutingAdaptiveGroups(limit:10000,filter:{
          ${time},eventType:"newEmail",isNDR:0,isLastEvent:1
        }) { dimensions { datetimeHour status sampleInterval } count }
      } }
    }`,
    scope,
  );
  const { rows, routing } = zones[0];
  verify(rows, hour, (r) => r.dimensions.sampleInterval, hours);
  verify(routing, hour, (r) => r.dimensions.sampleInterval, hours);
  return [...rows, ...routing];
}

async function liveMail(site, history, headers, zone, hour) {
  // Reuse a verified longer window. If sampled, try the shorter window separately.
  let events;
  for (const [hours, range] of [
    [672, site.ranges["28d"]],
    [168, site.ranges["7d"]],
    [24, site],
  ]) {
    const start = hour + 1 - hours;
    if (!events) {
      events = await mailEvents(headers, zone, hour, hours).catch(() => null);
      // Sampling can hide every event. Distrust an empty result if mail was stored.
      if (
        !events?.length &&
        history?.some((r) => r.hour >= start && r.mail?.sent > 0)
      )
        events = null;
    }
    if (!events) continue;
    const step = hours === 24 ? 1 : 24;
    const hourly = Array.from({ length: hours / step }, (_, i) => ({
      hour: start + i * step,
      count: 0,
    }));
    events = events.filter(
      (row) => Date.parse(row.dimensions.datetimeHour) >= start * hourMs,
    );
    for (const row of events) {
      const offset = Date.parse(row.dimensions.datetimeHour) / hourMs - start;
      hourly[Math.floor(offset / step)].count += row.count;
    }
    range.mail = { ...deliveries(events), hourly };
    range.liveMail = true;
  }
}

// Live results are response-only and never seed hourly history.
const providers = {
  OpenAI: {
    bots: ["GPTBot", "ChatGPT-User", "OAI-SearchBot"],
    refs: ["chatgpt.com", "chat.openai.com"],
  },
  Anthropic: {
    bots: ["ClaudeBot", "Claude-User", "Claude-SearchBot"],
    refs: ["claude.ai"],
  },
  Perplexity: {
    bots: ["PerplexityBot", "Perplexity-User"],
    refs: ["perplexity.ai", "www.perplexity.ai"],
  },
  Gemini: { bots: [], refs: ["gemini.google.com"] },
};

function aiCount(rows, matches, value) {
  if (!rows || rows.length >= 10000) return null;
  let total = 0;
  for (const row of rows) {
    if (!matches(row.dimensions)) continue;
    const n = value(row);
    if (row.avg?.sampleInterval !== 1 || !Number.isSafeInteger(n) || n < 0)
      return null;
    total += n;
  }
  return total;
}

async function detailScope(env, name, period) {
  const hours = { "24h": 24, "7d": 168, "28d": 672 }[period];
  if (!Number.isInteger(hours) || !name) return null;
  const headers = {
    Authorization: `Bearer ${env.CF_READ_TOKEN}`,
    "Content-Type": "application/json",
  };
  const zones = await discover(headers);
  const zone =
    zones.find((z) => z.name === name) ??
    (env.SUBDOMAINS?.includes(name) &&
      zones.find((z) => name.endsWith("." + z.name)));
  if (!zone) return null;
  const hour = Math.floor(Date.now() / hourMs) - 1;
  const scope = {
    hosts: [name, "www." + name],
    start: new Date((hour + 1 - hours) * hourMs)
      .toISOString()
      .replace(".000Z", "Z"),
  };
  return { headers, hour, zone, scope };
}

const vitalKeys = ["lcp", "inp", "cls", "ttfb", "fcp"];

function breakdown(rows, key) {
  if (!Array.isArray(rows) || rows.length >= 10000) return null;
  const totals = new Map();
  for (const row of rows) {
    const pages = key === "requestPath";
    const n = pages ? row.count : row.sum?.visits;
    if (row.avg?.sampleInterval !== 1 || !Number.isSafeInteger(n) || n < 0)
      return null;
    if (!n) continue;
    let label = row.dimensions?.[key];
    if (pages) label = label?.split(/[?#]/)[0];
    label ||= key === "refererHost" ? "Direct or unknown" : "Unknown";
    totals.set(label, (totals.get(label) ?? 0) + n);
  }
  return [...totals].sort((a, b) => b[1] - a[1]);
}

async function savedGoogle(db, zone, name, period) {
  const id = zone.name === name ? zone.id : `${zone.id}:${name}`;
  const raw = await db
    .prepare("SELECT snapshot FROM sites WHERE id=?")
    .bind(id)
    .first("snapshot");
  if (!raw) return null;
  const site = JSON.parse(raw);
  const report = site.search?.[period === "24h" ? period : parseInt(period)];
  if (
    site.name !== name ||
    !report?.breakdown ||
    !Object.values(report.breakdown).some(Array.isArray)
  )
    return null;
  const window = searchWindow(site.search, period);
  return {
    ...window,
    breakdown: report.breakdown,
    stale: Boolean(
      site.search.failed ||
      report.failed ||
      Date.now() - window.end > (period === "24h" ? 3 : 48) * hourMs,
    ),
  };
}

function lcpShare(rows, key) {
  if (!Array.isArray(rows) || rows.length >= 10000) return null;
  const totals = new Map();
  for (const row of rows) {
    if (row.avg?.sampleInterval !== 1) return null;
    const label = row.dimensions[key]?.split(/[?#]/)[0];
    const { lcpGood, lcpNeedsImprovement, lcpPoor } = row.sum;
    const [good, total] = totals.get(label) ?? [0, 0];
    if (label)
      totals.set(label, [
        good + lcpGood,
        total + lcpGood + lcpNeedsImprovement + lcpPoor,
      ]);
  }
  return [...totals]
    .filter(([, [, total]]) => total > 0)
    .map(([label, [good, total]]) => [label, good / total]);
}

export async function insights(env, name, period) {
  const context = await detailScope(env, name, period);
  if (!context?.zone.account?.id) return null;
  const { headers, zone, scope } = context;
  const google = env.DB
    ? await savedGoogle(env.DB, zone, name, period).catch(() => null)
    : null;
  const hour = google ? google.end / hourMs - 1 : context.hour;
  if (google)
    scope.start = new Date(google.start).toISOString().replace(".000Z", "Z");
  const filter = `datetimeHour_geq:$start, datetimeHour_leq:$hour, requestHost_in:$hosts, bot:0`;
  const read = (fields) =>
    metrics(
      headers,
      hour,
      `query($account:string!, $hosts:[string!]!, $start:Time!, $hour:Time!) {
      viewer { accounts(filter:{accountTag:$account}) { ${fields} } }
    }`,
      { ...scope, account: zone.account.id },
    )
      .then((v) => v.accounts[0])
      .catch(() => null);
  const group = async (keys) => {
    const result = await read(
      keys
        .map(
          (
            key,
          ) => `${key}:rumPageloadEventsAdaptiveGroups(limit:10000, filter:{${filter}}) {
      dimensions { ${key} } avg { sampleInterval } ${key === "requestPath" ? "count" : "sum { visits }"}
    }`,
        )
        .join("\n"),
    );
    return Object.fromEntries(
      keys.map((key) => [key, breakdown(result?.[key], key)]),
    );
  };
  const fields = vitalKeys
    .map((k) => `${k}Good ${k}NeedsImprovement ${k}Poor`)
    .join(" ");
  const lcp = (
    key,
  ) => `rumWebVitalsEventsAdaptiveGroups(limit:10000, filter:{${filter}}) {
    dimensions { ${key} } avg { sampleInterval } sum { lcpGood lcpNeedsImprovement lcpPoor }
  }`;
  const [audience, sources, pages, performance, quality] = await Promise.all([
    group(["countryName", "deviceType", "userAgentBrowser", "userAgentOS"]),
    group(["refererHost"]),
    group(["requestPath"]),
    read(`vitals:rumWebVitalsEventsAdaptiveGroups(limit:1, filter:{${filter}}) {
      avg { sampleInterval } sum { ${fields} }
    }`),
    read(`deviceLcp:${lcp("deviceType")} pageLcp:${lcp("requestPath")}`),
  ]);
  const row = performance?.vitals?.[0];
  const vitals = row?.avg?.sampleInterval === 1 ? row.sum : null;
  return {
    ...audience,
    ...sources,
    ...pages,
    vitals,
    google,
    deviceLcp: lcpShare(quality?.deviceLcp, "deviceType"),
    pageLcp: lcpShare(quality?.pageLcp, "requestPath"),
  };
}

export async function aiTraffic(env, name, period) {
  const context = await detailScope(env, name, period);
  if (!context) return null;
  const { headers, hour, zone, scope } = context;
  const filters = Object.values(providers).flatMap((p) =>
    p.bots.map((bot) => `{userAgent_like:"%${bot}%"}`),
  );
  const [crawls, referrals] = await Promise.all([
    metrics(
      headers,
      hour,
      `query($zone:string!, $hosts:[string!]!, $start:Time!, $hour:Time!) {
      viewer { zones(filter:{zoneTag:$zone}) {
        rows:httpRequestsAdaptiveGroups(limit:10000, filter:{
          datetimeHour_geq:$start, datetimeHour_leq:$hour, clientRequestHTTPHost_in:$hosts,
          requestSource:"eyeball", OR:[${filters.join(",")}]
        }) { dimensions { userAgent } count avg { sampleInterval } }
      } }
    }`,
      { ...scope, zone: zone.id },
    )
      .then((v) => v.zones[0].rows)
      .catch(() => null),
    metrics(
      headers,
      hour,
      `query($account:string!, $hosts:[string!]!, $refs:[string!]!, $start:Time!, $hour:Time!) {
      viewer { accounts(filter:{accountTag:$account}) {
        rows:rumPageloadEventsAdaptiveGroups(limit:10000, filter:{
          datetimeHour_geq:$start, datetimeHour_leq:$hour, requestHost_in:$hosts,
          bot:0, refererHost_in:$refs
        }) { dimensions { refererHost } sum { visits } avg { sampleInterval } }
      } }
    }`,
      {
        ...scope,
        account: zone.account?.id,
        refs: Object.values(providers).flatMap((p) => p.refs),
      },
    )
      .then((v) => v.accounts[0].rows)
      .catch(() => null),
  ]);
  const result = {};
  for (const [provider, { bots, refs }] of Object.entries(providers)) {
    result[provider] = {
      crawls: bots.length
        ? aiCount(
            crawls,
            (d) => bots.some((bot) => d.userAgent.includes(bot)),
            (r) => r.count,
          )
        : null,
      referrals: aiCount(
        referrals,
        (d) => refs.includes(d.refererHost),
        (r) => r.sum?.visits,
      ),
    };
  }
  return result;
}

export async function dashboardSites(env) {
  const entries = [...(await snapshots(env.DB)).entries()];
  const sites = entries.map(([, { history, ...site }]) => {
    // Large per-site reports are only needed on the detail route.
    if (site.search) {
      for (const key of ["24h", 7, 28])
        if (site.search[key]) delete site.search[key].breakdown;
      delete site.search[30];
    }
    return site;
  });
  if (!sites.length) return sites;
  const headers = {
    Authorization: `Bearer ${env.CF_READ_TOKEN}`,
    "Content-Type": "application/json",
  };
  const zones = await discover(headers).catch(() => []);
  const accounts = new Map(zones.map((zone) => [zone.name, zone.account]));
  const grouped = new Map();
  for (const site of sites) {
    const account = accounts.get(site.parent ?? site.name);
    if (!account?.id) continue;
    if (!grouped.has(account.id)) grouped.set(account.id, []);
    grouped.get(account.id).push({ name: site.name, account, site });
  }
  const hour = Math.floor(Date.now() / hourMs) - 1;
  await Promise.all([
    ...sites.map((site, i) =>
      site.parent ? null : liveMail(site, entries[i][1].history, headers, entries[i][0], hour),
    ),
    ...[...grouped].flatMap(([id, group]) =>
      [24, 168].map(async (hours) => {
        const rows = await webAnalytics(headers, hour, id, group, hours).catch(
          () => null,
        );
        // A sampled response can omit low-volume hosts, or every row.
        if (
          !rows?.length ||
          rows.some((r) => r.avg?.sampleInterval !== 1)
        )
          return;
        for (const { site } of group) {
          const range = hours === 24 ? site : site.ranges["7d"];
          try {
            range.traffic = trafficSeries(site.name, rows, hour, hours);
            range.liveTraffic = true;
          } catch {
            // Keep the verified local range, or null if still incomplete.
          }
        }
      }),
    ),
  ]);
  return sites;
}

async function hasMailMX(name) {
  for (const host of [name, "cf-bounce." + name]) {
    const result = await json(
      "https://cloudflare-dns.com/dns-query?type=MX&name=" +
        encodeURIComponent(host),
      { headers: { Accept: "application/dns-json" } },
    );
    if (![0, 3].includes(result.Status)) throw Error("MX lookup failed");
    if (
      result.Answer?.some(
        (r) =>
          r.type === 15 && /\sroute\d+\.mx\.cloudflare\.net\.?$/i.test(r.data),
      )
    )
      return true;
  }
  return false;
}

async function enrich(site, headers, id, now, traffic, hour) {
  const record = { hour };
  const tasks = !traffic
    ? {}
    : {
        traffic: traffic.then((rows) => {
          const [{ visits, views }] = trafficSeries(site.name, rows, hour, 1);
          return { visits, views };
        }),
        // Mail belongs to the zone; a subdomain shows none.
        mail: site.parent
          ? { sent: 0, failed: 0, delivered: 0 }
          : mailEvents(headers, id, hour).then(deliveries),
      };
  site.unavailable = [];
  await Promise.all([
    ...Object.entries(tasks).map(async ([key, result]) => {
      try {
        record[key] = await result;
      } catch {
        record[key] = null;
        site.unavailable.push(key);
      }
    }),
    // Expiry rarely changes: look it up daily, retry hourly on failure,
    // and keep the last known date meanwhile. Subdomains use their zone's.
    !site.parent &&
      (!site.expiryChecked || now - site.expiryChecked >= day) &&
      expiry(site.name, now).then(
        (date) => {
          site.expires = date;
          site.expiryChecked = now;
        },
        () => {},
      ),
  ]);
  if (
    !site.parent &&
    (!site.expiryChecked || now - site.expiryChecked > 7 * day)
  )
    site.unavailable.push("expires");
  if (traffic) site.history.push(record);
  site.history = site.history.filter((r) => r.hour > hour - 720);
  site.failedDeliveries = site.history
    .filter((r) => r.hour > hour - 24)
    .reduce((n, r) => n + (r.mail?.failed ?? 0), 0);
  site.synced = (hour + 1) * hourMs;
  Object.assign(site, analytics(site.history, site.synced));
}
async function snapshots(db) {
  const { results } = await db.prepare("SELECT * FROM sites").all();
  return new Map(
    results.map((row) => {
      const site = JSON.parse(row.snapshot);
      // Never serve legacy, potentially sampled snapshots.
      if (!site.history) {
        site.synced = null;
        Object.assign(site, analytics([], Date.now()));
      }
      // Rebuild legacy 30-day summaries from their hourly samples.
      if (!site.ranges?.["28d"])
        Object.assign(site, analytics(site.history, site.synced ?? Date.now()));
      return [row.id, site];
    }),
  );
}
export async function collect(env) {
  const headers = {
    Authorization: `Bearer ${env.CF_READ_TOKEN}`,
    "Content-Type": "application/json",
  };
  const zones = await discover(headers);
  const previous = await snapshots(env.DB);
  const now = Date.now();
  // Allow ten minutes for Cloudflare to ingest the completed hour.
  const hour = Math.floor((now - 10 * 60000) / hourMs) - 1;
  const trafficByAccount = new Map();
  // Extra hostnames come after their zones, whose expiry they share.
  const sites = [
    ...zones,
    ...(env.SUBDOMAINS ?? []).flatMap((name) => {
      const zone = zones.find((z) => name.endsWith("." + z.name));
      return zone
        ? [{ ...zone, id: zone.id + ":" + name, name, parent: zone.name }]
        : [];
    }),
  ];
  const byName = new Map();
  // Spread Google requests across checks, outside the hourly analytics batch.
  const lastSearch = (id) => previous.get(id)?.search?.attempt ?? 0;
  const searchDue =
    env.GSC_OAUTH &&
    sites
      .filter(({ id }) => now - lastSearch(id) >= hourMs)
      .sort((a, b) => lastSearch(a.id) - lastSearch(b.id))[0];
  for (const { id, name, account, parent } of sites) {
    const site = previous.get(id) ?? { name, incidents: [] };
    previous.delete(id);
    byName.set(name, site);
    if (parent) {
      site.parent = parent;
      site.expires = byName.get(parent).expires;
    }
    if (!site.history) {
      site.history = [];
      site.firstHour = Math.floor(now / hourMs);
    }
    const refresh = !site.synced || site.synced < (hour + 1) * hourMs;
    const collectHour = refresh && hour >= site.firstHour;
    if (collectHour && !trafficByAccount.has(account?.id)) {
      trafficByAccount.set(
        account?.id,
        webAnalytics(headers, hour, account?.id, sites),
      );
    }
    const [check] = await Promise.all([
      probe(name),
      refresh
        ? enrich(
            site,
            headers,
            id,
            now,
            collectHour && trafficByAccount.get(account?.id),
            hour,
          )
        : null,
    ]);
    // Keep DNS subrequests separate from the hourly analytics and RDAP batch.
    if (
      !refresh &&
      !site.parent &&
      site.history.at(-1)?.mail?.sent === 0 &&
      (!site.mxChecked || now - site.mxChecked >= day)
    ) {
      try {
        site.mailEnabled = await hasMailMX(name);
        site.mxChecked = now;
      } catch {
        // Unknown is not disabled. Retry on the next scheduled check.
        delete site.mailEnabled;
      }
    }
    update(site, check, now);
    await notify(site, env);
    const pending = site.incidents.filter((i) => !i.end && !i.notified);
    if (pending.length && env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID) {
      try {
        const message = await json(
          `https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: env.TELEGRAM_CHAT_ID,
              text: [name, ...pending.map((i) => i.reason)].join("\n"),
            }),
          },
        );
        if (message.ok) pending.forEach((i) => (i.notified = true));
      } catch {
        console.error("Telegram failed; will retry");
      }
    }
    if (!env.GSC_OAUTH) delete site.search;
    else if (searchDue?.id === id && !refresh) {
      await syncSearch(site, env.GSC_OAUTH, now);
    }
    await env.DB.prepare("INSERT OR REPLACE INTO sites VALUES (?,?)")
      .bind(id, JSON.stringify(site))
      .run();
  }
  for (const id of previous.keys())
    await env.DB.prepare("DELETE FROM sites WHERE id=?").bind(id).run();
}

function denied(reason) {
  return new Response("Cloudflare Access required: " + reason, {
    status: 403,
    headers: { "Cache-Control": "no-store" },
  });
}

let keys;
let keyIssuer;
export default {
  scheduled(_, env) {
    return collect(env);
  },
  async fetch(request, env) {
    const token =
      request.headers.get("Cf-Access-Jwt-Assertion") ||
      request.headers
        .get("Cookie")
        ?.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1];
    if (!token) return denied("Missing Access assertion. Sign in again.");
    const issuer = env.ACCESS_ISSUER?.trim().replace(/\/+$/, "");
    const audience = env.ACCESS_AUD?.trim();
    if (
      !issuer ||
      !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
    )
      return denied("Check ACCESS_ISSUER. Use the full HTTPS team URL.");
    if (!audience) return denied("Missing ACCESS_AUD.");
    try {
      if (keyIssuer !== issuer) {
        keys = createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"));
        keyIssuer = issuer;
      }
      await jwtVerify(token, keys, {
        issuer,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp"],
      });
    } catch (error) {
      if (error.claim === "aud")
        return denied("Application mismatch. Check ACCESS_AUD.");
      if (error.claim === "iss")
        return denied("Team mismatch. Check ACCESS_ISSUER.");
      if (error.claim === "exp")
        return denied("Session expired. Sign in again.");
      if (error.code === "ERR_JWKS_NO_MATCHING_KEY")
        return denied("Unknown signing key. Check ACCESS_ISSUER.");
      if (
        [
          "ERR_JWT_INVALID",
          "ERR_JWS_INVALID",
          "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
          "ERR_JOSE_ALG_NOT_ALLOWED",
        ].includes(error.code)
      )
        return denied("Invalid Access token. Sign in again.");
      return denied(
        "Could not verify the session. Check the Access signing keys.",
      );
    }
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/api/ai" || pathname === "/api/insights") {
      const load = pathname === "/api/ai" ? aiTraffic : insights;
      const data = await load(
        env,
        searchParams.get("site"),
        searchParams.get("period"),
      ).catch(() => null);
      return Response.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (pathname === "/api/sites")
      return Response.json(await dashboardSites(env), {
        headers: { "Cache-Control": "private, no-store" },
      });
    return env.ASSETS.fetch(request);
  },
};
