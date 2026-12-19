import { analytics, day } from "../model.mjs";
import { searchWindow } from "../combined.mjs";
function demoSearch(name, index, now) {
  const daily = Array.from({ length: 56 }, (_, i) => {
    const n = i + index * 6;
    const impressions = Math.round(
      160 + i * 3 + 54 * Math.sin(n) + 35 * Math.cos(n * 2.4),
    );
    const clicks = Math.round(impressions * (0.05 + 0.016 * Math.sin(n * 1.4)));
    return {
      clicks,
      impressions,
      ctr: clicks / impressions,
      position: 11 - i / 12 + Math.cos(n * 1.6),
    };
  });
  const report = {
    daily,
    end: new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Los_Angeles",
    }).format(now - day),
  };
  function totals(rows) {
    const sum = (key) => rows.reduce((v, r) => v + r[key], 0);
    const clicks = sum("clicks"),
      impressions = sum("impressions");
    return {
      clicks,
      impressions,
      ctr: clicks / impressions,
      position:
        rows.reduce((v, r) => v + r.position * r.impressions, 0) / impressions,
    };
  }
  for (const days of [7, 28]) {
    const current = totals(daily.slice(-days));
    const brand = name.split(".")[0];
    const top = (labels) =>
      labels.map((key, i) => ({
        keys: [key],
        position: current.position * [0.28, 0.63, 1.15, 1.8, 2.4][i],
        clicks: Math.round(current.clicks * [0.41, 0.26, 0.15, 0.08, 0.04][i]),
      }));
    report[days] = {
      current,
      previous: totals(daily.slice(-days * 2, -days)),
      ai: { clicks: days, impressions: days * 10, ctr: 0.1 },
      queries: top([
        brand,
        name,
        brand + " contact",
        brand + " reviews",
        brand + " slovenia",
      ]),
      pages: top(
        ["", "about", "contact", "services", "gallery"].map(
          (path) => "https://" + name + "/" + path,
        ),
      ),
    };
  }
  const series = daily.slice(-48).map(({ clicks, impressions, position }) => {
    clicks = Math.round(clicks / 18);
    impressions = Math.round(impressions / 18);
    return { clicks, impressions, position, ctr: clicks / impressions };
  });
  report["24h"] = {
    series,
    end: Math.floor(now / 3600000) * 3600000,
    current: totals(series.slice(24)),
    previous: totals(series.slice(0, 24)),
    ai: { clicks: 1, impressions: 10, ctr: 0.1 },
    queries: [{ keys: [name], clicks: 3, position: 2 }],
    pages: [{ keys: ["https://" + name + "/"], clicks: 5 }],
  };
  return report;
}

export function demoInsights(site, period) {
  const visits = site.traffic.reduce((n, row) => n + row.visits, 0);
  function split(names, shares, total = visits) {
    let used = 0;
    return names
      .map((label, i) => {
        const n =
          i === names.length - 1
            ? total - used
            : Math.floor((total * shares[i]) / 100);
        used += n;
        return [label, n];
      })
      .filter(([, n]) => n)
      .sort((a, b) => b[1] - a[1]);
  }
  const { clicks } = site.search[period === "24h" ? period : parseInt(period)].current;
  function searchRows(names) {
    const shares = [0.5, 0.25, 0.15, 0.07, 0.03];
    return names.map((key, i) => ({
      keys: [key],
      clicks: Math.round(clicks * shares[i]),
      impressions: Math.round(
        (clicks * shares[i]) / [0.08, 0.05, 0.009, 0.023, 0.04][i],
      ),
      position: [2.2, 5.4, 8.7, 12.6, 18.3][i],
    }));
  }
  return {
    google: {
      ...searchWindow(site.search, period),
      breakdown: {
        country: searchRows(["SI", "AT", "DE", "HR", "IT"]),
        device: searchRows(["MOBILE", "DESKTOP", "TABLET"]),
        page: searchRows(
          ["", "about", "services", "contact", "blog"].map(
            (path) => `https://${site.name}/${path}`,
          ),
        ),
        query: searchRows([
          site.name,
          "studio in Slovenia",
          "design services",
          "creative portfolio",
          "studio contact",
        ]),
      },
    },
    deviceLcp: [
      ["Mobile", 0.72],
      ["Desktop", 0.94],
      ["Tablet", 0.86],
    ],
    pageLcp: [
      ["/", 0.95],
      ["/about", 0.87],
      ["/services", 0.54],
      ["/contact", 0.91],
    ],
    countryName: split(
      ["SI", "AT", "DE", "HR", "IT", "US", "GB", "CA", "AU"],
      [49, 15, 12, 8, 6, 4, 3, 2],
    ),
    deviceType: split(["Mobile", "Desktop", "Tablet"], [61, 35]),
    userAgentBrowser: split(
      ["Chrome", "Safari", "Firefox", "Edge"],
      [51, 33, 10],
    ),
    userAgentOS: split(
      ["Android", "iOS", "Windows", "macOS", "Linux"],
      [33, 28, 21, 15],
    ),
    refererHost: split(
      [
        "google.com",
        "Direct or unknown",
        "instagram.com",
        "bing.com",
        "chatgpt.com",
      ],
      [46, 31, 13, 7],
    ),
    requestPath: split(
      ["/", "/services", "/about", "/contact", "/blog"],
      [45, 28, 14, 9],
      visits * 2,
    ),
    vitals: {
      lcpGood: 80,
      lcpNeedsImprovement: 14,
      lcpPoor: 6,
      inpGood: 61,
      inpNeedsImprovement: 8,
      inpPoor: 1,
      clsGood: 92,
      clsNeedsImprovement: 5,
      clsPoor: 3,
      ttfbGood: 71,
      ttfbNeedsImprovement: 21,
      ttfbPoor: 8,
      fcpGood: 84,
      fcpNeedsImprovement: 13,
      fcpPoor: 3,
    },
  };
}

