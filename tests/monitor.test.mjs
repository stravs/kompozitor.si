import test from "node:test";
import assert from "node:assert/strict";
import { notify } from "../monitor/alerts.mjs";
import { update, deliveries, analytics, day } from "../monitor/model.mjs";

test("outages open once, resolve, and leave domain warnings active", () => {
  const now = Date.now();
  const site = { name: "example.si", expires: now + 14 * day, incidents: [] };
  update(site, { online: false, reason: "HTTP 503" }, now);
  update(site, { online: false, reason: "HTTP 502" }, now + 300000);
  assert.equal(site.incidents.length, 2);
  update(site, { online: true }, now + 600000);
  assert.deepEqual(
    site.incidents.filter((i) => !i.end).map((i) => i.kind),
    ["domain"],
  );
  assert.equal(
    site.incidents.find((i) => i.kind === "offline").end,
    now + 600000,
  );
});
test("period boundaries include only completed hours and preserve missing data", () => {
  const now = 1000 * 3600000 + 1234;
  const history = Array.from({ length: 722 }, (_, age) => ({
    hour: 1000 - age,
    traffic: { visits: 1, views: 2 },
    mail: { sent: 1, delivered: 1, failed: 0 },
  }));
  const data = analytics(history, now);
  for (const [range, hours] of [
    [data, 24],
    [data.ranges["7d"], 168],
    [data.ranges["28d"], 672],
  ]) {
    assert.equal(
      range.traffic.reduce((n, row) => n + row.visits, 0),
      hours,
    );
    assert.equal(range.mail.sent, hours);
  }
  history[25].traffic = null;
  history[1].mail = null;
  const gaps = analytics(history, now);
  assert.equal(gaps.traffic.length, 24);
  assert.equal(gaps.mail, null);
  assert.equal(gaps.ranges["7d"].traffic, null);
  assert.equal(gaps.ranges["7d"].coverage.traffic, 167);
  assert.equal(gaps.ranges["28d"].mail, null);
  assert.equal(analytics([], now).traffic, null);
});
test("uptime retains 30 days of observed checks without inventing missing hours", () => {
  const site = { incidents: [] };
  for (const hour of [0, 1, 48, 720])
    update(site, { online: true, ms: 100 }, hour * 3600000);
  assert.deepEqual(
    site.hours.map((h) => h.hour),
    [1, 48, 720],
  );
});
test("email alerts ignore a transient outage and retry a failed send without duplicate recovery", async (t) => {
  const site = { name: "example.si", incidents: [] };
  const inbox = [];
  let reject = true;
  const env = {
    ALERT_RECIPIENT: "owner@example.com",
    EMAIL: {
      send: async (message) => {
        if (reject) throw new Error("temporary");
        inbox.push(message);
      },
    },
  };
  const log = t.mock.method(console, "error", () => {});
  const now = Date.now();
  for (const [i, online] of [
    true,
    false,
    true,
    false,
    false,
    false,
    true,
    true,
  ].entries()) {
    update(
      site,
      { online, ms: 100, reason: online ? null : "HTTP 502" },
      now + i * 300000,
    );
    await notify(site, env);
    if (i === 4) reject = false;
  }
  assert.equal(log.mock.callCount(), 1);
  assert.equal(inbox.length, 2);
  assert.match(inbox[0].text, /Last successful check: .* UTC/);
  assert.match(inbox[1].text, /15 minutes/);
});

test("email alerts send once per renewal threshold and per delivery incident", async () => {
  const inbox = [];
  const env = {
    ALERT_RECIPIENT: "owner@example.com",
    EMAIL: { send: async (msg) => inbox.push(msg) },
  };
  const site = {
    name: "example.si",
    incidents: [],
    expires: Date.now() + 31 * day,
  };
  for (const days of [31, 30, 30, 29, 14, 13, 7, 6, 1, 1]) {
    site.mail = { failed: days === 30 || days === 13 ? 1 : 0 };
    update(site, { online: true, ms: 80 }, site.expires - days * day);
    await notify(site, env);
  }
  assert.deepEqual(
    inbox
      .filter((m) => m.subject.startsWith("Domain"))
      .map((m) => Number(m.subject.match(/\d+/)[0])),
    [30, 14, 7, 1],
  );
  assert.equal(
    inbox.filter((m) => m.subject.startsWith("Email delivery")).length,
    2,
  );
});

