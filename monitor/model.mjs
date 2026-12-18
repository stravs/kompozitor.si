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

export function update(site, check, now) {
  Object.assign(site, check, { checked: now });
  const hour = Math.floor(now / 3600000);
  site.hours = (site.hours ?? []).filter((h) => h.hour > hour - 24);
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
