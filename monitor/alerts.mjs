import { day } from "./model.mjs";

const time = (ms) =>
  new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function alertFor(site, incident) {
  const { kind, start, end, emailed } = incident;
  if (kind === "offline") {
    if (end) {
      if (emailed !== "down" || !site.online) return;
      return [
        "up",
        "Website recovered",
        `Recovered: ${time(end)}\nOutage duration: ${Math.round((end - start) / 60000)} minutes`,
      ];
    }
    if (site.failedChecks < 2 || emailed) return;
    const last = site.lastOnline
      ? time(site.lastOnline)
      : "No successful check recorded";
    return [
      "down",
      "Website offline",
      `Error: ${site.reason}\nFirst failed check: ${time(start)}\nLast successful check: ${last}`,
    ];
  }
  if (end) return;
  if (kind === "domain") {
    const days = Math.ceil((site.expires - site.checked) / day);
    const threshold = [1, 7, 14, 30].find((limit) => days <= limit);
    if (!threshold || (emailed && emailed <= threshold)) return;
    const subject =
      days <= 0
        ? "Domain expiry reached"
        : `Domain expires in ${days} day${days === 1 ? "" : "s"}`;
    return [threshold, subject, `Domain expiry: ${time(site.expires)}`];
  }
  if (kind === "email" && !emailed) {
    return [
      "failed",
      "Email delivery failure",
      `Observed failed deliveries in the last 24 hours: ${site.failedDeliveries ?? site.mail.failed}\nDetected: ${time(start)}`,
    ];
  }
}

export async function notify(site, env) {
  const to = env.ALERT_RECIPIENT?.trim();
  if (!env.EMAIL || !to) return;
  for (const incident of site.incidents) {
    const alert = alertFor(site, incident);
    if (!alert) continue;
    const [marker, subject, details] = alert;
    try {
      await env.EMAIL.send({
        from: { name: "Kompozitor Monitor", email: "monitor@kompozitor.si" },
        to,
        subject: `${subject} — ${site.name}`,
        text: `Website: https://${site.name}/\n${details}\n\nOpen Monitor: https://monitor.kompozitor.si/#incidents`,
      });
      incident.emailed = marker;
    } catch (error) {
      console.error("Email alert failed; will retry", site.name, error.code);
    }
  }
}
