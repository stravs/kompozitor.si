import { day } from "./model.mjs";

async function post(url, options) {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    ...options,
  });
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  return res.json();
}

async function accessToken(secret) {
  const { client_id, client_secret, refresh_token } = JSON.parse(secret);
  if (!client_id || !client_secret || !refresh_token)
    throw Error("Missing OAuth credentials");
  const result = await post("https://oauth2.googleapis.com/token", {
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id,
      client_secret,
      refresh_token,
    }),
  });
  if (!result.access_token) throw Error("Missing token");
  return result.access_token;
}

export async function syncSearch(site, secret, now) {
  try {
    const token = await accessToken(secret);
    const property = encodeURIComponent(
      `sc-domain:${site.parent ?? site.name}`,
    );
    const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${property}/searchAnalytics/query`;
    const host = site.name.replaceAll(".", "\\.");
    const filter = {
      dimension: "page",
      operator: "includingRegex",
      expression: `^https?://(www\\.)?${host}/`,
    };
    // Search Console dates are Pacific calendar days. Leave four days for finalization.
    const today = Date.parse(
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Los_Angeles",
      }).format(now),
    );
    const date = (offset) =>
      new Date(today - (4 + offset) * day).toISOString().slice(0, 10);
    async function query(days, options = {}, offset = 0) {
      const result = await post(endpoint, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "web",
          dataState: "final",
          startDate: date(offset + days - 1),
          endDate: date(offset),
          dimensionFilterGroups: [{ filters: [filter] }],
          ...options,
        }),
      });
      return result.rows ?? [];
    }
    async function range(days) {
      const total = (rows) =>
        rows[0] ?? { clicks: 0, impressions: 0, ctr: null, position: null };
      const [current, previous, ai, queries, pages] = await Promise.all([
        query(days).then(total),
        query(days, {}, days).then(total),
        query(days, { scope: "generativeAi" })
          .then(total)
          .catch(() => null),
        query(days, { dimensions: ["query"], rowLimit: 5 }),
        query(days, { dimensions: ["page"], rowLimit: 5 }),
      ]);
      return { current, previous, ai, queries, pages };
    }
    const rows = await query(56, { dimensions: ["date"] }).catch(() => []);
    const daily = new Map(
      rows.map(({ keys, ...metrics }) => [keys[0], metrics]),
    );
    site.search = {
      daily: Array.from(
        { length: 56 },
        (_, i) => daily.get(date(55 - i)) ?? null,
      ),
      attempt: now,
      end: date(0),
      7: await range(7),
      28: await range(28),
    };
  } catch (error) {
    site.search = { ...site.search, attempt: now, failed: true };
    console.warn(
      "Search Console sync failed",
      site.name,
      /^HTTP \d+$/.test(error.message)
        ? error.message
        : "Check credentials or connection",
    );
  }
}
