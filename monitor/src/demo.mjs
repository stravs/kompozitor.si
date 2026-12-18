import { analytics, day } from "../model.mjs";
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
      end: new Date(now - 4 * day).toISOString().slice(0, 10),
      ...Object.fromEntries(
        [7, 28].map((days) => [
          days,
          {
            current: {
              clicks: days * 5,
              impressions: days * 100,
              ctr: 0.05,
              position: 7.3,
            },
            previous: {
              clicks: days * 4,
              impressions: days * 100,
              ctr: 0.04,
              position: 8.1,
            },
            ai: { clicks: days, impressions: days * 10, ctr: 0.1 },
            queries: [{ keys: [name.split(".")[0]], clicks: days * 2 }],
            pages: [{ keys: [`https://${name}/`], clicks: days * 3 }],
          },
        ]),
      ),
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
