import { day } from "./model.mjs";
import { iso31661 } from "iso-3166";

const countries = new Map(iso31661.map((c) => [c.alpha3, c.alpha2]));
async function breakdown(read) {
  const entries = await Promise.all(
    ["country", "device", "query", "page"].map(async (dimension) => {
      const limit = dimension === "country" ? 300 : 100;
      const rows = await read(dimension, limit).catch(() => null);
      if (dimension === "country" && rows) {
        for (const { keys } of rows)
          keys[0] = countries.get(keys[0].toUpperCase()) ?? keys[0];
      }
      return [dimension, rows];
    }),
  );
  return Object.fromEntries(entries);
}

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

const hour = day / 24;
const pacific = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Los_Angeles",
});

function totals(rows) {
  let clicks = 0,
    impressions = 0,
    weighted = 0;
  for (const row of rows) {
    if (!row) continue;
    clicks += row.clicks;
    impressions += row.impressions;
    weighted += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position:
      impressions && Number.isFinite(weighted) ? weighted / impressions : null,
  };
}

async function hourlyReport(request, now) {
  // Slice absolute hours, not wall-clock labels, across Pacific DST changes.
  const end = Math.floor(now / hour) * hour;
  const start = end - 48 * hour;
  const read = (dimensions, options = {}) =>
    request({
      startDate: pacific.format(start),
      endDate: pacific.format(end - 1),
      dataState: "hourly_all",
      dimensions: ["hour", ...dimensions],
      rowLimit: 25000,
      ...options,
    });
  const recent = ({ keys }) => {
    const time = Date.parse(keys[0]);
    return time >= end - day && time < end;
  };
  async function top(dimension, limit) {
    const rows = await read([dimension]);
    const groups = Map.groupBy(rows.filter(recent), (row) => row.keys[1]);
    return Array.from(groups, ([key, group]) => ({
      keys: [key],
      ...totals(group),
    }))
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, limit);
  }
  const [rows, ai, details] = await Promise.all([
    read([]),
    read([], { scope: "generativeAi" })
      .then((rows) => totals(rows.filter(recent)))
      .catch(() => null),
    breakdown(top),
  ]);
  const series = Array(48).fill(null);
  for (const { keys, ...metrics } of rows) {
    const i = (Date.parse(keys[0]) - start) / hour;
    if (i >= 0 && i < 48) series[i] = metrics;
  }
  return {
    end,
    series,
    ai,
    breakdown: details,
    queries: details.query?.slice(0, 5) ?? null,
    pages: details.page?.slice(0, 5) ?? null,
    current: totals(series.slice(24)),
    previous: totals(series.slice(0, 24)),
  };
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
    const today = Date.parse(pacific.format(now));
    const date = (offset) =>
      new Date(today - (1 + offset) * day).toISOString().slice(0, 10);
    async function request(options) {
      const result = await post(endpoint, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "web",
          dataState: "all",
          dimensionFilterGroups: [{ filters: [filter] }],
          ...options,
        }),
      });
      return result.rows ?? [];
    }
    const query = (days, options = {}, offset = 0) =>
      request({
        startDate: date(offset + days - 1),
        endDate: date(offset),
        ...options,
      });
    const dimensions = (days) =>
      breakdown((key, rowLimit) =>
        query(days, { dimensions: [key], rowLimit }),
      );
    async function range(days) {
      const total = (rows) =>
        rows[0] ?? { clicks: 0, impressions: 0, ctr: null, position: null };
      const [current, previous, ai, details] = await Promise.all([
        query(days).then(total),
        query(days, {}, days).then(total),
        query(days, { scope: "generativeAi" })
          .then(total)
          .catch(() => null),
        dimensions(days),
      ]);
      return {
        current,
        previous,
        ai,
        queries: details.query?.slice(0, 5) ?? null,
        pages: details.page?.slice(0, 5) ?? null,
        breakdown: details,
      };
    }
    const hourly = await hourlyReport(request, now).catch(() => {
      const saved = site.search?.["24h"];
      return saved ? { ...saved, failed: true } : null;
    });
    site.search = { ...site.search, attempt: now, "24h": hourly };
    if (site.search.end === date(0) && site.search[28]?.breakdown) {
      delete site.search.failed;
      return;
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
      "24h": hourly,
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
