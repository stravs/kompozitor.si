import test from "node:test";
import assert from "node:assert/strict";
import {
  combinedRows,
  opportunities,
  searchWindow,
} from "../monitor/combined.mjs";

test("Pacific date windows include DST and hourly sync boundaries", () => {
  const search = {
    end: "2026-03-10",
    "24h": { end: Date.parse("2026-03-11T13:00Z") },
  };
  assert.deepEqual(searchWindow(search, "7d"), {
    start: Date.parse("2026-03-04T08:00Z"),
    end: Date.parse("2026-03-11T07:00Z"),
  });
  assert.equal(
    searchWindow(search, "24h").start,
    Date.parse("2026-03-10T13:00Z"),
  );
  assert.equal(
    searchWindow({ end: "2026-11-02" }, "28d").end -
      searchWindow({ end: "2026-11-02" }, "28d").start,
    673 * 3600000,
  );
});
const metric = (key, clicks, impressions, position) => ({
  keys: [key],
  clicks,
  impressions,
  position,
});
test("combine path variants with weighted positions and preserve unmatched and zero data", () => {
  const rows = combinedRows(
    "page",
    [
      ["/a", 31],
      ["/b", 12],
    ],
    [
      metric("https://www.example.com/a?campaign=foo", 0, 100, 10),
      metric("http://example.com/a", 4, 300, 2),
      metric("https://example.com/c", 0, 10, 5),
    ],
  );
  assert.deepEqual(rows[0], {
    label: "/a",
    traffic: 31,
    clicks: 4,
    impressions: 400,
    position: 4,
    ctr: 0.01,
  });
  assert.equal(rows[1].clicks, undefined);
  assert.equal(rows[2].traffic, undefined);
  assert.equal(rows[2].clicks, 0);
  assert.equal(
    combinedRows("device", [["mobile", 5]], [metric("MOBILE", 2, 3, 1)])[0]
      .clicks,
    2,
  );
});
test("opportunities use visibility thresholds, not missing metrics", () => {
  const result = opportunities(
    [metric("low volume", 0, 4, 8), metric("query", 5, 200, 7)],
    [
      { label: "/a", impressions: 300, ctr: 0.005, position: 6 },
      { label: "/b", traffic: 500 },
      { label: "/c", traffic: 180, clicks: 4, impressions: 210 },
      { label: "/d", traffic: 150, clicks: 1, impressions: 200 },
    ],
    [
      ["/b", 0.5],
      ["/c", 0.65],
      ["/d", 0.75],
    ],
  );
  assert.deepEqual(
    result.slow.map((r) => r.label),
    ["/c"],
  );
  assert.deepEqual(
    result.queries.map((r) => r.label),
    ["query"],
  );
  assert.deepEqual(
    result.pages.map((r) => r.label),
    ["/a"],
  );
});
