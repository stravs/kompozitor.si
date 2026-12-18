import {
  createElement,
  LayoutDashboard,
  Globe,
  TriangleAlert,
  Bell,
  RefreshCw,
  Users,
  Mail,
  Timer,
  Search,
  ChevronDown,
  ChevronRight,
  ArrowRight,
  CircleCheck,
  CircleAlert,
  X,
  TreePine,
  Leaf,
  Flower2,
  ArrowUpDown,
  SlidersHorizontal,
} from "lucide";
import { day } from "../model.mjs";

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
  "min-w-0 overflow-hidden rounded-2xl border border-[#e1e4eb] bg-white shadow-[0_2px_4px_#19244304]";
const heading = "text-[19px] font-bold tracking-[-.45px]";
const muted = "text-[13px] font-medium text-slate-500";
const violet = "text-[#6042df]";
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
const visitors = (s) =>
  s.traffic ? sum(s.traffic.map((t) => t.visitors)) : null;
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
let sites = [],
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
      ? "bg-slate-100 text-slate-500"
      : s.online
        ? "bg-[#e6f8ef] text-[#098858]"
        : "bg-[#ffeded] text-[#dc3843]",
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
        <stop stop-color="${color}" stop-opacity=".22" />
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
function cards() {
  const online = sites.filter((s) => status(s) === "online");
  const total = sites.length;
  const series = (key, metric) => {
    if (!total || sites.some((s) => !s[key] || stale(s))) return [];
    const rows = sites.flatMap((s) =>
      key === "mail" ? s.mail.hourly : s.traffic,
    );
    return Array.from({ length: 24 }, (_, i) => {
      const hour = Math.floor(sites[0].synced / 3600000) - 24 + i;
      return sum(rows.filter((r) => r.hour === hour).map((r) => r[metric]));
    });
  };
  const visits = series("traffic", "visitors"),
    mail = series("mail", "count");
  const speed = online.length
    ? Math.round(sum(online.map((s) => s.ms)) / online.length)
    : null;
  const history = hours().map((hour) => {
    const rows = sites.flatMap((s) => s.hours).filter((h) => h.hour === hour);
    return sum(rows.map((r) => r.ms || 0)) / sum(rows.map((r) => r.ok)) || 0;
  });
  const ring = /* HTML */ `<svg
    viewBox="0 0 44 44"
    class="size-[50px] -rotate-90"
    aria-hidden="true"
  >
    <circle
      cx="22"
      cy="22"
      r="18"
      stroke="#e9edf2"
      stroke-width="5"
      fill="none"
    />
    <circle
      cx="22"
      cy="22"
      r="18"
      pathLength="100"
      stroke="#15b77b"
      stroke-width="5"
      fill="none"
      stroke-linecap="round"
      stroke-dasharray="${total ? (100 * online.length) / total : 0} 100"
    />
  </svg>`;
  const bars = /* HTML */ `<svg
    viewBox="0 0 96 40"
    preserveAspectRatio="none"
    class="h-10 w-[43%]"
    aria-hidden="true"
  >
    ${history
      .map((v, i) => {
        const h = (v / Math.max(...history, 1)) * 40;
        return `<rect x="${4 * i}" y="${40 - h}" width="2.6" height="${h}" rx="1.3" fill="#ffa346"/>`;
      })
      .join("")}
  </svg>`;
  const unit = (t) =>
    `<span class="text-xl font-medium tracking-normal text-slate-400">${t}</span>`;
  return `<section class="grid grid-cols-2 gap-3 md:gap-5 lg:grid-cols-4">${[
    [
      Globe,
      "bg-emerald-50 text-emerald-600",
      "Websites online",
      `${online.length} ${unit("/ " + total)}`,
      ring,
      "Latest status",
    ],
    [
      Users,
      "bg-violet-50 text-violet-600",
      "Visitors",
      number(visits.length ? sum(visits) : null),
      spark(visits, "#8052fa", "traffic"),
      "24h",
    ],
    [
      Mail,
      "bg-blue-50 text-blue-600",
      "Emails sent",
      number(mail.length ? sum(mail) : null),
      spark(mail, "#3986ff", "mail"),
      "24h",
    ],
    [
      Timer,
      "bg-orange-50 text-orange-500",
      "Avg. response",
      number(speed) + " " + unit("ms"),
      bars,
      "Online sites, latest check",
    ],
  ]
    .map(
      ([node, color, label, value, chart, hint]) =>
        /* HTML */ `<div
          class="${panel} p-3 sm:px-[22px] sm:py-5"
          title="${hint}"
        >
          <div
            class="flex items-center gap-1.5 text-xs min-h-9 sm:gap-2.5 font-semibold text-[#494f62] sm:text-[15px]"
          >
            <span
              class="grid size-6 sm:size-8 shrink-0 place-items-center rounded-[10px] ${color}"
              >${icon(node, 19)}</span
            >${label}${hint === "24h" ? '<span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-500">24h</span>' : ""}
          </div>
          <div class="mt-2 sm:mt-4 flex h-12 items-center justify-between">
            <span class="text-[25px] font-bold tracking-[-1.3px] sm:text-[36px]"
              >${value}</span
            >
            <div
              class="contents max-sm:[&_svg]:max-w-[35%] max-sm:[&_svg]:max-h-8"
            >
              ${chart}
            </div>
          </div>
        </div>`,
    )
    .join("")}</section>`;
}
function logo(name) {
  const [color, mark] = {
    "arborbled.si": ["bg-[#154c38] text-white", icon(TreePine, 22)],
    "nature-nook.si": ["bg-[#dcebc9] text-[#43694a]", icon(Leaf, 22)],
    "bton.si": [
      "bg-[#252632] text-white",
      '<b class="text-[21px] tracking-tighter">b.</b>',
    ],
    "roseinwinter.com": ["bg-[#ffe1e7] text-[#b63d62]", icon(Flower2, 23)],
  }[name] || ["bg-slate-700 text-white", escape(name[0].toUpperCase())];
  return `<span class="grid size-9 shrink-0 place-items-center rounded-[10px] ${color}">${mark}</span>`;
}
const hours = () =>
  Array.from(
    { length: 24 },
    (_, i) => Math.floor(Date.now() / 3600000) - 23 + i,
  );
