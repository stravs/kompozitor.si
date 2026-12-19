import {
  createElement,
  LayoutDashboard,
  Globe,
  TriangleAlert,
  Bell,
  Info,
  RefreshCw,
  Users,
  Mail,
  Timer,
  Search,
  ChevronDown,
  ChevronRight,
  ArrowRight,
  ArrowLeft,
  ExternalLink,
  Activity,
  Bot,
  CalendarClock,
  Radio,
  CircleCheck,
  CircleAlert,
  X,
  ArrowUpDown,
  SlidersHorizontal,
} from "lucide";
import { day } from "../model.mjs";
import { showInsights } from "./insights.mjs";
import { searchChart, value } from "./search-chart.mjs";

const $ = (s) => document.querySelector(s);
const icon = (node, size = 17, cls = "") =>
  createElement(node, {
    width: size,
    height: size,
    "stroke-width": 1.85,
    class: cls,
    "aria-hidden": "true",
  }).outerHTML;
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const panel =
  "min-w-0 overflow-hidden rounded-2xl border border-line bg-panel shadow-sm";
const heading = "text-[19px] font-bold tracking-[-.45px]";
const muted = "text-[13px] font-medium text-muted";
const violet = "text-accent";
const sum = (items) => items.reduce((a, b) => a + b, 0);
const number = (n) => (n == null ? "—" : n.toLocaleString("en-US"));
const days = (s) =>
  s.expires == null ? null : Math.ceil((s.expires - Date.now()) / day);
const expires = (s) =>
  days(s) == null
    ? "Unknown"
    : days(s) < 0
      ? "Expired"
      : days(s) === 0
        ? "Today"
        : `${days(s)} day${days(s) === 1 ? "" : "s"}`;
const sent = (s) =>
  s.mail?.sent === 0 && !s.mailEnabled ? null : s.mail?.sent;
const siteVisits = (s) =>
  s.traffic ? sum(s.traffic.map((t) => t.visits)) : null;
const relative = (t) => {
  const m = Math.floor((Date.now() - t) / 60000);
  return m < 1
    ? "just now"
    : m < 60
      ? `${m} min ago`
      : m < 1440
        ? `${Math.floor(m / 60)} hr ago`
        : `${Math.floor(m / 1440)} d ago`;
};
const date = (t) =>
  new Date(t).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const pages = {
  overview: LayoutDashboard,
  websites: Globe,
  incidents: TriangleAlert,
};
const title = (s) => s[0].toUpperCase() + s.slice(1);
const preview = import.meta.env.DEV;
let snapshots = [],
  period = "24h",
  sites = [],
  events = [],
  page = "overview",
  filter = "all",
  search = "",
  sort = "",
  direction = 1;
const stale = (s) => Date.now() - s.checked > 15 * 60000;
const status = (s) => (stale(s) ? "stale" : s.online ? "online" : "offline");
const pill = (text, color) =>
  `<span class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-semibold ${color}"><span class="size-[7px] rounded-full bg-current"></span>${text}</span>`;
const badge = (s) =>
  pill(
    title(status(s)),
    stale(s)
      ? "bg-raised text-muted"
      : s.online
        ? "bg-online/10 text-online"
        : "bg-offline/10 text-offline",
  );

function spark(values, color, id) {
  if (!values.length) return "";
  const min = Math.min(...values),
    range = Math.max(...values) - min || 1;
  const points = values.map((v, i) => [
    (i * 100) / (values.length - 1),
    32 - ((v - min) / range) * 28,
  ]);
  let path = "M" + points[0];
  points.slice(1).forEach(([x, y], i) => {
    const [a, b] = points[i],
      mid = (a + x) / 2;
    path += ` C${mid},${b} ${mid},${y} ${x},${y}`;
  });
  return /* HTML */ `<svg
    viewBox="0 0 100 42"
    preserveAspectRatio="none"
    class="w-[42%] h-11"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="${id}" x2="0" y2="1">
        <stop stop-color="${color}" stop-opacity=".28" />
        <stop offset="1" stop-color="${color}" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path d="${path} L100,42 H0Z" fill="url(#${id})" />
    <path
      d="${path}"
      fill="none"
      stroke="${color}"
      stroke-linecap="round"
      stroke-width="2"
    />
  </svg>`;
}
const statusColor = {
  online: "bg-online",
  offline: "bg-offline",
  stale: "bg-slate-400",
};
function siteBars(group) {
  return `<div class="flex w-full gap-1.5">${group.map((s) => {
    const state = status(s);
    const label = `${escape(s.name)} · ${title(state)}`;
    return `<a href="${siteURL(s)}" title="${label}" aria-label="${label}"
      class="flex h-8 flex-1 items-center transition-opacity hover:opacity-75 sm:h-10">
      <span class="h-2.5 w-full rounded-sm ${statusColor[state]}"></span>
    </a>`;
  }).join("")}</div>`;
}

