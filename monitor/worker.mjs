import { createRemoteJWKSet, jwtVerify } from "jose";
import { day, deliveries, update } from "./model.mjs";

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
async function expiry(name) {
  const base = name.endsWith(".si")
    ? "https://rdap.register.si/"
    : "https://rdap.org/";
  const data = await json(base + "domain/" + name);
  const date = Date.parse(
    data.events.find((e) => e.eventAction === "expiration")?.eventDate,
  );
  if (!Number.isFinite(date)) throw Error("No expiry");
  return date;
}
async function metrics(headers, id, now, field) {
  const boundary = Math.floor(now / 3600000) * 3600000;
  const timestamp = (t) => new Date(t).toISOString().replace(".000Z", "Z");
  const query = `query($zone:string!,$start:Time!,$end:Time!){viewer{zones(filter:{zoneTag:$zone}){${field}}}}`;
  const variables = {
    zone: id,
    start: timestamp(boundary - day),
    end: timestamp(boundary - 3600000),
  };
  const data = await json(api + "/graphql", {
    headers,
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  if (data.errors?.length) throw Error("Analytics unavailable");
  return data.data.viewer.zones[0].rows;
}
async function enrich(site, headers, id, now) {
  const grouped = (field) =>
    `(limit:1000,filter:{${field}_geq:$start,${field}_leq:$end})`;
  const tasks = {
    traffic: metrics(
      headers,
      id,
      now,
      `rows:httpRequests1hGroups${grouped("datetime")}{dimensions{datetime} uniq{uniques} sum{pageViews}}`,
    ).then((rows) =>
      rows.map((r) => ({
        hour: Date.parse(r.dimensions.datetime) / 3600000,
        visitors: r.uniq.uniques,
        views: r.sum.pageViews,
      })),
    ),
    mail: metrics(
      headers,
      id,
      now,
      `rows:emailSendingAdaptiveGroups${grouped("datetimeHour")}{dimensions{datetimeHour status} count}`,
    ).then((rows) => ({
      ...deliveries(rows),
      hourly: rows.map((r) => ({
        hour: Date.parse(r.dimensions.datetimeHour) / 3600000,
        count: r.count,
      })),
    })),
    expires: expiry(site.name),
  };
  site.unavailable = [];
  await Promise.all(
    Object.entries(tasks).map(async ([key, result]) => {
      try {
        site[key] = await result;
      } catch {
        site[key] = null;
        site.unavailable.push(key);
      }
    }),
  );
  site.synced = now;
}
async function snapshots(db) {
  const { results } = await db.prepare("SELECT * FROM sites").all();
  return new Map(results.map((row) => [row.id, JSON.parse(row.snapshot)]));
}
export async function collect(env) {
  const headers = {
    Authorization: `Bearer ${env.CF_READ_TOKEN}`,
    "Content-Type": "application/json",
  };
  const zones = await discover(headers);
  const previous = await snapshots(env.DB);
  const now = Date.now();
  for (const { id, name } of zones) {
    const site = previous.get(id) ?? { name, incidents: [] };
    previous.delete(id);
    const [check] = await Promise.all([
      probe(name),
      !site.synced ||
      site.mail?.daily ||
      Math.floor(now / 3600000) !== Math.floor(site.synced / 3600000)
        ? enrich(site, headers, id, now)
        : null,
    ]);
    update(site, check, now);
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
    await env.DB.prepare("INSERT OR REPLACE INTO sites VALUES (?,?)")
      .bind(id, JSON.stringify(site))
      .run();
  }
  for (const id of previous.keys())
    await env.DB.prepare("DELETE FROM sites WHERE id=?").bind(id).run();
}

let keys;
export default {
  scheduled(_, env) {
    return collect(env);
  },
  async fetch(request, env) {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    try {
      if (!token || !env.ACCESS_ISSUER || !env.ACCESS_AUD) throw Error();
      keys ??= createRemoteJWKSet(
        new URL(env.ACCESS_ISSUER + "/cdn-cgi/access/certs"),
      );
      await jwtVerify(token, keys, {
        issuer: env.ACCESS_ISSUER,
        audience: env.ACCESS_AUD,
        requiredClaims: ["exp"],
      });
    } catch {
      return new Response("Cloudflare Access required", { status: 403 });
    }
    if (new URL(request.url).pathname === "/api/sites")
      return Response.json([...(await snapshots(env.DB)).values()], {
        headers: { "Cache-Control": "private, no-store" },
      });
    return env.ASSETS.fetch(request);
  },
};