test("failed deliveries stay distinct from delivered messages", () => {
  const groups = ["delivered", "deliveryFailed", "spamRejection"].map(
    (status) => ({ dimensions: { status }, count: 2 }),
  );
  assert.deepEqual(deliveries(groups), { sent: 6, failed: 4, delivered: 2 });
});

import worker, {
  collect,
  dashboardSites,
  aiTraffic,
  insights,
} from "../monitor/worker.mjs";

test("site insights isolate ranges, sampling, missing data and cleaned paths", async (t) => {
  const calls = [];
  const row = (dimensions, visits, count) => ({
    dimensions,
    sum: { visits },
    count,
    avg: { sampleInterval: 1 },
  });
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.includes("/zones?"))
      return Response.json({
        success: true,
        result: [{ name: "example.si", account: { id: "a" } }],
        result_info: { total_pages: 1 },
      });
    const { query, variables } = JSON.parse(opts.body);
    calls.push({ query, variables });
    if (
      query.includes("rumWebVitals") &&
      variables.hosts[0] === "sub.example.si"
    )
      return Response.json({ errors: [{}] });
    const account = {
      vitals: [
        { avg: { sampleInterval: 1 }, sum: { lcpGood: 42, inpPoor: 0 } },
      ],
      deviceLcp: [
        {
          dimensions: { deviceType: "mobile" },
          avg: { sampleInterval: 1 },
          sum: { lcpGood: 8, lcpNeedsImprovement: 1, lcpPoor: 1 },
        },
      ],
      countryName: [
        row({ countryName: "AT" }, 2, 10),
        row({ countryName: "SI" }, 8, 9),
      ],
      deviceType: [
        { ...row({ deviceType: "mobile" }, 1, 1), avg: { sampleInterval: 2 } },
      ],
      userAgentOS: [],
      refererHost: [row({ refererHost: "" }, 4, 10)],
      requestPath: [
        row({ requestPath: "/a?x=1" }, 0, 3),
        row({ requestPath: "/a" }, 1, 2),
      ],
    };
    return Response.json({ data: { viewer: { accounts: [account] } } });
  });
  const env = { SUBDOMAINS: ["sub.example.si"] };
  assert.equal(await insights(env, "other.example.si", "7d"), null);
  assert.equal(await insights(env, "example.si", "all"), null);
  assert.equal(calls.length, 0);
  const data = await insights(env, "sub.example.si", "7d");
  assert.ok(calls.some(({ query }) => query.includes("rumWebVitals")));
  for (const { query, variables } of calls) {
    assert.match(query, /bot:0/);
    assert.match(query, /requestHost_in:\$hosts/);
    assert.deepEqual(variables.hosts, ["sub.example.si", "www.sub.example.si"]);
    assert.equal(variables.account, "a");
    assert.equal(
      Date.parse(variables.hour) - Date.parse(variables.start),
      167 * 3600000,
    );
  }
  assert.deepEqual(data.countryName, [
    ["SI", 8],
    ["AT", 2],
  ]);
  assert.deepEqual(data.requestPath, [["/a", 5]]);
  assert.deepEqual(data.refererHost, [["Direct or unknown", 4]]);
  assert.deepEqual(data.userAgentOS, []);
  assert.equal(data.deviceType, null);
  assert.equal(data.vitals, null);
  const daily = await insights(env, "example.si", "24h");
  assert.deepEqual(daily.vitals, { lcpGood: 42, inpPoor: 0 });
  assert.deepEqual(daily.deviceLcp, [["mobile", 0.8]]);
  calls.length = 0;
  const breakdown = { country: [{ keys: ["SI"], clicks: 4 }] };
  env.DB = {
    prepare: () => ({
      bind: (id) => ({
        first: async () =>
          JSON.stringify({
            name: "sub.example.si",
            search: { end: "2026-03-10", 7: { breakdown } },
          }),
      }),
    }),
  };
  const aligned = await insights(env, "sub.example.si", "7d");
  assert.deepEqual(aligned.google.breakdown, breakdown);
  for (const { variables } of calls) {
    assert.equal(variables.start, "2026-03-04T08:00:00Z");
    assert.equal(variables.hour, "2026-03-11T06:00:00Z");
  }
});