function cards(site) {
  const group = site ? [site] : sites;
  const checks = site ? sum(site.hours.map((h) => h.total)) : 0;
  const passed = site ? sum(site.hours.map((h) => h.ok)) : 0;
  const online = group.filter((s) => status(s) === "online");
  const total = group.length;
  const series = (key, metric) => {
    const sources = key === "mail" ? group.filter((s) => !s.parent) : group;
    if (!sources.length || sources.some((s) => !s[key] || stale(s))) return [];
    if (key === "mail" && !group.some((s) => sent(s) != null)) return [];
    const groups = sources.map((s) =>
      key === "mail" ? s.mail.hourly : s.traffic,
    );
    // Live and stored ranges may end an hour apart during the ingestion delay.
    if (groups.some((rows) => rows[0]?.hour !== groups[0][0]?.hour)) return [];
    return groups[0].map((_, i) => sum(groups.map((rows) => rows[i][metric])));
  };
  const visits = series("traffic", "visits"),
    mail = series("mail", "count");
  const speed = online.length
    ? Math.round(sum(online.map((s) => s.ms)) / online.length)
    : null;
  const history = hours().map((hour) => {
    const rows = group.flatMap((s) => s.hours).filter((h) => h.hour === hour);
    return sum(rows.map((r) => r.ms || 0)) / sum(rows.map((r) => r.ok)) || 0;
  });
  const percentage = checks ? (100 * passed) / checks : null;
  const bars = /* HTML */ `<svg
    viewBox="0 0 ${4 * history.length} 40"
    preserveAspectRatio="none"
    class="h-10 w-[43%]"
    aria-hidden="true"
  >
    <defs><linearGradient id="response" gradientUnits="userSpaceOnUse" x2="0" y2="40">
      <stop stop-color="var(--color-warning)"/><stop offset="1" stop-color="#dc8694"/>
    </linearGradient></defs>
    ${history
      .map((v, i) => {
        const h = (v / Math.max(...history, 1)) * 40;
        return `<rect x="${4 * i}" y="${40 - h}" width="2.6" height="${h}" rx="1.3" fill="url(#response)"/>`;
      })
      .join("")}
  </svg>`;
  const unit = (t) =>
    `<span class="text-xl font-medium tracking-normal text-slate-400">${t}</span>`;
  return `<section class="grid grid-cols-2 gap-3 md:gap-5 lg:grid-cols-4">${[
    [
      site ? Activity : Globe,
      "bg-online/15 text-online",
      site ? "Uptime" : "Websites online",
      site
        ? percentage == null
          ? "—"
          : Number(percentage.toFixed(2)) + "%"
        : `${online.length} ${unit("/ " + total)}`,
      site ? uptime(site, true) : siteBars(group),
      site ? period : "Latest status",
    ],
    [
      Users,
      "bg-accent/10 text-accent",
      "Visits",
      number(visits.length ? sum(visits) : null),
      spark(visits, "var(--color-accent)", "traffic"),
      period,
    ],
    [
      Mail,
      "bg-mail/10 text-mail",
      "Emails sent",
      number(mail.length ? sum(mail) : null),
      spark(mail, "var(--color-mail)", "mail"),
      period,
    ],
    [
      Timer,
      "bg-warning/10 text-warning",
      site ? "Response" : "Avg. response",
      number(speed) + " " + unit("ms"),
      bars,
      site ? "Latest check" : "Online sites, latest check",
    ],
  ]
    .map(
      ([node, color, label, value, chart, hint]) =>
        /* HTML */ `<div
          class="${panel} bg-linear-to-br from-white/4 to-transparent p-3 sm:px-[22px] sm:py-5"
          title="${label} · ${hint}"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="grid size-10 place-items-center rounded-xl sm:size-12 ${color}">
              ${icon(node, 25)}<span class="sr-only">${label} · ${hint}</span>
            </span>
            <span class="text-[25px] font-bold tracking-[-1.3px] sm:text-[36px]"
              >${value}</span
            >
            <div
              class="grid w-full min-h-8 place-items-center sm:min-h-10 [&>svg]:h-8 [&>svg]:w-full sm:[&>svg]:h-10"
            >
              ${chart}
            </div>
          </div>
        </div>`,
    )
    .join("")}</section>`;
}
function hours(end = Math.floor(Date.now() / 3600000) + 1) {
  const count = period === "24h" ? 24 : parseInt(period);
  const step = period === "24h" ? 1 : 24;
  return Array.from({ length: count }, (_, i) => end - (count - i) * step);
}
function periodSite(site) {
  if (period === "24h") return site;
  const range = site.ranges?.[period] ?? { traffic: null, mail: null };
  const bins = hours().map((hour) => ({ hour, total: 0, ok: 0, ms: 0 }));
  for (const h of site.hours) {
    const bin = bins[Math.floor((h.hour - bins[0].hour) / 24)];
    if (!bin) continue;
    bin.total += h.total;
    bin.ok += h.ok;
    bin.ms += h.ms || 0;
  }
  return {
    ...site,
    liveTraffic: false,
    liveMail: false,
    ...range,
    hours: bins.filter((b) => b.total),
  };
}
function uptime(s, expanded = false) {
  const size = expanded
    ? "h-8 w-full gap-0.5 sm:h-10 sm:gap-1"
    : "h-6 w-[123px] gap-0.5";
  return /* HTML */ `<div class="flex ${size}">
    ${hours()
      .map((hour, i, bins) => {
        const h = s.hours.find((r) => r.hour === hour);
        return `<span title="${date(hour * 3600000)} · ${h ? h.ok + " of " + h.total + " checks passed" : "No data"}" class="flex-1 rounded-full transition-opacity hover:opacity-70 ${!h ? "bg-slate-700" : h.ok === h.total ? "bg-online" : i === bins.length - 1 && !s.online ? "bg-offline" : "bg-warning"}"></span>`;
      })
      .join("")}
  </div>`;
}
const columns = () => [
  ["Website", (s) => s.name],
  ...(page === "overview" ? [] : [["Status", status]]),
  ["Uptime"],
  ["Response", (s) => s.ms],
  ["Visits", siteVisits],
  ["Google clicks", (s) => s.search?.[searchKey()]?.current.clicks],
  ["Emails sent", sent],
  ...(page === "overview" ? [] : [["Domain expires", days]]),
];
const columnIcons = {
  Website: Globe,
  Status: Radio,
  Uptime: Activity,
  Response: Timer,
  Visits: Users,
  "Emails sent": Mail,
  "Domain expires": CalendarClock,
};
function columnIcon(label) {
  const symbol = label === "Google clicks"
    ? `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 48 48">
        <path fill="#FFC107" d="M43.6 20H24v8h11.3A12 12 0 1 1 32 15l5.7-5.7A20 20 0 1 0 44 24c0-1.3-.1-2.7-.4-4Z"/>
        <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8A12 12 0 0 1 32 15l5.7-5.7A20 20 0 0 0 6.3 14.7Z"/>
        <path fill="#4CAF50" d="M24 44c5.1 0 9.8-2 13.3-5.1l-6.2-5.3A12 12 0 0 1 12.8 28l-6.5 5A20 20 0 0 0 24 44Z"/>
        <path fill="#1976D2" d="M43.6 20H24v8h11.3a12 12 0 0 1-4.2 5.6l6.2 5.3A20 20 0 0 0 44 24c0-1.3-.1-2.7-.4-4Z"/>
      </svg>`
    : icon(columnIcons[label], 19);
  return `<span title="${label}" class="inline-flex items-center gap-1">
    ${symbol}<span class="sr-only">${label}</span>
  </span>`;
}
const mobileColumns = {
  Website: "max-md:w-[46%] max-md:pl-3 max-md:[&_button]:justify-start",
  Visits: "max-md:w-[16%]",
  "Google clicks": "max-md:w-[22%]",
  "Emails sent": "max-md:w-[16%]",
};
function columnHeader([label, fn]) {
  const active = sort === label;
  const order = direction === 1 ? "ascending" : "descending";
  const indicator = active
    ? icon(ChevronDown, 14, direction === 1 ? "rotate-180" : "")
    : label === "Website" ? icon(ArrowUpDown, 13) : "";
  return `<th scope="col" ${active ? `aria-sort="${order}"` : ""}
    class="font-semibold md:px-3 md:py-3 md:first:pl-6 ${mobileColumns[label] ?? "max-md:hidden"}">
    ${fn ? `<button data-sort="${label}" class="flex items-center gap-1 hover:text-accent max-md:h-11 max-md:w-full max-md:justify-center ${active ? "text-accent" : ""}">
      ${columnIcon(label)}${indicator}
    </button>` : columnIcon(label)}
  </th>`;
}
function table() {
  return /* HTML */ `<section class="${panel}">
    ${page === "overview" ? '<h2 class="sr-only">Websites</h2>' : `<div
      class="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-6"
    >
      <h2 class="flex items-center gap-2 font-semibold text-muted" title="Websites">
        ${icon(Globe, 22)}<span class="sr-only">Websites</span>${sites.length}
      </h2>
      <div class="flex min-w-0 flex-1 justify-end gap-3 text-sm">
        <label
          class="flex min-w-0 items-center gap-2 rounded-lg border border-line px-3 text-slate-400 focus-within:ring-2 focus-within:ring-violet-300"
          >${icon(Search)}<input
            type="search"
            aria-label="Search websites"
            placeholder="Search"
            class="w-full min-w-0 text-slate-100 outline-none placeholder:text-slate-400 sm:w-44"
            value="${escape(search)}" /></label
        ><label
          class="relative flex shrink-0 items-center rounded-lg border border-line px-3 font-semibold shadow-xs"
          >${icon(SlidersHorizontal, 15)}<select
            aria-label="Filter by status"
            class="-mx-7 cursor-pointer appearance-none py-2 pr-9 pl-9 outline-violet-400"
          >
            ${["all", "online", "offline", "stale"].map((v) => `<option value="${v}" ${filter === v ? "selected" : ""}>${v === "all" ? "All" : title(v)}</option>`).join("")}</select
          >${icon(ChevronDown, 15, "pointer-events-none")}</label
        >
      </div>
    </div>`}
    <div class="overflow-auto">
      <table
        class="w-full text-left text-sm tabular-nums max-md:table-fixed md:text-[15px] md:whitespace-nowrap"
      >
        <thead
          class="border-y border-line bg-raised/60 text-[13px] font-semibold text-muted"
        >
          <tr>
            ${columns().map(columnHeader).join("")}
            <th class="max-md:hidden"></th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>
  </section>`;
}
const siteURL = (s) => "#websites/" + encodeURIComponent(s.name);
function statusDot(s) {
  const state = status(s);
  const color = statusColor[state];
  return `<span class="size-2.5 shrink-0 rounded-full ${color}" title="${title(state)}"><span class="sr-only">${title(state)} </span></span>`;
}
const probeTime = (s) => s.ms == null ? "—" : `${s.ms} ms`;
function rows() {
  const overview = page === "overview";
  const list = overview ? [...sites] : sites.filter(
    (s) =>
      (filter === "all" || filter === status(s)) &&
      s.name.includes(search.toLowerCase().trim()),
  );
  const fn = columns().find((c) => c[0] === sort)?.[1];
  if (fn)
    list.sort((a, b) => {
      const left = fn(a), right = fn(b);
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      return direction * String(left).localeCompare(String(right), "en", { numeric: true });
    });
  const expiry = (s) => days(s) != null && days(s) <= 30
    ? `<span class="inline-flex items-center gap-1.5 font-semibold text-warning">${icon(TriangleAlert, 16)}${expires(s)}</span>`
    : expires(s);
  $("tbody").innerHTML =
    list
      .map(
        (s) =>
          /* HTML */ `<tr
            data-site
            class="cursor-pointer border-b border-line font-medium last:border-0 hover:bg-accent/5 md:[&_td]:px-3 md:[&_td]:py-[17px] max-md:[&_td]:py-3 max-md:[&_td:not(:first-child)]:text-center max-md:[&_td]:[overflow-wrap:anywhere]"
          >
            <td class="max-md:pl-3 max-md:pr-1 max-md:text-[13px]">
              <a href="${siteURL(s)}" class="inline-flex max-w-full items-center gap-2 font-semibold hover:underline md:ml-3">
                ${overview ? statusDot(s) : `<span class="flex md:hidden">${statusDot(s)}</span>`}
                <span class="min-w-0">${escape(s.name).replaceAll(".", "<wbr>.")}</span>
              </a>
              ${overview
                ? `<small class="ml-[18px] flex items-center gap-1 text-xs text-muted md:hidden" title="Latest HTTPS probe response time">${icon(Timer, 13)}<span class="sr-only">Response time</span>${probeTime(s)}</small>`
                : `<small class="ml-[18px] flex items-center gap-1 text-xs text-muted md:hidden" title="Domain expires">${icon(CalendarClock, 13)}${expiry(s)}</small>`}
            </td>
            ${overview ? "" : `<td class="max-md:hidden">${badge(s)}</td>`}
            <td class="max-md:hidden">${uptime(s)}</td>
            <td class="max-md:hidden">${probeTime(s)}</td>
            <td>${number(siteVisits(s))}</td>
            <td>${googleClicks(s.search)}</td>
            <td>${number(sent(s))}</td>
            ${overview ? "" : `<td class="max-md:hidden">${expiry(s)}</td>`}
            <td class="max-md:hidden">
              ${icon(ChevronRight, 17, "mr-3 text-slate-400")}
            </td>
          </tr>`,
      )
      .join("") ||
    `<tr><td colspan="${columns().length + 1}" class="p-8 text-center">No matching websites</td></tr>`;
}

