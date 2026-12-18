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
export function analytics(traffic, messages, now) {
  const end = Math.floor(now / 3600000);
  function range(days) {
    const start = end - days * 24;
    const recent = (row) => row.hour >= start && row.hour < end;
    const visits = traffic?.filter(recent);
    const mail = messages?.filter(recent);
    function series(rows, fields) {
      if (days === 1) return rows;
      const bins = Array.from({ length: days }, (_, i) => ({
        hour: start + i * 24,
        ...fields,
      }));
      for (const row of rows) {
        const bin = bins[Math.floor((row.hour - start) / 24)];
        for (const key in fields) bin[key] += row[key];
      }
      return bins;
    }
    return {
      traffic: visits ? series(visits, { visits: 0, views: 0 }) : null,
      mail: mail
        ? {
            ...deliveries(mail),
            hourly: series(
              mail.map(({ hour, count }) => ({ hour, count })),
              { count: 0 },
            ),
          }
        : null,
    };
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
    domain:
      site.expires != null &&
      site.expires - now <= 30 * day &&
      "Domain renewal due",
    email: site.mail?.failed > 0 && "Email delivery failure",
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