test("AI traffic uses the selected host and period and separates unavailable data from zero", async (t) => {
  const env = { SUBDOMAINS: ["sub.example.si"] };
  let sampled = false;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.includes("/zones?"))
      return Response.json({
        success: true,
        result: [
          { id: "zone", name: "example.si", account: { id: "account" } },
        ],
        result_info: { total_pages: 1 },
      });
    const { query, variables } = JSON.parse(opts.body);
    calls.push(variables);
    const bots = query.includes("httpRequestsAdaptiveGroups");
    const rows = bots
      ? ["GPTBot", "ChatGPT-User"].map((userAgent) => ({
          dimensions: { userAgent },
          count: 2,
          avg: { sampleInterval: sampled ? 2 : 1 },
        }))
      : [
          {
            dimensions: { refererHost: "claude.ai" },
            sum: { visits: 3 },
            avg: { sampleInterval: 1 },
          },
        ];
    return Response.json({
      data: { viewer: { [bots ? "zones" : "accounts"]: [{ rows }] } },
    });
  });
  const result = await aiTraffic(env, "sub.example.si", "7d");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.deepEqual(call.hosts, ["sub.example.si", "www.sub.example.si"]);
    assert.equal(Date.parse(call.hour) - Date.parse(call.start), 167 * 3600000);
  }
  assert.deepEqual(result.OpenAI, { crawls: 4, referrals: 0 });
  assert.deepEqual(result.Anthropic, { crawls: 0, referrals: 3 });
  sampled = true;
  const partial = await aiTraffic(env, "example.si", "28d");
  assert.equal(partial.OpenAI.crawls, null);
  assert.equal(partial.Anthropic.referrals, 3);
  assert.equal(await aiTraffic(env, "other.example.si", "24h"), null);
});