export function demo() {
  const now = Date.now() - 120000;
  const visits = [
    6, 10, 8, 7, 12, 10, 15, 12, 9, 10, 8, 14, 16, 12, 15, 20, 16, 13, 16, 12,
    15, 19, 17, 21, 16, 18, 24, 21, 22, 27,
  ];
  const mails = [
    1, 0, 1, 2, 1, 0, 2, 3, 1, 1, 2, 1, 3, 4, 1, 0, 1, 3, 2, 1, 2, 1, 3, 2, 1,
    2, 3, 2, 4, 3,
  ];
  function series(weights, total) {
    weights = weights.slice(-24);
    let sum = 0,
      last = 0;
    return weights.map((w, i) => {
      sum += w;
      const target = Math.round(
        (sum * total) / weights.reduce((a, b) => a + b),
      );
      const count = target - last;
      last = target;
      return {
        hour: Math.floor(now / 3600000) - 24 + i,
        count,
      };
    });
  }
  function history(weights, total) {
    return Array.from({ length: 30 }, (_, i) => {
      const factor = i === 29 ? 1 : 0.6 + ((i * 7) % 13) / 16;
      return series(weights, Math.round(total * factor)).map((row) => ({
        ...row,
        hour: row.hour - (29 - i) * 24,
      }));
    }).flat();
  }
  function demoHistory(total, sent) {
    const messages = history(mails, sent);
    return history(visits, total).map(({ hour, count }, i) => ({
      hour,
      traffic: { visits: count, views: count * 2 },
      mail: {
        sent: messages[i].count,
        delivered: messages[i].count,
        failed: 0,
      },
    }));
  }
  return [
    ["arborbled.si", 420, 12, 145, 182],
    ["nature-nook.si", 210, 0, 230, 246],
    ["bton.si", 850, 24, 90, 134],
    ["roseinwinter.com", 340, 6, 14, null],
  ].map(([name, total, sent, days, ms], index) => ({
    name,
    search: {
      ...demoSearch(name, index, now),
    },
    checked: now,
    synced: now,
    online: !!ms,
    ms,
    expires: now + days * day,
    mailEnabled: index !== 1,
    ...analytics(demoHistory(total, sent), now),
    hours: Array.from({ length: 720 }, (_, i) => ({
      hour: Math.floor(now / 3600000) - 719 + i,
      total: 12,
      ms: ms
        ? 12 *
          [
            115, 150, 108, 205, 163, 125, 155, 178, 142, 123, 208, 177, 150,
            178, 134, 116, 177, 211, 167, 140, 159, 182, 144, 187,
          ][i % 24]
        : 0,
      ok: index === 3 && i === 719 ? 8 : index === 1 && i === 705 ? 10 : 12,
    })),
    incidents:
      index === 3
        ? [
            { kind: "offline", reason: "HTTP 503", start: now - 16 * 60000 },
            {
              kind: "domain",
              reason: "Domain renewal due",
              start: now - 2 * 3600000,
            },
          ]
        : index === 1
          ? [
              {
                kind: "offline",
                reason: "HTTP 502",
                start: now - 14 * 3600000,
                end: now - 14 * 3600000 + 600000,
              },
            ]
          : [],
  }));
}