function uptime(s) {
  return /* HTML */ `<div class="flex h-[23px] w-[123px] gap-[2px]">
    ${hours()
      .map((hour) => {
        const h = s.hours.find((r) => r.hour === hour);
        return `<span title="${date(hour * 3600000)} · ${h ? h.ok + " of " + h.total + " checks passed" : "No data"}" class="flex-1 rounded-[2px] ${!h ? "bg-slate-200" : h.ok === h.total ? "bg-[#36c293]" : h.hour === Math.floor(s.checked / 3600000) && !s.online ? "bg-red-500" : "bg-amber-400"}"></span>`;
      })
      .join("")}
  </div>`;
}
const columns = [
  ["Website", (s) => s.name],
  ["Status", status],
  ["Uptime", "24h"],
  ["Response", (s) => s.ms],
  ["Visitors", visitors, "24h"],
  ["Emails sent", (s) => s.mail?.sent, "24h"],
  ["Domain expires", days],
];
function table() {
  return /* HTML */ `<section class="${panel}">
    <div
      class="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-6"
    >
      <h2 class="${heading}">
        Websites
        <span
          class="ml-1 rounded-md bg-slate-100 px-2 py-0.5 align-middle text-[13px] font-semibold text-slate-500"
          >${sites.length}</span
        >
      </h2>
      <div class="flex w-full gap-3 text-sm sm:w-auto">
        <label
          class="flex min-w-0 items-center gap-2 rounded-lg border border-[#dfe2ea] px-3 text-slate-400 focus-within:ring-2 focus-within:ring-violet-300"
          >${icon(Search)}<input
            type="search"
            aria-label="Search websites"
            placeholder="${matchMedia("(max-width: 480px)").matches ? "Search..." : "Search websites..."}"
            class="w-full min-w-0 text-slate-800 outline-none placeholder:text-slate-400 sm:w-44"
            value="${escape(search)}" /></label
        ><label
          class="relative flex shrink-0 items-center rounded-lg border border-[#dfe2ea] px-3 font-semibold shadow-xs"
          >${icon(SlidersHorizontal, 15)}<select
            aria-label="Filter by status"
            class="-mx-7 cursor-pointer appearance-none py-2 pr-9 pl-9 outline-violet-400"
          >
            ${["all", "online", "offline", "stale"].map((v) => `<option value="${v}" ${filter === v ? "selected" : ""}>${v === "all" ? "All statuses" : title(v)}</option>`).join("")}</select
          >${icon(ChevronDown, 15, "pointer-events-none")}</label
        >
      </div>
    </div>
    <div class="overflow-auto">
      <table
        class="w-full max-md:block text-left text-[15px] whitespace-nowrap"
      >
        <thead
          class="max-md:hidden border-y border-[#e9ebf1] bg-[#f9fafc] text-[13px] font-semibold text-[#626a7e]"
        >
          <tr>
            ${columns.map(([label, fn, hint]) => `<th class="px-3 py-3 font-semibold first:pl-6">${typeof fn === "function" ? `<button data-sort="${label}" class="flex items-center gap-1.5 hover:text-violet-600">${label} ${hint ? `<span class="font-medium text-slate-400">${hint}</span>` : ""}${sort === label ? icon(ChevronDown, 14, direction === 1 ? "rotate-180" : "") : label === "Website" ? icon(ArrowUpDown, 13) : ""}</button>` : label + ' <span class="font-medium text-slate-400">24h</span>'}</th>`).join("")}
            <th></th>
          </tr>
        </thead>
        <tbody class="max-md:block"></tbody>
      </table>
    </div>
  </section>`;
}
function rows() {
  const list = sites.filter(
    (s) =>
      (filter === "all" || filter === status(s)) &&
      s.name.includes(search.toLowerCase().trim()),
  );
  const fn = columns.find((c) => c[0] === sort)?.[1];
  if (fn)
    list.sort(
      (a, b) =>
        direction *
        String(fn(a)).localeCompare(String(fn(b)), "en", { numeric: true }),
    );
  $("tbody").innerHTML =
    list
      .map(
        (s) =>
          /* HTML */ `<tr
            data-site="${sites.indexOf(s)}"
            class="cursor-pointer border-b border-[#eceef3] font-medium last:border-0 hover:bg-violet-50/50 md:[&_td]:px-3 md:[&_td]:py-[17px] max-md:grid max-md:grid-cols-3 max-md:items-center max-md:px-5 max-md:py-4 max-md:gap-y-3 max-md:border-t max-md:border-b-0 max-md:[&_td:first-child]:col-span-2 max-md:[&_td:nth-child(2)]:justify-self-end max-md:[&_td:nth-child(3)]:hidden max-md:[&_td:nth-child(4)]:hidden max-md:[&_td:last-child]:hidden"
          >
            <td>
              <button class="md:ml-3 flex items-center gap-3 font-semibold">
                ${logo(s.name)}${escape(s.name)}
              </button>
            </td>
            <td>${badge(s)}</td>
            <td>${uptime(s)}</td>
            <td>${s.ms == null ? "—" : s.ms + " ms"}</td>
            <td>
              <small class="block text-slate-500 md:hidden"
                >Visitors · 24h</small
              >${number(visitors(s))}
            </td>
            <td>
              <small class="block text-slate-500 md:hidden">Emails · 24h</small
              >${number(s.mail?.sent)}
            </td>
            <td>
              <small class="block text-slate-500 md:hidden">Expires</small
              >${days(s) != null && days(s) <= 30 ? `<span class="inline-flex items-center gap-1.5 font-semibold text-amber-700">${icon(TriangleAlert, 16)}${expires(s)}</span>` : expires(s)}
            </td>
            <td>${icon(ChevronRight, 17, "mr-3 text-slate-400")}</td>
          </tr>`,
      )
      .join("") ||
    '<tr><td colspan="8" class="p-8 text-center">No matching websites</td></tr>';
}

function incidents(items, compact = false) {
  return (
    items
      .map(({ site: s, kind, reason, start, end }) => {
        const urgent = kind === "offline",
          color = end
            ? "bg-emerald-50 text-emerald-600"
            : urgent
              ? "bg-red-50 text-red-500"
              : "bg-amber-50 text-amber-600";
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
        return /* HTML */ `<button
          ${compact ? "disabled" : ""}
          data-site="${sites.indexOf(s)}"
          class="flex w-full disabled:cursor-default items-center gap-3 border-t border-slate-100 px-5 py-4 text-left text-sm hover:bg-slate-50 sm:px-6"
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
            >${end ? "Resolved" : urgent ? pill("Active", "bg-red-50 text-red-600") : pill("Warning", "bg-amber-50 text-amber-700")}<span
              class="my-auto text-right sm:w-20"
              >${relative(start)}</span
            ></span
          >${compact ? "" : icon(ChevronRight, 16, "text-slate-400")}
        </button>`;
      })
      .join("") ||
    '<p class="p-6 text-sm text-slate-500">No incidents to show.</p>'
  );
}
function log() {
  const all = page === "incidents";
  return /* HTML */ `<section class="${panel}">
    <div class="flex items-center justify-between px-5 py-5 sm:px-6">
      <h2 class="${heading}">
        ${all ? "Incident history" : "Recent incidents"}
      </h2>
      ${all ? '<span class="' + muted + '">Open and recently resolved</span>' : '<a class="flex items-center gap-2 text-sm font-semibold ' + violet + '" href="#incidents">View all ' + icon(ArrowRight, 16) + "</a>"}
    </div>
    ${incidents(all ? events : events.slice(0, 3))}
  </section>`;
}
const dialog = $("dialog");
function modal(label, body) {
  dialog.innerHTML = `<div class="mb-5 flex items-center justify-between gap-3"><h2 class="${heading}">${label}</h2><button aria-label="Close" class="rounded-lg p-2 hover:bg-slate-100">${icon(X, 19)}</button></div>${body}`;
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.showModal();
}

function details(s) {
  const info = {
    "Last checked": date(s.checked),
    "HTTPS response": s.online ? s.ms + " ms" : escape(s.reason),
    "Domain expiration": s.expires ? date(s.expires) : "Unavailable",
    "Visitors · 24h": number(visitors(s)),
    "Page views · 24h": number(
      s.traffic ? sum(s.traffic.map((t) => t.views)) : null,
    ),
    "Sent / delivered / failed · 24h": s.mail
      ? [s.mail.sent, s.mail.delivered, s.mail.failed].join(" / ")
      : "Unavailable",
    Monitoring: "HTTPS / every 5 minutes",
    "Renewal warning": "30 days before expiry",
  };
  modal(
    escape(s.name),
    /* HTML */ `<div class="mb-5 flex items-center justify-between">
        ${badge(s)}<a
          class="${violet} text-sm font-semibold"
          target="_blank"
          rel="noopener noreferrer"
          href="https://${escape(s.name)}/"
          >Open website</a
        >
      </div>
      <dl class="space-y-3 text-sm">
        ${Object.entries(info)
          .map(
            ([k, v]) =>
              `<div class="flex justify-between gap-3"><dt class="text-slate-500">${k}</dt><dd class="text-right font-semibold">${v}</dd></div>`,
          )
          .join("")}
      </dl>
      <h3 class="mt-6 mb-3 font-semibold">Recent incidents</h3>
      <div class="-mx-5">
        ${incidents(
          events.filter((e) => e.site === s),
          true,
        )}
      </div>`,
  );
}
function render() {
  page = Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : "overview";
  $("h1").textContent = title(page);
  events = sites
    .flatMap((site) => site.incidents.map((i) => ({ ...i, site })))
    .sort((a, b) => Number(!!a.end) - Number(!!b.end) || b.start - a.start);
  const count = events.filter((i) => !i.end).length;
  $("nav").innerHTML = Object.entries(pages)
    .map(
      ([key, node]) =>
        /* HTML */ `<a
          href="#${key}"
          class="flex items-center gap-2 border-b-[2.5px] text-sm font-semibold hover:text-violet-600 sm:text-[15px] ${key === page ? violet + " border-[#6949f4]" : "border-transparent text-[#616779]"}"
          >${icon(node, 17, "hidden sm:block")}${title(key)}${key === "incidents" && count ? '<span class="rounded-full bg-red-50 px-1.5 text-xs leading-5 text-red-600">' + count + "</span>" : ""}</a
        >`,
    )
    .join("");
  $("#bell").innerHTML =
    icon(Bell, 21) +
    (count
      ? '<span class="absolute top-1 right-1 size-2.5 rounded-full border-2 border-white bg-red-500"></span>'
      : "");
  $("#content").innerHTML =
    (page === "overview" ? cards() : "") +
    (page !== "incidents" ? table() : "") +
    (page !== "websites" ? log() : "");
  if ($("tbody")) {
    rows();
    $("select").onchange = (e) => {
      filter = e.target.value;
      rows();
    };
    $("input").oninput = (e) => {
      search = e.target.value;
      rows();
    };
  }
  $("#time").textContent = sites.length
    ? (preview ? "Sample data · " : "") +
      "Updated " +
      relative(Math.min(...sites.map((s) => s.checked)))
    : "";
  $("#notice").textContent = sites.some(stale)
    ? "Checks overdue. Status may be out of date."
    : !sites.length
      ? "No sites discovered yet. Check the scheduled Worker."
      : "";
}
document.addEventListener("click", (e) => {
  const item = e.target.closest("[data-site]"),
    column = e.target.closest("[data-sort]");
  if (item && !item.disabled) details(sites[item.dataset.site]);
  if (column) {
    direction = sort === column.dataset.sort ? -direction : 1;
    sort = column.dataset.sort;
    render();
  }
  if (e.target === dialog) dialog.close();
});
$("#profile").onclick = () =>
  modal(
    "Kompozitor Monitor",
    /* HTML */ `<p class="text-sm leading-6">
      ${preview ? "Preview with illustrative data." : "Read-only monitoring via Cloudflare Access."}
      HTTPS checks run every five minutes. Traffic and email data cover the last
      24 complete hours. Visitors are hourly unique counts added together.
      Uptime bars show hourly results: green for all checks passed, amber for
      failures, red for an active outage and gray for missing data.
    </p>`,
  );
$("#bell").onclick = () =>
  modal(
    "Notifications",
    '<div class="-mx-5">' + incidents(events.filter((i) => !i.end)) + "</div>",
  );
const refresh = $("#refresh");
async function load() {
  refresh.disabled = true;
  refresh.innerHTML = icon(RefreshCw, 16, "animate-spin") + "Refreshing";
  try {
    if (preview) {
      sites = (await import("./demo.mjs")).demo();
      await new Promise((r) => setTimeout(r, 250));
    } else {
      const response = await fetch("/api/sites", { cache: "no-store" });
      if (!response.ok) throw Error();
      sites = await response.json();
    }
    render();
  } catch (err) {
    console.error(err);
    $("#notice").textContent =
      "Could not refresh monitoring data. Check your connection or sign in again.";
    if (!sites.length) $("#content").innerHTML = "";
  } finally {
    refresh.disabled = false;
    refresh.innerHTML = icon(RefreshCw, 16) + "Refresh";
  }
}
$("#notice").className =
  "not-empty:mb-5 not-empty:rounded-lg not-empty:bg-amber-100 not-empty:p-3 text-sm";
$("#mode").textContent = preview
  ? "Preview · Sample data"
  : "Read-only · Cloudflare";
refresh.onclick = load;
window.onhashchange = () => {
  filter = "all";
  search = "";
  render();
};
setInterval(() => {
  if (!document.hidden && !dialog.open && !$("input:focus")) load();
}, 60000);
load();