test("dashboard reads live visits and all unsampled mail periods without writing history", async (t) => {
  const hour = 3600000;
  t.mock.method(Date, "now", () => 1000 * hour + 123);
  const stored = {
    name: "example.si",
    synced: 999 * hour,
    history: [],
    ...analytics([], 999 * hour),
  };
  const env = {
    CF_READ_TOKEN: "readonly",
    DB: {
      prepare(sql) {
        assert.match(sql, /^SELECT/);
        return {
          all: () => ({
            results: [{ id: "zone", snapshot: JSON.stringify(stored) }],
          }),
        };
      },
    },
  };
  let sampled = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.includes("/zones?"))
      return Response.json({
        success: true,
        result: [{ name: "example.si", account: { id: "acct" } }],
        result_info: { total_pages: 1 },
      });
    const { query, variables } = JSON.parse(options.body);
    assert.match(query, /datetimeHour_geq:\$start/);
    assert.match(query, /datetimeHour_leq:\$hour/);
    assert.equal(Date.parse(variables.hour), 999 * hour);
    const hours = 1000 - Date.parse(variables.start) / hour;
    if (query.includes("emailSending")) {
      assert.equal(variables.zone, "zone");
      assert.ok([24, 168, 672].includes(hours));
      const message = (age, count, status) => ({
        dimensions: {
          datetimeHour: new Date((1000 - age) * hour).toISOString(),
          sampleInterval: sampled && hours === 672 ? 10 : 1,
          status,
        },
        count,
      });
      const rows = [message(24, 2, "delivered")];
      if (hours === 672) rows.push(message(672, 1, "deliveryFailed"));
      const routing = hours >= 168 ? [message(168, 3, "delivered")] : [];
      return Response.json({
        data: { viewer: { zones: [{ rows, routing }] } },
      });
    }
    assert.ok([24, 168].includes(hours));
    const rows = [variables.start, variables.hour].map((datetimeHour) => ({
      dimensions: { datetimeHour, requestHost: "www.example.si" },
      avg: { sampleInterval: sampled && hours === 168 ? 10 : 1 },
      count: 5,
      sum: { visits: 3 },
    }));
    return Response.json({ data: { viewer: { accounts: [{ rows }] } } });
  });
  const [site] = await dashboardSites(env);
  assert.equal(site.history, undefined);
  assert.equal(site.traffic.length, 24);
  assert.deepEqual(site.traffic[0], { hour: 976, visits: 3, views: 5 });
  assert.equal(site.traffic.at(-1).visits, 3);
  assert.equal(site.ranges["7d"].traffic.length, 7);
  assert.equal(site.ranges["7d"].traffic[0].hour, 832);
  assert.equal(site.ranges["7d"].traffic.at(-1).visits, 3);
  assert.equal(site.ranges["28d"].traffic, null);
  assert.equal(site.mail.sent, 2);
  assert.equal(site.mail.hourly[0].count, 2);
  assert.equal(site.ranges["7d"].mail.delivered, 5);
  assert.equal(site.ranges["7d"].mail.hourly[0].count, 3);
  assert.equal(site.ranges["28d"].mail.failed, 1);
  assert.equal(site.ranges["28d"].mail.sent, 6);
  assert.equal(site.ranges["28d"].coverage.mail, 0);
  sampled = true;
  const [partial] = await dashboardSites(env);
  assert.equal(partial.ranges["7d"].traffic, null);
  assert.equal(partial.traffic.length, 24);
  assert.equal(partial.ranges["28d"].mail, null);
  assert.equal(partial.ranges["7d"].mail.sent, 5);
  stored.ranges["7d"].traffic = [{ hour: 831, visits: 20, views: 42 }];
  const [fallback] = await dashboardSites(env);
  assert.deepEqual(fallback.ranges["7d"].traffic, stored.ranges["7d"].traffic);
});
test("empty live results never replace stored activity with zeros", async (t) => {
  const hour = 3600000;
  t.mock.method(Date, "now", () => 1000 * hour + 123);
  const site = (name, sent) => {
    const history = Array.from({ length: 24 }, (_, i) => ({
      hour: 976 + i,
      traffic: { visits: 1, views: 2 },
      mail: { sent, failed: 0, delivered: sent },
    }));
    const snapshot = {
      name,
      synced: 1000 * hour,
      history,
      ...analytics(history, 1000 * hour),
    };
    return { id: name, snapshot: JSON.stringify(snapshot) };
  };
  const results = [site("mail.si", 1), site("quiet.si", 0)];
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      url.includes("/zones?")
        ? {
            success: true,
            result: results.map(({ id }) => ({
              name: id,
              account: { id: "acct" },
            })),
            result_info: { total_pages: 1 },
          }
        : {
            data: {
              viewer: {
                accounts: [{ rows: [] }],
                zones: [{ rows: [], routing: [] }],
              },
            },
          },
    ),
  );
  const [active, quiet] = await dashboardSites({
    CF_READ_TOKEN: "readonly",
    DB: { prepare: () => ({ all: () => ({ results }) }) },
  });
  for (const s of [active, quiet]) {
    assert.equal(s.traffic.reduce((n, r) => n + r.visits, 0), 24);
    assert.equal(s.liveTraffic, undefined);
    assert.equal(s.ranges["7d"].traffic, null);
  }
  assert.equal(active.mail.sent, 24);
  assert.equal(active.ranges["7d"].mail, null);
  assert.equal(active.ranges["28d"].mail, null);
  assert.equal(quiet.mail.sent, 0);
  assert.equal(quiet.ranges["28d"].mail.sent, 0);
});
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