function incidents(items, compact = false) {
  return (
    items
      .map(({ site: s, kind, reason, start, end }) => {
        const urgent = kind === "offline",
          color = end
            ? "bg-online/10 text-online"
            : urgent
              ? "bg-offline/10 text-offline"
              : "bg-warning/10 text-warning";
        const message =
          end && kind === "domain"
            ? "Domain renewal warning"
            : urgent
              ? "Website offline"
              : kind === "domain"
                ? "Domain " +
                  (days(s) > 0 ? "expires in " : "") +
                  expires(s).toLowerCase()
                : escape(reason);
        return /* HTML */ `<${compact ? "div" : `a href="${siteURL(s)}"`}
          class="flex w-full items-center gap-3 border-t border-line px-5 py-4 text-left text-sm hover:bg-raised/70 sm:px-6"
        >
          <span
            class="grid size-9 shrink-0 place-items-center rounded-full ${color}"
            >${icon(end ? CircleCheck : urgent ? CircleAlert : TriangleAlert, 19)}</span
          ><span class="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1"
            ><strong class="font-semibold">${message}</strong
            ><span class="${muted}"
              >${compact ? escape(reason) : escape(s.name)}</span
            ></span
          ><span
            class="flex flex-wrap justify-end gap-x-5 gap-y-1 ${muted}"
            title="${date(start)}"
            >${end ? "Resolved" : urgent ? pill("Active", "bg-offline/10 text-offline") : pill("Warning", "bg-warning/10 text-warning")}<span
              class="my-auto text-right sm:w-20"
              >${relative(start)}</span
            ></span
          >${compact ? "" : icon(ChevronRight, 16, "text-slate-400")}
        </${compact ? "div" : "a"}>`;
      })
      .join("") ||
    '<p class="p-6 text-sm text-muted">No incidents</p>'
  );
}
function log() {
  const all = page === "incidents";
  const items = all ? events : events.filter((e) => !e.end).slice(0, 3);
  if (!all && !items.length) return "";
  return /* HTML */ `<section class="${panel}">
    <h2 class="sr-only">${all ? "Incident history" : "Recent incidents"}</h2>
    ${all ? "" : `<a class="flex items-center justify-between px-5 py-4 text-muted hover:text-accent" href="#incidents" title="All incidents" aria-label="All incidents">${icon(TriangleAlert, 22)}${icon(ArrowRight, 20)}</a>`}
    ${incidents(items)}
  </section>`;
}
const dialog = $("dialog");
function modal(label, body) {
  dialog.innerHTML = `<div class="mb-5 flex items-center justify-between gap-3"><h2 class="${heading}">${label}</h2><button aria-label="Close" class="rounded-lg p-2 hover:bg-raised">${icon(X, 19)}</button></div>${body}`;
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.showModal();
}

