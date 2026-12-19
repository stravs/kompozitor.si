const day = 86400000;
const pacificHour = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hour: "numeric",
  hourCycle: "h23",
});

// 07:00 UTC is either midnight or 23:00 the evening before in Pacific time.
function midnight(date) {
  const candidate = date + 7 * 3600000;
  return (
    candidate + (Number(pacificHour.format(candidate)) === 23 ? 3600000 : 0)
  );
}

export function searchWindow(search, period) {
  if (period === "24h") {
    const end = search["24h"].end;
    return { start: end - day, end };
  }
  const next = Date.parse(search.end) + day;
  return {
    start: midnight(next - parseInt(period) * day),
    end: midnight(next),
  };
}

function normalize(dimension, label) {
  if (dimension === "page") {
    if (label.startsWith("/")) return label.split(/[?#]/)[0];
    try {
      return new URL(label).pathname;
    } catch {
      return null;
    }
  }
  if (dimension === "device")
    return label[0].toUpperCase() + label.slice(1).toLowerCase();
  return dimension === "country" ? label.toUpperCase() : label;
}

export function combinedRows(dimension, traffic, search) {
  const rows = new Map();
  function get(key) {
    const label = normalize(dimension, key);
    if (!label) return null;
    if (!rows.has(label)) rows.set(label, { label });
    return rows.get(label);
  }
  for (const [label, count] of traffic ?? []) {
    const row = get(label);
    if (row) row.traffic = (row.traffic ?? 0) + count;
  }
  for (const { keys, clicks, impressions, position } of search ?? []) {
    const row = get(keys[0]);
    if (!row) continue;
    row.clicks = (row.clicks ?? 0) + clicks;
    row.impressions = (row.impressions ?? 0) + impressions;
    row.position = (row.position ?? 0) + position * impressions;
  }
  for (const row of rows.values()) {
    if (row.clicks == null) continue;
    row.ctr = row.impressions ? row.clicks / row.impressions : null;
    row.position =
      row.impressions && Number.isFinite(row.position)
        ? row.position / row.impressions
        : null;
  }
  return [...rows.values()];
}

export function opportunities(queries, pages, pageLcp) {
  const quality = new Map(pageLcp);
  const top = (rows) =>
    rows.sort((a, b) => b.impressions - a.impressions).slice(0, 5);
  return {
    slow: pages
      .filter(
        (r) =>
          r.traffic >= 100 &&
          r.clicks > 0 &&
          quality.has(r.label) &&
          quality.get(r.label) < 0.75,
      )
      .sort((a, b) => b.traffic - a.traffic)
      .slice(0, 5),
    queries: top(
      combinedRows("query", null, queries).filter(
        (r) => r.impressions >= 100 && r.position >= 4 && r.position <= 15,
      ),
    ),
    pages: top(
      pages.filter(
        (r) =>
          r.impressions >= 100 &&
          r.position > 0 &&
          r.position <= 10 &&
          r.ctr != null &&
          r.ctr < 0.02,
      ),
    ),
  };
}
