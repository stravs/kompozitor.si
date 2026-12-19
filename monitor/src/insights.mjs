import { combinedRows, opportunities } from "../combined.mjs";

const regions = new Intl.DisplayNames("en", { type: "region" });
const country = (code) =>
  /^[a-z]{2}$/i.test(code) ? regions.of(code.toUpperCase()) : code;
const number = (n) => n.toLocaleString("en-US");
const percent = (n, total) =>
  (n / total).toLocaleString("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  });
const note = (message) => `<p class="py-5 text-sm text-muted">${message}</p>`;
const tabs = [
  "Audience",
  "Acquisition",
  "Content",
  "Opportunities",
  "Performance",
];
let selected = "Audience";

function ranking(title, rows, escape, unit = "Visits") {
  const total = rows?.reduce((sum, [, n]) => sum + n, 0);
  return `<div class="min-w-0"><div class="mb-3 flex justify-between gap-2"><h3 class="font-semibold">${title}</h3><span class="text-xs text-muted">${unit} · Share</span></div>
  ${
    !total
      ? note(rows ? "No activity reported." : "Data unavailable.")
      : `<div class="max-h-80 space-y-1 overflow-y-auto pr-1 text-sm tabular-nums">${rows
          .map(([name, n]) => {
            const label = escape(title === "Countries" ? country(name) : name);
            return `<div class="relative flex items-center gap-2 rounded-md px-2.5 py-2">
      <span class="absolute inset-y-0 left-0 rounded-md bg-online/10" style="width:${(100 * n) / total}%"></span>
      <span class="relative mr-auto truncate" title="${label}">${label}</span><strong>${number(n)}</strong><span class="w-16 shrink-0 text-right text-muted">${percent(n, total)}</span></div>`;
          })
          .join("")}</div>`
  }</div>`;
}

function reportTable(
  title,
  rows,
  escape,
  { unit, lcp, locations = false, empty = "No rows reported." } = {},
) {
  const heading = `<h3 class="mb-3 font-semibold ${rows.length ? "md:sr-only" : ""}">${title}</h3>`;
  if (!rows.length) return heading + note(empty);
  const scores = new Map(
    lcp?.map(([key, v]) => [unit === "Visits" ? key.toLowerCase() : key, v]),
  );
  const columns = [
    ...(unit ? [[unit, (r) => r.traffic]] : []),
    ["Clicks", (r) => r.clicks],
    ["Impressions", (r) => r.impressions],
    ["CTR", (r) => (r.ctr == null ? null : percent(r.ctr, 1))],
    ["Avg. position", (r) => r.position?.toFixed(1)],
    ...(lcp
      ? [
          [
            "Good LCP",
            (r) => {
              const v = scores.get(
                unit === "Visits" ? r.label.toLowerCase() : r.label,
              );
              return v == null ? null : percent(v, 1);
            },
          ],
        ]
      : []),
  ];
  return (
    heading +
    `<div class="max-h-96 overflow-auto text-sm tabular-nums"><table class="block w-full text-right md:table"><thead class="sticky top-0 z-10 hidden bg-raised text-xs text-muted md:table-header-group"><tr><th class="p-2.5 text-left">${title}</th>${columns.map(([label]) => `<th class="whitespace-nowrap p-2.5">${label}</th>`).join("")}</tr></thead>
  <tbody class="block md:table-row-group">${rows
    .map((row) => {
      const label = escape(locations ? country(row.label) : row.label);
      return `<tr class="grid grid-cols-3 gap-y-2 border-b border-line py-3 hover:bg-raised/50 md:table-row"><th scope="row" class="col-span-3 break-all text-left font-semibold md:max-w-52 md:p-2.5">${label}</th>${columns
        .map(([name, read]) => {
          const val = read(row);
          return `<td class="max-md:text-left md:p-2.5 ${name === unit ? "text-online" : name === "Clicks" ? "text-accent" : ""}"><span class="block text-[11px] text-muted md:hidden">${name}</span>${val == null ? "—" : number(val)}</td>`;
        })
        .join("")}</tr>`;
    })
    .join("")}</tbody></table></div>`
  );
}

function suggestions(google, pages, pageLcp, escape) {
  if (!google)
    return note("Search Console data is unavailable for this period.");
  const {
    queries,
    pages: low,
    slow,
  } = opportunities(google.query, pages, pageLcp);
  const section = (title, body, rows, options) =>
    `<section><p class="mb-2 text-sm text-muted">${body}</p>${reportTable(title, rows ?? [], escape, { ...options, empty: rows ? "No matches in the reported results." : "Data unavailable." })}</section>`;
  return `<div class="space-y-7">
    ${section("Queries", "Review the pages ranking for these queries. They average positions 4–15 with at least 100 impressions.", google.query && queries)}
    ${section("Pages", "Check titles and descriptions. These pages average a top-ten position with at least 100 impressions but less than 2% CTR.", google.page && low, { unit: "Views" })}
    ${section("Slow pages", "Check loading speed. These pages received Google clicks and at least 100 views, but fewer than 75% of LCP measurements were good.", google.page && pageLcp && slow, { unit: "Views", lcp: pageLcp })}
  </div>`;
}

async function drawMap(container, rows, countries) {
  const { default: world } = await import("@svg-maps/world");
  if (!container.isConnected) return;
  const counts = new Map(
    rows.map(([label, n]) => [country(label).toLowerCase(), n]),
  );
  const values = world.locations.map(
    ({ id, name }) =>
      counts.get(country(id).toLowerCase()) ??
      counts.get(name.toLowerCase()) ??
      0,
  );
  container.innerHTML = `<div class="flex items-center justify-between gap-2 text-sm"><strong></strong><button type="button" class="rounded-lg bg-raised px-3 py-1 text-xs font-semibold hover:text-accent">Zoom to Europe</button></div>
    <svg viewBox="${world.viewBox}" class="mx-auto aspect-[1.65] w-full max-w-xl" aria-label="Visits by country" role="img">
    ${world.locations.map(({ path }, i) => `<path data-index="${i}" d="${path}" fill="${values[i] ? `color-mix(in srgb,var(--color-online) ${25 + 75 * Math.sqrt(values[i] / rows[0][1])}%,var(--color-raised))` : "var(--color-raised)"}" stroke="var(--color-panel)" stroke-width="0.45" vector-effect="non-scaling-stroke" class="hover:fill-accent"/>`).join("")}</svg>
    <div class="flex items-center gap-2 text-xs text-muted">Fewer<span class="h-1.5 w-20 rounded bg-linear-to-r from-raised to-online"></span>More<a href="https://mapsvg.com/maps/world" target="_blank" rel="noreferrer" class="ml-auto hover:underline">MapSVG · adapted</a><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" class="hover:underline">CC BY 4.0</a></div>`;
  const readout = container.querySelector("strong");
  function show(code, visits) {
    const row = countries.find((r) => r.label === code.toUpperCase());
    readout.textContent = `${country(code)} · ${number(visits)} visits${row?.clicks != null ? " · " + number(row.clicks) + " Google clicks" : ""}`;
  }
  show(rows[0][0], rows[0][1]);
  const svg = container.querySelector("svg");
  svg.onpointerover = svg.onclick = (e) => {
    const index = e.target.dataset.index;
    if (index != null) show(world.locations[index].id, values[index]);
  };
  const zoom = container.querySelector("button");
  zoom.onclick = () => {
    const europe = svg.getAttribute("viewBox") === world.viewBox;
    svg.setAttribute("viewBox", europe ? "449 237 157 97" : world.viewBox);
    zoom.textContent = europe ? "Show world" : "Zoom to Europe";
  };
}

function performance(vitals) {
  if (!vitals) return note("No unsampled Web Vitals data available.");
  const metrics = {
    lcp: "Largest contentful paint",
    inp: "Interaction to next paint",
    cls: "Cumulative layout shift",
    ttfb: "Time to first byte",
    fcp: "First contentful paint",
  };
  return `<h3 class="font-semibold">Real visitor experience</h3><p class="mt-1 mb-5 text-sm text-muted">Share of recorded measurements, not uptime checks.</p><div class="space-y-5">${Object.entries(
    metrics,
  )
    .map(([key, title]) => {
      const values = ["Good", "NeedsImprovement", "Poor"].map(
        (suffix) => vitals[key + suffix],
      );
      const total = values.reduce((a, b) => a + b, 0);
      return `<div><div class="flex flex-wrap justify-between gap-1 text-sm"><strong>${title} (${key.toUpperCase()})</strong><span class="text-muted">${total ? number(total) + " measurements" : "No measurements"}</span></div>${total ? `<div class="my-2 flex h-2 overflow-hidden rounded-full">${values.map((n, i) => `<span class="${["bg-online", "bg-warning", "bg-offline"][i]}" style="width:${(100 * n) / total}%"></span>`).join("")}</div><div class="flex flex-wrap gap-x-4 text-xs tabular-nums"><span class="text-online">Good ${percent(values[0], total)}</span><span class="text-warning">Needs improvement ${percent(values[1], total)}</span><span class="text-offline">Poor ${percent(values[2], total)}</span></div>` : ""}</div>`;
    })
    .join("")}</div>`;
}

export async function showInsights(container, site, period, escape) {
  let data;
  try {
    if (import.meta.env.DEV)
      data = (await import("./demo.mjs")).demoInsights(site, period);
    else {
      const response = await fetch(
        "/api/insights?" + new URLSearchParams({ site: site.name, period }),
        { cache: "no-store" },
      );
      if (response.ok) data = await response.json();
    }
  } catch {
    data = null;
  }
  if (!container.isConnected) return;
  if (!data) {
    container.innerHTML = note(
      "Visitor analytics unavailable for this period.",
    );
    return;
  }
  const google = data.google?.breakdown;
  const countries = combinedRows("country", data.countryName, google?.country);
  const devices = combinedRows("device", data.deviceType, google?.device);
  const pages = combinedRows("page", data.requestPath, google?.page);
  const date = (time) =>
    new Date(time).toLocaleString("en-US", {
      timeZone: "America/Los_Angeles",
      month: "short",
      day: "numeric",
      ...(period === "24h" ? { hour: "numeric" } : {}),
    });
  const windowLabel = google
    ? `${data.google.stale ? "Stale · " : ""}${date(data.google.start)} – ${date(data.google.end - (period === "24h" ? 0 : 1))} PT · Preliminary`
    : "Cloudflare Web Analytics";
  container.innerHTML = `<div class="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4"><div class="flex flex-wrap gap-1">${tabs.map((tab) => `<button type="button" class="rounded-lg px-3 py-2 text-sm font-semibold text-muted hover:bg-raised aria-pressed:bg-online/10 aria-pressed:text-online">${tab}</button>`).join("")}</div><span class="text-xs text-muted">${windowLabel} · ${period}</span></div><p data-sources class="mb-5 text-xs leading-relaxed text-muted"></p><div data-view></div>`;
  const view = container.querySelector("[data-view]");
  const buttons = container.querySelectorAll("button");
  function display(tab) {
    selected = tab;
    for (const button of buttons)
      button.setAttribute("aria-pressed", String(button.textContent === tab));
    const sources = container.querySelector("[data-sources]");
    sources.hidden = !["Audience", "Content", "Opportunities"].includes(tab);
    sources.textContent = google
      ? "Visits, views and LCP come from Cloudflare. Clicks, impressions, CTR and position come from Google Search Console. A dash means not reported. Google may omit results."
      : "Google Search Console unavailable. Showing Cloudflare data only.";
    if (tab === "Audience") {
      view.innerHTML = `<div class="grid items-start gap-6 xl:grid-cols-[2fr_3fr]"><div class="min-w-0" data-map></div><div class="min-w-0">${google?.country ? reportTable("Countries", countries, escape, { unit: "Visits", locations: true }) : ranking("Countries", data.countryName, escape)}</div></div>
        <p class="mt-4 text-xs text-muted">Locations are approximate. Visits count arrivals, not unique people.</p>
        <div class="mt-6 border-t border-line pt-5">${google?.device ? reportTable("Devices", devices, escape, { unit: "Visits", lcp: data.deviceLcp }) : ranking("Devices", data.deviceType, escape)}</div>
        <div class="mt-6 grid gap-6 border-t border-line pt-5 md:grid-cols-2">${ranking("Browsers", data.userAgentBrowser, escape)}${ranking("Operating systems", data.userAgentOS, escape)}</div>`;
      const map = view.querySelector("[data-map]");
      if (data.countryName?.length)
        drawMap(map, data.countryName, countries).catch(
          () => (map.textContent = "Map unavailable."),
        );
      else map.hidden = true;
    } else if (tab === "Opportunities")
      view.innerHTML = suggestions(google, pages, data.pageLcp, escape);
    else if (tab === "Acquisition")
      view.innerHTML =
        ranking("Referring sites", data.refererHost, escape) +
        note(
          "Direct or unknown includes visits where the browser did not share a referrer.",
        );
    else if (tab === "Content")
      view.innerHTML = google?.page
        ? reportTable("Page paths", pages, escape, {
            unit: "Views",
            lcp: data.pageLcp,
          })
        : ranking("Page paths", data.requestPath, escape, "Page views");
    else view.innerHTML = performance(data.vitals);
  }
  for (const button of buttons)
    button.onclick = () => display(button.textContent);
  display(selected);
}