let aiRequest = 0;
async function showAI(container, site, period) {
  const request = ++aiRequest;
  try {
    let data;
    if (preview) {
      const days = period === "24h" ? 1 : parseInt(period);
      data = {
        OpenAI: { crawls: 4 * days, referrals: days },
        Anthropic: { crawls: 2 * days, referrals: 0 },
        Perplexity: { crawls: days, referrals: days },
        Gemini: { crawls: null, referrals: 0 },
      };
    } else {
      const response = await fetch(
        "/api/ai?" + new URLSearchParams({ site, period }),
        { cache: "no-store" },
      );
      if (!response.ok) throw Error();
      data = await response.json();
    }
    if (!data) throw Error();
    if (request !== aiRequest) return;
    delete container.dataset.stale;
    const html = Object.entries(data)
      .map(([provider, row]) => `<div class="min-w-0 text-xs tabular-nums">
        <h3 class="mb-0.5 font-semibold">${escape(provider)}</h3>
        <span class="text-muted"><b class="text-online">${number(row.crawls)}</b> ${row.crawls === 1 ? "crawl" : "crawls"} · <b class="text-accent">${number(row.referrals)}</b> ${row.referrals === 1 ? "referral" : "referrals"}</span>
      </div>`)
      .join("");
    if (container.innerHTML !== html) container.innerHTML = html;
  } catch {
    if (request !== aiRequest) return;
    if (container.childElementCount) container.dataset.stale = "true";
    else container.textContent = "AI traffic is unavailable.";
  }
}