test("unauthenticated requests cannot read sites or assets", async () => {
  for (const path of ["/", "/api/sites"]) {
    const res = await worker.fetch(
      new Request("https://monitor.example" + path),
      {},
    );
    assert.equal(res.status, 403);
  }
});
test("scheduled collection stores zone data, retries failed alerts and deduplicates successful ones", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    readFileSync(new URL("../monitor/schema.sql", import.meta.url), "utf8"),
  );
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        all: () => ({ results: stmt.all() }),
        bind: (...args) => ({ run: () => stmt.run(...args) }),
      };
    },
  };
  const hour = 3600000;
  let now = 500000 * hour + 15 * 60000;
  t.mock.method(Date, "now", () => now);
  const queries = [];
  let interval = 1;
  const inbox = [];
  let hasMessages = true,
    mxHost = null;
  let attempts = 0,
    online = false,
    rdapUp = true;
  const env = {
    DB,
    CF_READ_TOKEN: "readonly",
    ALERT_RECIPIENT: "owner@example.com",
    EMAIL: { send: async (message) => inbox.push(message) },
    TELEGRAM_TOKEN: "test",
    TELEGRAM_CHAT_ID: "test",
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.startsWith("https://api.cloudflare.com/")) {
      assert.equal(options.headers.Authorization, "Bearer readonly");
      if (url.includes("/zones?"))
        return Response.json({
          success: true,
          result: [
            { id: "123", name: "example.si", account: { id: "account-id" } },
          ],
          result_info: { total_pages: 1 },
        });
      const { query, variables } = JSON.parse(options.body);
      queries.push({ query, variables });
      if (query.includes("emailSending")) {
        const row = {
          dimensions: {
            status: "delivered",
            datetimeHour: variables.hour,
            sampleInterval: interval,
          },
          count: 3,
        };
        const rows = [row];
        const routing = [{ ...row, count: 2 }];
        const zone = hasMessages
          ? { rows, routing }
          : { rows: [], routing: [] };
        return Response.json({ data: { viewer: { zones: [zone] } } });
      }
      const rows = ["example.si", "www.example.si", "other.si"].map(
        (requestHost) => ({
          dimensions: { requestHost, datetimeHour: variables.hour },
          avg: { sampleInterval: interval },
          sum: { visits: 2 },
          count: 5,
        }),
      );
      return Response.json({ data: { viewer: { accounts: [{ rows }] } } });
    }
    if (url.startsWith("https://cloudflare-dns.com/dns-query?")) {
      const name = new URL(url).searchParams.get("name");
      return Response.json({
        Status: 0,
        Answer: [
          {
            type: 15,
            data:
              name === mxHost
                ? "10 route1.mx.cloudflare.net."
                : "0 mail.example.si.",
          },
        ],
      });
    }
    if (url === "https://example.si/")
      return new Response(null, { status: online ? 200 : 503 });
    if (url === "https://data.iana.org/rdap/dns.json")
      return Response.json({
        services: [[["si"], ["http://x.si/", "https://rdap.register.si/"]]],
      });
    if (url === "https://rdap.register.si/domain/example.si")
      return rdapUp
        ? Response.json({
            events: [{ eventAction: "expiration", eventDate: "2099-12-01" }],
          })
        : new Response(null, { status: 503 });
    if (url.startsWith("https://api.telegram.org/"))
      return Response.json({ ok: ++attempts > 1 });
    throw Error("unexpected URL");
  });
  // A legacy snapshot must not seed the new hourly history.
  db.prepare("INSERT INTO sites VALUES (?, ?)").run(
    "123",
    JSON.stringify({
      name: "example.si",
      incidents: [],
      synced: now,
      traffic: [{ visits: 2000 }],
      mail: { sent: 50 },
      ranges: { "30d": { mail: { sent: 500 } } },
    }),
  );
  await collect(env);
  assert.equal(inbox.length, 0);
  assert.equal(queries.length, 0);
  const initial = JSON.parse(
    db.prepare("SELECT snapshot FROM sites").get().snapshot,
  );
  assert.deepEqual(initial.history, []);
  assert.equal(initial.traffic, null);
  assert.equal(initial.ranges["28d"].mail, null);
  now += hour;
  await collect(env);
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].subject, /Website offline.*example.si/);
  assert.match(inbox[0].text, /HTTP 503/);
  assert.equal(inbox[0].to, "owner@example.com");
  await collect(env);
  assert.equal(inbox.length, 1);
  online = true;
  await collect(env);
  await collect(env);
  assert.equal(inbox.length, 2);
  assert.match(inbox[1].subject, /Website recovered/);
  const site = JSON.parse(
    db.prepare("SELECT snapshot FROM sites").get().snapshot,
  );
  assert.deepEqual(site.unavailable, []);
  assert.equal(queries.length, 2);
  for (const { query, variables } of queries) {
    assert.equal(Date.parse(variables.hour), 500000 * hour);
    assert.match(query, /datetimeHour:\$hour/);
    if (query.includes("rumPageloadEventsAdaptiveGroups")) {
      assert.equal(variables.account, "account-id");
      assert.deepEqual(variables.hosts, ["example.si", "www.example.si"]);
      assert.match(query, /bot:\s*0/);
      assert.match(query, /requestHost_in:\s*\$hosts/);
      assert.match(query, /avg\s*{\s*sampleInterval/);
    } else {
      assert.equal(query.match(/sampleInterval/g).length, 2);
      assert.match(
        query.split("routing:")[0],
        /emailSendingAdaptiveGroups[^}]*eventType_in:\s*\["newEmail",\s*"newEmailSending"\]/,
      );
      assert.match(query, /routing:emailRoutingAdaptiveGroups/);
      assert.match(query, /eventType:\s*"newEmail"/);
      assert.match(query, /isNDR:\s*0/);
      assert.match(query, /isLastEvent:\s*1/);
    }
  }
  assert.deepEqual(site.history, [
    {
      hour: 500000,
      traffic: { visits: 4, views: 10 },
      mail: { sent: 5, delivered: 5, failed: 0 },
    },
  ]);
  assert.equal(site.traffic, null);
  assert.equal(site.mail, null);
  assert.equal(site.ranges["28d"].coverage.mail, 1);
  assert.equal(site.incidents.length, 1);
  assert.ok(site.incidents[0].end);
  assert.equal(attempts, 2);
  interval = 10;
  now += hour;
  await collect(env);
  const sampled = JSON.parse(
    db.prepare("SELECT snapshot FROM sites").get().snapshot,
  );
  assert.equal(sampled.history.length, 2);
  assert.equal(sampled.coverage.traffic, 1);
  assert.equal(sampled.coverage.mail, 1);
  assert.deepEqual(sampled.unavailable.sort(), ["mail", "traffic"]);
  interval = 1;
  now += 720 * hour;
  await collect(env);
  const later = JSON.parse(
    db.prepare("SELECT snapshot FROM sites").get().snapshot,
  );
  assert.equal(queries.length, 6);
  assert.equal(later.history.length, 1);
  assert.equal(later.history[0].hour, 500721);
  hasMessages = false;
  for (mxHost of [null, "example.si", "cf-bounce.example.si"]) {
    db.exec("DELETE FROM sites");
    await collect(env);
    now += hour;
    await collect(env);
    await collect(env);
    const quiet = JSON.parse(
      db.prepare("SELECT snapshot FROM sites").get().snapshot,
    );
    assert.equal(quiet.mailEnabled, mxHost !== null);
    assert.equal(quiet.history[0].mail.sent, 0);
    assert.equal(quiet.mail, null);
    assert.deepEqual(quiet.unavailable, []);
  }
  // A failed expiry lookup keeps the last known date and flags it only once stale.
  rdapUp = false;
  for (const [age, unavailable] of [
    [2, []],
    [8, ["expires"]],
  ]) {
    const prior = JSON.parse(
      db.prepare("SELECT snapshot FROM sites").get().snapshot,
    );
    now += hour;
    prior.expiryChecked = Date.now() - age * day;
    db.prepare("UPDATE sites SET snapshot=?").run(JSON.stringify(prior));
    await collect(env);
    const kept = JSON.parse(
      db.prepare("SELECT snapshot FROM sites").get().snapshot,
    );
    assert.equal(kept.expires, Date.parse("2099-12-01"));
    assert.deepEqual(kept.unavailable, unavailable);
  }
});

