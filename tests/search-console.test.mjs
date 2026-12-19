import test from "node:test";
import assert from "node:assert/strict";
import { syncSearch } from "../monitor/search-console.mjs";

const now = Date.parse("2026-12-21T02:00:00Z");
test("sync refreshes OAuth credentials, isolates hosts and compares adjacent Pacific date windows", async (t) => {
  const credentials = {
    client_id: "test.apps.googleusercontent.com",
    client_secret: "test-secret",
    refresh_token: "test-refresh",
  };
  const secret = JSON.stringify(credentials);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    // Workers support only manual or follow. Never forward credentials.
    assert.equal(opts.redirect, "manual");
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(opts.method, "POST");
      assert.deepEqual(Object.fromEntries(opts.body), {
        ...credentials,
        grant_type: "refresh_token",
      });
      return Response.json({ access_token: "token" });
    }
    assert.match(
      url,
      /sites\/sc-domain%3Aexample.com\/searchAnalytics\/query$/,
    );
    assert.equal(opts.headers.Authorization, "Bearer token");
    const body = JSON.parse(opts.body);
    calls.push(body);
    const regex = new RegExp(
      body.dimensionFilterGroups[0].filters[0].expression,
    );
    assert.ok(regex.test("http://www.shop.example.com/"));
    assert.ok(!regex.test("https://shop.example.com.evil/"));
    if (body.dimensions?.[0] === "hour") {
      assert.equal(body.dataState, "hourly_all");
      assert.equal(body.startDate, "2026-12-18");
      assert.equal(body.endDate, "2026-12-20");
      const row = (time, clicks, impressions, position) => ({
        keys: [time, body.dimensions[1] === "country" ? "svn" : "test"],
        clicks,
        impressions,
        position,
      });
      return Response.json({
        rows: [
          row("2026-12-18T17:00:00-08:00", 99, 99, 1),
          row("2026-12-18T18:00:00-08:00", 1, 5, 1),
          row("2026-12-19T18:00:00-08:00", 2, 10, 2),
          row("2026-12-20T17:00:00-08:00", 3, 30, 4),
          row("2026-12-20T18:00:00-08:00", 99, 99, 1),
        ],
      });
    }
    assert.equal(body.dataState, "all");
    if (body.dimensions?.[0] === "date") {
      assert.equal(body.startDate, "2026-10-25");
      assert.equal(body.endDate, "2026-12-19");
      return Response.json({
        rows: [
          { keys: [body.endDate], clicks: 4 },
          { keys: [body.startDate], clicks: 0 },
        ],
      });
    }
    if (body.scope === "generativeAi") {
      if (body.startDate === "2026-12-13")
        return new Response(null, { status: 403 });
      return Response.json({
        rows: [{ clicks: 1, impressions: 10, ctr: 0.1 }],
      });
    }
    return Response.json({
      rows: [
        {
          keys: ["test"],
          clicks: 4,
          impressions: 142,
          ctr: 4 / 142,
          position: 3,
        },
      ],
    });
  });
  const site = { name: "shop.example.com", parent: "example.com" };
  await syncSearch(site, secret, now);
  assert.equal(site.search.end, "2026-12-19");
  assert.equal(site.search[7].current.clicks, 4);
  const hourly = site.search["24h"];
  assert.equal(hourly.series.length, 48);
  assert.equal(hourly.breakdown.device[0].clicks, 5);
  assert.equal(hourly.breakdown.country[0].impressions, 40);
  assert.equal(hourly.breakdown.country[0].keys[0], "SI");
  assert.equal(site.search[7].breakdown.page[0].clicks, 4);
  assert.equal(site.search[28].breakdown.query[0].impressions, 142);
  assert.ok(
    calls.some(
      (c) =>
        c.dimensions?.[0] === "country" &&
        c.startDate === "2026-11-22" &&
        c.endDate === "2026-12-19",
    ),
  );
  assert.equal(hourly.previous.clicks, 1);
  assert.deepEqual(hourly.current, {
    clicks: 5,
    impressions: 40,
    ctr: 0.125,
    position: 3.5,
  });
  assert.equal(hourly.queries[0].clicks, 5);
  assert.equal(hourly.pages[0].keys[0], "test");
  assert.equal(site.search.daily.length, 56);
  assert.equal(site.search.daily[0].clicks, 0);
  assert.equal(site.search.daily[54], null);
  assert.equal(site.search.daily[55].clicks, 4);
  assert.equal(site.search[7].ai, null);
  assert.equal(site.search[28].ai.clicks, 1);
  assert.equal(site.search[28].current.clicks, 4);
  assert.equal(site.search[28].queries[0].keys[0], "test");
  assert.deepEqual(
    calls
      .filter((c) => !c.dimensions && !c.scope)
      .map((c) => [c.startDate, c.endDate])
      .sort(),
    [
      ["2026-10-25", "2026-11-21"],
      ["2026-11-22", "2026-12-19"],
      ["2026-12-06", "2026-12-12"],
      ["2026-12-13", "2026-12-19"],
    ],
  );
  calls.length = 0;
  await syncSearch(site, secret, now + 3600000);
  assert.equal(calls.length, 6);
  assert.ok(calls.every((c) => c.dataState === "hourly_all"));
  assert.equal(site.search["24h"].previous.clicks, 2);
  assert.equal(site.search["24h"].current.clicks, 102);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "invalid_grant" }, { status: 400 }),
  );
  await syncSearch(site, secret, now + 86400000);
  assert.equal(site.search[7].current.clicks, 4);
  assert.ok(site.search.failed);
});
