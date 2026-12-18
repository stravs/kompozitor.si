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
  const traffic = [0, 1, 24, 25, 168, 169, 720, 721].map((age) => ({
    hour: 1000 - age,
    visits: 1,
    views: 2,
  }));
  const data = analytics(traffic, null, now);
  const totals = (range) => range.traffic.reduce((n, row) => n + row.visits, 0);
  assert.deepEqual(
    [data, data.ranges["7d"], data.ranges["30d"]].map(totals),
    [2, 4, 6],
  );
  assert.equal(data.ranges["30d"].mail, null);
  assert.equal(analytics(null, [], now).ranges["7d"].mail.sent, 0);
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

import worker, { collect } from "../monitor/worker.mjs";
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
  const queries = [];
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
        const rows = [
          {
            dimensions: { status: "delivered", datetimeHour: variables.end },
            count: 3,
          },
        ];
        const routing = [
          {
            dimensions: { status: "delivered", datetimeHour: variables.end },
            count: 2,
          },
        ];
        rows.push({
          dimensions: {
            status: "deliveryFailed",
            datetimeHour: variables.start,
          },
          count: 1,
        });
        const zone = hasMessages
          ? { rows, routing }
          : { rows: [], routing: [] };
        return Response.json({ data: { viewer: { zones: [zone] } } });
      }
      const rows = ["example.si", "www.example.si", "other.si"].map(
        (requestHost) => ({
          dimensions: { requestHost, datetimeHour: variables.end },
          sum: { visits: 2 },
          count: 5,
        }),
      );
      rows.push({
        dimensions: {
          requestHost: "example.si",
          datetimeHour: new Date(
            Date.parse(variables.end) - 24 * 3600000,
          ).toISOString(),
        },
        sum: { visits: 9 },
        count: 14,
      });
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
  await collect(env);
  assert.equal(inbox.length, 0);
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
  assert.equal(queries.length, 6);
  const boundary = Math.floor(Date.now() / 3600000) * 3600000;
  let trafficEnd = boundary;
  for (const { query, variables } of queries) {
    if (query.includes("rumPageloadEventsAdaptiveGroups")) {
      assert.equal(variables.account, "account-id");
      assert.deepEqual(variables.hosts, ["example.si", "www.example.si"]);
      assert.match(query, /bot:\s*0/);
      assert.match(query, /requestHost_in:\s*\$hosts/);
      assert.equal(Date.parse(variables.end), trafficEnd - 3600000);
      const start = Date.parse(variables.start);
      assert.ok(start < trafficEnd && trafficEnd - start <= 7 * day);
      trafficEnd = start;
      continue;
    } else {
      assert.match(
        query.split("routing:")[0],
        /emailSendingAdaptiveGroups[^}]*eventType_in:\s*\["newEmail",\s*"newEmailSending"\]/,
      );
      assert.match(query, /routing:emailRoutingAdaptiveGroups/);
      assert.match(query, /eventType:\s*"newEmail"/);
      assert.match(query, /isNDR:\s*0/);
      assert.match(query, /isLastEvent:\s*1/);
    }
    assert.equal(
      Date.parse(variables.end) - Date.parse(variables.start),
      719 * 3600000,
    );
    assert.equal(
      Date.parse(variables.end),
      Math.floor(Date.now() / 3600000) * 3600000 - 3600000,
    );
  }
  assert.equal(trafficEnd, boundary - 30 * day);
  assert.equal(site.ranges["30d"].traffic.reduce((n, t) => n + t.visits, 0), 65);
  assert.equal(site.mail.hourly[0].hour, site.traffic[0].hour);
  assert.equal(site.mail.delivered, 5);
  assert.equal(site.mail.sent, 5);
  assert.equal(site.mail.failed, 0);
  assert.equal(site.ranges["7d"].mail.sent, 5);
  assert.equal(site.ranges["30d"].mail.sent, 6);
  assert.equal(site.ranges["30d"].mail.failed, 1);
  assert.equal(site.ranges["7d"].traffic.length, 7);
  assert.equal(site.ranges["7d"].traffic.at(-2).visits, 9);
  assert.equal(site.ranges["7d"].traffic.at(-1).views, 10);
  assert.equal(site.ranges["30d"].traffic.length, 30);
  assert.equal(
    site.mail.hourly.reduce((n, r) => n + r.count, 0),
    5,
  );
  assert.deepEqual(site.traffic, [
    { hour: site.mail.hourly[0].hour, visits: 4, views: 10 },
  ]);
  assert.equal(site.incidents.length, 1);
  assert.ok(site.incidents[0].end);
  assert.equal(attempts, 2);
  hasMessages = false;
  for (mxHost of [null, "example.si", "cf-bounce.example.si"]) {
    db.exec("DELETE FROM sites");
    await collect(env);
    await collect(env);
    const quiet = JSON.parse(
      db.prepare("SELECT snapshot FROM sites").get().snapshot,
    );
    assert.equal(quiet.mailEnabled, mxHost !== null);
    assert.equal(quiet.mail.sent, 0);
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
    prior.synced = null;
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
