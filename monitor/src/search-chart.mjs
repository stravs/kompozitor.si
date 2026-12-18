const labels = {
  clicks: "Clicks",
  impressions: "Impressions",
  ctr: "CTR",
  position: "Avg. position",
};

export function value(key, n) {
  if (n == null) return "—";
  if (key === "ctr") return (100 * n).toFixed(2) + "%";
  if (key === "position") return n.toFixed(1);
  return n.toLocaleString("en-US");
}

export function searchChart(report, period, metric) {
  const hourly = period === "24h";
  const days = hourly ? 24 : Number(period);
  const { current, previous, series, end } = report[period];
  const controls = `<div class="my-5 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4">${Object.entries(
    labels,
  )
    .map(
      ([key, label]) => `
    <button data-metric="${key}" aria-pressed="${metric === key}" class="rounded-xl border border-line p-3 text-left hover:bg-raised/70 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent sm:px-5">
      <span class="text-sm font-semibold">${label}</span>
      <strong class="block text-2xl tracking-tight sm:text-3xl">${value(key, current[key])}</strong>
      <span class="text-xs text-muted">Previous: ${value(key, previous[key])}</span>
    </button>`,
    )
    .join("")}</div>`;
  const data = (hourly ? series : (report.daily ?? []))
    .slice(-2 * days)
    .map((row) => row?.[metric]);
  const points = data.filter((v) => v != null);
  if (!points.length)
    return (
      controls +
      '<p class="py-4 text-sm text-muted">Data unavailable for this period.</p>'
    );
  const rank = metric === "position";
  const counts = metric === "clicks" || metric === "impressions";
  const max = counts
    ? Math.ceil(Math.max(1, ...points) / 4) * 4
    : Math.max(...points, rank ? 2 : 0.01);
  const low = rank ? 1 : 0;
  const x = (i) => (1000 * i) / (days - 1);
  const y = (v) => (180 * (rank ? v - low : max - v)) / (max - low);
  const format = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const clock = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  });
  const date = (i) =>
    hourly
      ? clock.format(end + (i - days) * 3600000)
      : format.format(Date.parse(report.end) + (i - days + 1) * 86400000);
  const daily = data.slice(days),
    prior = data.slice(0, days);
  // Start a new path after missing dates rather than interpolating across gaps.
  function line(rows, color, dashed) {
    const path = rows
      .map((v, i) =>
        v == null ? "" : `${rows[i - 1] == null ? "M" : "L"}${x(i)} ${y(v)}`,
      )
      .join(" ");
    return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${dashed ? 2 : 3}" ${dashed ? 'stroke-dasharray="5 6"' : ""} stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
  }
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const n = low + ((max - low) * (rank ? i : 4 - i)) / 4;
    return `<div class="absolute w-full border-t border-line" style="top:${i * 25}%"><span class="absolute right-full mr-3 -translate-y-1/2">${value(metric, n)}</span></div>`;
  }).join("");
  return (
    controls +
    `<div class="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs font-medium text-muted">
    <span class="flex items-center gap-2"><span class="w-6 border-t-[3px] border-accent"></span>${date(0)} – ${date(days - 1)}</span>
    <span class="flex items-center gap-2"><span class="w-6 border-t-2 border-dashed border-online"></span>${date(-days)} – ${date(-1)}</span>
    ${rank ? "Lower position numbers rank higher." : ""}</div>
    <div class="relative mt-9 mr-4 mb-14 ml-16 h-44 text-xs text-muted sm:h-56" role="group" aria-label="${hourly ? "Hourly" : "Daily"} ${labels[metric]}">
      ${ticks}
      <svg aria-hidden="true" viewBox="0 0 1000 180" preserveAspectRatio="none" class="absolute inset-0 size-full overflow-visible">
        <defs><linearGradient id="search-fill" x2="0" y2="1"><stop stop-color="var(--color-accent)" stop-opacity=".2"/><stop offset="1" stop-color="var(--color-accent)" stop-opacity=".01"/></linearGradient></defs>
        ${daily.map((v, i) => (v == null || daily[i + 1] == null ? "" : `<path fill="url(#search-fill)" d="M${x(i)} 180 V${y(v)} L${x(i + 1)} ${y(daily[i + 1])} V180Z"/>`)).join("")}
        ${line(prior, "var(--color-online)", true)}${line(daily, "var(--color-accent)", false)}
      </svg>
      ${daily
        .map((v, i) => {
          const info = `${date(i)}: ${value(metric, v)} · ${date(i - days)}: ${value(metric, prior[i])}`;
          return `<button aria-label="${info}" class="group absolute top-0 h-full -translate-x-1/2 hover:z-10 focus:z-10" style="left:${x(i) / 10}%;width:${100 / (days - 1)}%">
          <span class="absolute inset-y-0 left-1/2 hidden border-l border-dashed border-slate-400 group-hover:block group-focus:block"></span>
          ${[prior[i], v].map((n, j) => (n == null ? "" : `<span class="absolute left-1/2 size-1.5 sm:size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel group-hover:size-3 group-focus:size-3 ${j ? "bg-accent" : "bg-online"}" style="top:${y(n) / 1.8}%"></span>`)).join("")}
          <span class="pointer-events-none absolute top-2 hidden w-max rounded-lg bg-canvas ring-1 ring-line p-3 text-left leading-5 text-white shadow-lg group-hover:block group-focus:block ${i < days / 2 ? "left-1/2" : "right-1/2"}">${info.replace(" · ", "<br>")}</span>
        </button>`;
        })
        .join("")}
      ${[0, 1, 2, 3]
        .map((i) => {
          const index = Math.round((i * (days - 1)) / 3);
          return `<span class="absolute top-full mt-3 -translate-x-1/2 whitespace-nowrap" style="left:${x(index) / 10}%">${hourly ? date(index).slice(-5) : date(index)}</span>`;
        })
        .join("")}
    </div>`
  );
}
