export const day = 86400000;
export function deliveries(groups) {
  let sent = 0,
    failed = 0,
    delivered = 0;
  for (const {
    count,
    dimensions: { status },
  } of groups) {
    sent += count;
    if (status === "delivered") delivered += count;
    if (["deliveryFailed", "spamRejection", "rejected"].includes(status))
      failed += count;
  }
  return { sent, failed, delivered };
}

// Roll up complete hours into consecutive 24-hour blocks ending at the last sync.
export function analytics(history, now) {
  const end = Math.floor(now / 3600000);
  const byHour = new Map(history.map((row) => [row.hour, row]));
  function range(days) {
    const required = days * 24;
    const start = end - required;
    const rows = Array.from({ length: required }, (_, i) =>
      byHour.get(start + i),
    );
    const coverage = {
      required,
      traffic: rows.filter((r) => r?.traffic).length,
      mail: rows.filter((r) => r?.mail).length,
    };
    const step = days === 1 ? 1 : 24;
    function series(fields, source) {
      const bins = Array.from({ length: required / step }, (_, i) => ({
        hour: start + i * step,
        ...fields,
      }));
      for (const row of rows) {
        const bin = bins[Math.floor((row.hour - start) / step)];
        for (const key in fields) bin[key] += row[source][key];
      }
      return bins;
    }
    const traffic =
      coverage.traffic === required
        ? series({ visits: 0, views: 0 }, "traffic")
        : null;
    let mail = null;
    if (coverage.mail === required) {
      const hourly = series({ sent: 0 }, "mail").map(({ hour, sent }) => ({
        hour,
        count: sent,
      }));
      mail = { sent: 0, failed: 0, delivered: 0, hourly };
      for (const row of rows) {
        mail.sent += row.mail.sent;
        mail.failed += row.mail.failed;
        mail.delivered += row.mail.delivered;
      }
    }
    return { coverage, traffic, mail };
  }
  return { ...range(1), ranges: { "7d": range(7), "30d": range(30) } };
}

export function update(site, check, now) {
  site.failedChecks = check.online ? 0 : (site.failedChecks ?? 0) + 1;
  if (check.online) site.lastOnline = now;
  Object.assign(site, check, { checked: now });
  const hour = Math.floor(now / 3600000);
  site.hours = (site.hours ?? []).filter((h) => h.hour > hour - 30 * 24);
  let bucket = site.hours.find((h) => h.hour === hour);
  if (!bucket) {
    bucket = { hour, total: 0, ok: 0 };
    site.hours.push(bucket);
  }
  bucket.total++;
  if (check.online) {
    bucket.ok++;
    bucket.ms = (bucket.ms ?? 0) + check.ms;
  }

  const issues = {
    offline: !check.online && check.reason,
    // A subdomain shows its zone's expiry; the zone alone alerts.
    domain:
      !site.parent &&
      site.expires != null &&
      site.expires - now <= 30 * day &&
      "Domain renewal due",
    email:
      (site.failedDeliveries ?? site.mail?.failed) > 0 &&
      "Email delivery failure",
    data:
      site.unavailable?.length && "Unavailable: " + site.unavailable.join(", "),
  };
  site.incidents = site.incidents.filter(
    (i) => !i.end || now - i.end < 30 * day,
  );
  for (const [kind, reason] of Object.entries(issues)) {
    const active = site.incidents.find((i) => i.kind === kind && !i.end);
    if (reason && !active) site.incidents.unshift({ kind, reason, start: now });
    if (!reason && active) active.end = now;
  }
}