const searchKey = () => period === "24h" ? period : period.slice(0, -1);
function googleClicks(report) {
  const selected = report?.[searchKey()];
  if (!selected) return "—";
  const clicks = selected.current.clicks;
  const before = selected.previous.clicks;
  const change = before ? Math.round((clicks / before - 1) * 100) : null;
  const color = change > 0 ? "text-online" : change < 0 ? "text-offline" : "text-muted";
  const trend = change == null ? "" : `<small class="max-md:block md:ml-1 ${color}">${change > 0 ? "+" : ""}${change}%</small>`;
  return `${number(clicks)}${trend}${report.failed || selected.failed ? ' <small class="text-warning">stale</small>' : ""}`;
}

let metric = "clicks";
function googleSearch(report) {
  if (!report?.end && !report?.["24h"])
    return report?.failed
      ? "Sync failed. Check property access."
      : "No Search Console data yet.";
  const searchPeriod = searchKey();
  const selected = report[searchPeriod];
  const toolbar = `<p class="${muted}">${report.failed || selected?.failed ? "Sync failed · " : ""}${searchPeriod === "24h" ? "Hourly · PT · Preliminary" : report.end ? "Through " + escape(report.end) + " · PT" : ""}</p>`;
  if (!selected) return toolbar + '<p class="mt-4">Data unavailable.</p>';
  const { ai, queries, pages } = selected;
  function top(label, rows, color, showPosition = false) {
    if (!rows) return `<div>${label} · Unavailable</div>`;
    const max = Math.max(1, ...rows.map((row) => row.clicks));
    const columns = showPosition
      ? "grid grid-cols-[1fr_5.25rem_3rem] items-baseline gap-2"
      : "grid grid-cols-[1fr_3rem] items-baseline gap-2";
    return `<div class="min-w-0"><div class="${columns} mb-4 text-right text-xs text-muted">
      <h3 class="text-left text-sm font-semibold text-slate-100">${label}</h3>
      ${showPosition ? "<span>Avg. position</span>" : ""}<span>Clicks</span>
    </div>
      ${
        rows
          .map(
            ({ keys, clicks, position }) => `<div class="mt-3">
        <div class="${columns} mb-1 text-right tabular-nums">
          <span class="truncate text-left" title="${escape(keys[0])}">${escape(keys[0])}</span>
          ${showPosition ? `<span>${value("position", position)}</span>` : ""}
          <strong>${number(clicks)}</strong>
        </div>
        <div class="h-1.5 rounded-full bg-raised"><div class="h-full rounded-full ${color}" style="width:${(100 * clicks) / max}%"></div></div>
      </div>`,
          )
          .join("") || "No results"
      }</div>`;
  }
  return `${toolbar}
    ${searchChart(report, searchPeriod, metric)}
    <div class="flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-raised/70 p-4">
      <strong>Google AI</strong><span>${number(ai?.clicks)} clicks</span><span>${number(ai?.impressions)} impressions</span><span>${value("ctr", ai?.ctr)} CTR</span>
    </div>
    <div class="mt-6 grid gap-6 md:grid-cols-2 md:gap-10">
      ${top("Top queries", queries, "bg-accent", true)}
      ${top("Top pages", pages, "bg-online")}
    </div>`;
}