import { generateKeyPair, exportJWK, SignJWT } from "jose";

test("subdomains get their own checks and traffic but share their zone's expiry", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    readFileSync(new URL("../monitor/schema.sql", import.meta.url), "utf8"),
  );
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        all: () => ({ results: stmt.all() }),
        bind: (...args) => ({ run: () => stmt.run(...args) }),
      };
    },
  };
  const hour = 3600000;
  let now = 600000 * hour + 15 * 60000;
  t.mock.method(Date, "now", () => now);
  const requested = [];
  const inbox = [];
  const env = {
    DB,
    CF_READ_TOKEN: "readonly",
    SUBDOMAINS: ["app.example.si", "stray.other.si"],
    ALERT_RECIPIENT: "owner@example.com",
    EMAIL: { send: async (message) => inbox.push(message) },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requested.push(url);
    if (url.includes("/zones?"))
      return Response.json({
        success: true,
        result: [{ id: "123", name: "example.si", account: { id: "acc" } }],
        result_info: { total_pages: 1 },
      });
    if (url.endsWith("/graphql")) {
      const { query, variables } = JSON.parse(options.body);
      if (query.includes("emailSending"))
        return Response.json({
          data: { viewer: { zones: [{ rows: [], routing: [] }] } },
        });
      assert.deepEqual(variables.hosts, [
        "example.si",
        "www.example.si",
        "app.example.si",
        "www.app.example.si",
      ]);
      const rows = [
        ["example.si", 2],
        ["app.example.si", 7],
      ].map(([requestHost, visits]) => ({
        dimensions: { requestHost, datetimeHour: variables.hour },
        avg: { sampleInterval: 1 },
        sum: { visits },
        count: visits,
      }));
      return Response.json({ data: { viewer: { accounts: [{ rows }] } } });
    }
    if (url.startsWith("https://cloudflare-dns.com/"))
      return Response.json({ Status: 3 });
    if (url === "https://example.si/" || url === "https://app.example.si/")
      return new Response(null, { status: 200 });
    if (url === "https://data.iana.org/rdap/dns.json")
      return Response.json({
        services: [[["si"], ["https://rdap.register.si/"]]],
      });
    if (url === "https://rdap.register.si/domain/example.si")
      return Response.json({
        events: [
          {
            eventAction: "expiration",
            eventDate: new Date(now + 10 * day).toISOString(),
          },
        ],
      });
    throw Error("unexpected URL " + url);
  });
  await collect(env);
  now += hour;
  await collect(env);
  const rows = new Map(
    db
      .prepare("SELECT * FROM sites")
      .all()
      .map((r) => [r.id, JSON.parse(r.snapshot)]),
  );
  assert.deepEqual([...rows.keys()].sort(), ["123", "123:app.example.si"]);
  const zone = rows.get("123"),
    sub = rows.get("123:app.example.si");
  assert.equal(sub.parent, "example.si");
  assert.equal(sub.expires, zone.expires);
  assert.deepEqual(sub.unavailable, []);
  assert.deepEqual(sub.history.at(-1).traffic, { visits: 7, views: 7 });
  assert.deepEqual(zone.history.at(-1).traffic, { visits: 2, views: 2 });
  assert.equal(sub.history.at(-1).mail.sent, 0);
  assert.ok(zone.incidents.some((i) => i.kind === "domain"));
  assert.ok(!sub.incidents.some((i) => i.kind === "domain"));
  assert.ok(inbox.every((m) => !m.subject.includes("app.example.si")));
  assert.ok(!requested.some((u) => u.includes("domain/app.example.si")));
  assert.ok(!requested.some((u) => u.includes("name=app.example.si")));
});

