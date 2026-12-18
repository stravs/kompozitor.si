import { createRemoteJWKSet, jwtVerify } from "jose";
import { notify } from "./alerts.mjs";
import { day, analytics, update } from "./model.mjs";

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
async function metrics(headers, now, query, scope, days = 30) {
  const boundary = Math.floor(now / 3600000) * 3600000;
  const timestamp = (t) => new Date(t).toISOString().replace(".000Z", "Z");
  const variables = {
    ...scope,
    start: timestamp(boundary - days * day),
    end: timestamp(boundary - 3600000),
  };
  const data = await json(api + "/graphql", {
    headers,
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  if (data.errors?.length) throw Error("Analytics unavailable");
  return data.data.viewer;
}

async function webAnalytics(headers, now, account, zones) {
  if (!account) throw Error("Missing Cloudflare account");
  const hosts = zones
    .filter((z) => z.account?.id === account)
    .flatMap((z) => [z.name, "www." + z.name]);
  const query = `query($account:string!, $hosts:[string!]!, $start:Time!, $end:Time!) {
    viewer { accounts(filter:{accountTag:$account}) {
      rows:rumPageloadEventsAdaptiveGroups(limit:10000, filter:{
        datetimeHour_geq:$start, datetimeHour_leq:$end, requestHost_in:$hosts, bot:0
      }) { dimensions { requestHost datetimeHour } sum { visits } count }
    } }
  }`;
  // Short windows reduce adaptive sampling. 48 hosts × 168 hours < 10,000 rows.
  const rows = [];
  for (let offset = 0; offset < 30; offset += 7) {
    for (let i = 0; i < hosts.length; i += 48) {
      const { accounts } = await metrics(
        headers,
        now - offset * day,
        query,
        { account, hosts: hosts.slice(i, i + 48) },
        Math.min(7, 30 - offset),
      );
      rows.push(...accounts[0].rows);
    }
  }
  return rows;
}

function trafficFor(name, rows) {
  const hourly = new Map();
  for (const { dimensions, sum, count } of rows) {
    if (
      dimensions.requestHost !== name &&
      dimensions.requestHost !== "www." + name
    )
      continue;
    const hour = Date.parse(dimensions.datetimeHour) / 3600000;
    const bucket = hourly.get(hour) ?? { hour, visits: 0, views: 0 };
    bucket.visits += sum.visits;
    bucket.views += count;
    hourly.set(hour, bucket);
  }
  return [...hourly.values()];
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

async function enrich(site, headers, id, now, traffic) {
  const tasks = {
    traffic: traffic.then((rows) => trafficFor(site.name, rows)),
    mail: metrics(
      headers,
      now,
      `query($zone:string!, $start:Time!, $end:Time!) {
        viewer { zones(filter:{zoneTag:$zone}) {
          rows:emailSendingAdaptiveGroups(limit:10000,filter:{
            datetimeHour_geq:$start,datetimeHour_leq:$end,
            eventType_in:["newEmail","newEmailSending"],isNDR:0,isLastEvent:1
          }) {
            dimensions { datetimeHour status } count
          }
          routing:emailRoutingAdaptiveGroups(limit:10000,filter:{
            datetimeHour_geq:$start,datetimeHour_leq:$end,eventType:"newEmail",isNDR:0,isLastEvent:1
          }) {
            dimensions { datetimeHour status } count
          }
        } }
      }`,
      { zone: id },
    )
      .then(({ zones }) => [...zones[0].rows, ...zones[0].routing])
      .then((rows) =>
        rows.map((r) => ({
          ...r,
          hour: Date.parse(r.dimensions.datetimeHour) / 3600000,
        })),
      ),
  };
  site.unavailable = [];
  await Promise.all([
    ...Object.entries(tasks).map(async ([key, result]) => {
      try {
        site[key] = await result;
      } catch {
        site[key] = null;
        site.unavailable.push(key);
      }
    }),
    // Expiry rarely changes: look it up daily, retry hourly on failure,
    // and keep the last known date meanwhile.
    (!site.expiryChecked || now - site.expiryChecked >= day) &&
      expiry(site.name, now).then(
        (date) => {
          site.expires = date;
          site.expiryChecked = now;
        },
        () => {},
      ),
  ]);
  if (!site.expiryChecked || now - site.expiryChecked > 7 * day)
    site.unavailable.push("expires");
  Object.assign(site, analytics(site.traffic, site.mail, now));
  site.synced = now;
}
async function snapshots(db) {
  const { results } = await db.prepare("SELECT * FROM sites").all();
  return new Map(
    results.map((row) => {
      const site = JSON.parse(row.snapshot);
      // Never present legacy zone IP counts as Web Analytics visits.
      if (site.traffic?.[0]?.visitors != null) {
        site.traffic = null;
        site.synced = null;
      }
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
  const trafficByAccount = new Map();
  for (const { id, name, account } of zones) {
    const site = previous.get(id) ?? { name, incidents: [] };
    previous.delete(id);
    const refresh =
      !site.synced ||
      !site.ranges ||
      Math.floor(now / 3600000) !== Math.floor(site.synced / 3600000);
    if (refresh && !trafficByAccount.has(account?.id)) {
      trafficByAccount.set(
        account?.id,
        webAnalytics(headers, now, account?.id, zones),
      );
    }
    const [check] = await Promise.all([
      probe(name),
      refresh
        ? enrich(site, headers, id, now, trafficByAccount.get(account?.id))
        : null,
    ]);
    // Keep DNS subrequests separate from the hourly analytics and RDAP batch.
    if (
      !refresh &&
      site.mail?.sent === 0 &&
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
    if (new URL(request.url).pathname === "/api/sites")
      return Response.json([...(await snapshots(env.DB)).values()], {
        headers: { "Cache-Control": "private, no-store" },
      });
    return env.ASSETS.fetch(request);
  },
};