function details(s) {
  const history = events.filter((e) => e.site === s);
  const info = {
    "Last checked": date(s.checked),
    "HTTPS response": s.online ? s.ms + " ms" : escape(s.reason ?? "Offline"),
    "Domain expiration": s.expires ? date(s.expires) : "Unavailable",
    "Traffic source": s.liveTraffic
      ? "Cloudflare Web Analytics (live)"
      : "Hourly history",
    "Stored traffic hours": `${s.coverage.traffic} / ${s.coverage.required}`,
    "Email source": s.parent
      ? "Parent zone"
      : s.liveMail
        ? "Cloudflare (live)"
        : "Hourly history",
    "Stored email hours": s.parent
      ? "—"
      : `${s.coverage.mail} / ${s.coverage.required}`,
    [`Page views · ${period}`]: number(
      s.traffic ? sum(s.traffic.map((t) => t.views)) : null,
    ),
    [`Sent / delivered / failed · ${period}`]: s.parent
      ? "—"
      : !s.mail
        ? "Incomplete data"
        : sent(s) == null
          ? "—"
          : [s.mail.sent, s.mail.delivered, s.mail.failed].join(" / "),

  };
  const section = (node, name, body) => `<section class="${panel} p-5 sm:p-6">
    <h2 class="mb-4 text-muted" title="${name}">${icon(node, 23)}<span class="sr-only">${name}</span></h2>${body}</section>`;
  return `<div class="flex flex-wrap items-center gap-3">
    ${badge(s)}
    <span class="${muted}">${relative(s.checked)}</span>
    <a class="${violet} ml-auto text-sm font-semibold hover:underline"
       target="_blank" rel="noopener noreferrer" href="https://${escape(s.name)}/" title="Open website" aria-label="Open website">${icon(ExternalLink, 21)}</a>
  </div>
  ${cards(s)}
  <section class="${panel} p-4 sm:p-6" aria-label="Visitor analytics" id="insights">Loading visitor analytics…</section>
  <section class="${panel} flex items-center gap-4 px-4 py-3 sm:px-6">
    <h2 class="shrink-0 text-muted" title="AI traffic · ${period}">${icon(Bot, 20)}<span class="sr-only">AI traffic · ${period}</span></h2>
    <div id="ai-traffic" aria-live="polite" class="grid flex-1 grid-cols-2 gap-3 text-sm md:grid-cols-4 data-stale:after:text-warning data-stale:after:content-['Stale']">Loading AI traffic…</div>
  </section>
  ${section(Search, "Google Search Console", `<div id="google-search" class="text-sm">${googleSearch(s.search)}</div>`)}
  ${history.length ? `<section class="${panel}">
    <h2 class="p-5 text-muted" title="Incident history">${icon(TriangleAlert, 22)}<span class="sr-only">Incident history</span></h2>
    ${incidents(history, true)}
  </section>` : ""}
  ${section(
    Activity, "Monitoring",
    `<dl class="grid gap-x-10 gap-y-2 text-sm lg:grid-flow-col lg:grid-rows-5">${Object.entries(info)
      .map(
        ([k, v]) =>
          `<div class="flex justify-between gap-3"><dt class="text-muted">${k}</dt><dd class="text-right font-semibold">${v}</dd></div>`,
      )
      .join("")}</dl>`,
  )}`;
}
function render() {
  const detail = location.hash.startsWith("#websites/");
  const route = location.hash.slice(1);
  page = detail ? "websites" : Object.hasOwn(pages, route) ? route : "overview";
  sites = snapshots.map(periodSite);
  const selected = detail && sites.find((s) => siteURL(s) === location.hash);
  $("#back").hidden = !detail;
  $("#back").innerHTML = icon(ArrowLeft, 21);
  $("h1").className = detail
    ? "min-w-0 flex-1 text-xl font-bold tracking-tight [overflow-wrap:anywhere] max-md:basis-3/4"
    : "sr-only";
  $("#time").hidden = detail;
  $("#period").classList.toggle("hidden", page === "incidents");
  $("#period")
    .querySelectorAll("button")
    .forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        String(button.textContent === period),
      ),
    );
  const label = detail ? (selected?.name ?? "Website not found") : title(page);
  $("h1").textContent = label;
  document.title = label + " · Kompozitor Monitor";
  events = sites
    .flatMap((site) => site.incidents.map((i) => ({ ...i, site })))
    .sort((a, b) => Number(!!a.end) - Number(!!b.end) || b.start - a.start);
  const count = events.filter((i) => !i.end).length;
  $("nav").innerHTML = Object.entries(pages)
    .map(
      ([key, node]) =>
        /* HTML */ `<a
          href="#${key}"
          title="${title(key)}" aria-label="${title(key)}" aria-current="${key === page ? "page" : "false"}"
          class="relative flex w-11 items-center justify-center border-b-[3px] hover:text-accent ${key === page ? violet + " border-accent" : "border-transparent text-slate-100"}"
          >${icon(node, 23)}${key === "incidents" && count ? '<span class="absolute top-2 right-0 rounded-full bg-offline px-1.5 text-xs leading-4 text-canvas font-bold">' + count + "</span>" : ""}</a
        >`,
    )
    .join("");
  $("#bell").innerHTML =
    icon(Bell, 21) +
    (count
      ? '<span class="absolute top-1 right-1 size-2.5 rounded-full border-2 border-panel bg-offline"></span>'
      : "");
  const content = $("#content");
  const key = selected ? `${selected.name}:${period}` : "";
  if (selected) {
    const next = document.createElement("template");
    next.innerHTML = details(selected);
    // Keep live panels until their independent requests finish.
    if (content.dataset.detail === key) {
      for (const id of ["#insights", "#ai-traffic"])
        next.content.querySelector(id).replaceWith($(id));
    }
    content.replaceChildren(next.content);
  } else {
    content.innerHTML = detail
      ? "<p>This website is not monitored.</p>"
      : (page === "overview" ? cards() : "") +
        (page !== "incidents" ? table() : "") +
        (page !== "websites" ? log() : "");
  }
  content.dataset.detail = key;
  if (selected) {
    showInsights($("#insights"), selected, period, escape);
    showAI($("#ai-traffic"), selected.name, period);
    const google = $("#google-search");
    google.onclick = (event) => {
      const button = event.target.closest("[data-metric]");
      if (!button) return;
      metric = button.dataset.metric;
      google.innerHTML = googleSearch(selected.search);
      google
        .querySelector("[data-metric][aria-pressed=true]")
        .focus({ preventScroll: true });
    };
  }
  if (!detail && page !== "incidents") rows();
  if ($("select")) {
    $("select").onchange = (e) => {
      filter = e.target.value;
      rows();
    };
    $("input").oninput = (e) => {
      search = e.target.value;
      rows();
    };
  }
  const visible = detail ? (selected ? [selected] : []) : sites;
  $("#time").textContent = visible.length
    ? relative(Math.min(...visible.map((s) => s.checked)))
    : "";
  const missing = [
    visible.some((s) => !s.traffic) && "traffic",
    visible.some((s) => !s.parent && !s.mail) && "email",
  ]
    .filter(Boolean)
    .join(" and ");
  $("#notice").textContent = visible.some(stale)
    ? "Checks overdue. Status may be out of date."
    : !sites.length && !detail
      ? "No sites discovered yet. Check the scheduled Worker."
      : page !== "incidents" && missing
        ? `Incomplete ${missing} data · ${period}`
        : "";
}
document.addEventListener("click", (e) => {
  const item = e.target.closest("[data-site]"),
    column = e.target.closest("[data-sort]");
  if (item && !e.target.closest("a")) item.querySelector("a").click();
  if (e.target.closest("dialog a")) dialog.close();
  if (column) {
    const next = column.dataset.sort;
    direction = sort === next ? -direction : ["Visits", "Google clicks", "Emails sent"].includes(next) ? -1 : 1;
    sort = next;
    render();
    $(`[data-sort="${sort}"]`).focus({ preventScroll: true });
  }
  if (e.target === dialog) dialog.close();
});
$("#info").innerHTML = icon(Info, 17);
$("#info").onclick = () =>
  modal(
    "Kompozitor Monitor",
    /* HTML */ `<p class="text-sm leading-6">
      ${preview ? "Preview with illustrative data." : "Read-only monitoring via Cloudflare Access."}
      HTTPS checks run every five minutes. Traffic and email data cover the last
      24 hours, 7 days or 28 days. All email views and the 24h and 7d traffic
      views request unsampled data on refresh. If unavailable, they use complete
      hourly history, like the 28d traffic view. Cloudflare Web Analytics counts
      visits and page views for the root and www hostnames, excluding detected
      bots. Visits are not unique people. Email counts include new outbound mail
      from Cloudflare Email Sending and Email Routing, not forwards or replies.
      A dash means no detected mail setup or missing data. Uptime bars show
      hourly results for 24h and daily results for longer periods: green for all
      checks passed, amber for failures, red for an active outage and gray for
      missing data.
    </p>`,
  );