test("Access verifies signed assertions and distinguishes login failures", async (t) => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const issuer = "https://team.cloudflareaccess.com";
  const audience = "test-audience";
  const jwk = await exportJWK(publicKey);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(String(url), issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...jwk, kid: "test-key" }] });
  });
  const env = {
    ACCESS_ISSUER: " " + issuer + "/\n",
    ACCESS_AUD: audience + "\n",
    ASSETS: { fetch: () => new Response("dashboard") },
  };
  const sign = (aud, iss = issuer) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(iss)
      .setAudience([aud])
      .setExpirationTime("5m")
      .sign(privateKey);
  const request = (headers) =>
    worker.fetch(new Request("https://monitor.example/", { headers }), env);
  const token = await sign(audience);
  assert.equal(
    await (await request({ "Cf-Access-Jwt-Assertion": token })).text(),
    "dashboard",
  );
  assert.equal(
    await (
      await request({ Cookie: "other=one; CF_Authorization=" + token })
    ).text(),
    "dashboard",
  );
  for (const [headers, expected] of [
    [{}, /missing/i],
    [{ "Cf-Access-Jwt-Assertion": await sign("wrong") }, /ACCESS_AUD/],
    [
      {
        "Cf-Access-Jwt-Assertion": await sign(
          audience,
          "https://wrong.example",
        ),
      },
      /ACCESS_ISSUER/,
    ],
    [{ Cookie: "CF_Authorization=invalid" }, /invalid/i],
  ]) {
    const response = await request(headers);
    assert.equal(response.status, 403);
    assert.match(await response.text(), expected);
  }
});