$("#bell").onclick = () =>
  modal(
    "Notifications",
    '<div class="-mx-5">' + incidents(events.filter((i) => !i.end)) + "</div>",
  );
const refresh = $("#refresh");
async function load() {
  if (refresh.disabled) return;
  refresh.disabled = true;
  refresh.innerHTML = icon(RefreshCw, 19, "animate-spin");
  try {
    if (preview) {
      snapshots = (await import("./demo.mjs")).demo();
      await new Promise((r) => setTimeout(r, 250));
    } else {
      const response = await fetch("/api/sites", { cache: "no-store" });
      if (!response.ok) throw Error();
      snapshots = await response.json();
    }
    render();
  } catch (err) {
    console.error(err);
    $("#notice").textContent =
      "Could not refresh monitoring data. Check your connection or sign in again.";
    if (!sites.length) $("#content").innerHTML = "";
  } finally {
    refresh.disabled = false;
    refresh.innerHTML = icon(RefreshCw, 19);
  }
}
$("#notice").className =
  "not-empty:mb-5 not-empty:rounded-lg not-empty:bg-warning/10 not-empty:text-warning not-empty:p-3 text-sm";
$("#mode").textContent = preview ? "Sample data" : "";
$("#period").onclick = (e) => {
  if (!e.target.matches("button")) return;
  period = e.target.textContent;
  render();
};
refresh.onclick = load;
window.onhashchange = () => {
  window.scrollTo(0, 0);
  render();
};
setInterval(() => {
  if (!document.hidden && !dialog.open && !$("input:focus")) load();
}, 60000);
load();
