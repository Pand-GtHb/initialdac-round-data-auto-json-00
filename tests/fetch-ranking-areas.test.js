const assert = require("node:assert/strict");
const test = require("node:test");
const {
  expectedGeneration,
  fetchRankingAreas,
  parseCalcDate
} = require("../tools/fetch-ranking-areas.js");

const start = Date.parse("2026-12-28T09:34:14Z");
const latest = "2026/12/28 18:31:02";
const old = "2026/12/28 18:16:03";

function harness(fetchArea) {
  let time = start;
  const waits = [];
  const logs = [];
  return {
    waits,
    logs,
    options: {
      now: () => time,
      sleep: async ms => { waits.push(ms); time += ms; },
      fetchArea,
      log: message => logs.push(message)
    }
  };
}

test("latest generation is the most recent 15-minute boundary, including across midnight", () => {
  assert.equal(expectedGeneration(start), Date.parse("2026-12-28T09:30:00Z"));
  assert.equal(expectedGeneration(Date.parse("2026-12-31T15:00:00Z")), Date.parse("2026-12-31T15:00:00Z"));
  assert.equal(parseCalcDate(latest), Date.parse("2026-12-28T09:31:02Z"));
  assert(Number.isNaN(parseCalcDate("2026/02/30 00:00:00")));
  assert(Number.isNaN(parseCalcDate("2026-12-28 18:31:02")));
});

test("retries the entire collection when a response is old or a request fails", async () => {
  const counts = Array(63).fill(0);
  const h = harness(async (round, area) => {
    assert.equal(round, 80);
    counts[area]++;
    if (counts[area] === 1 && area === 1) return { calcDate: old, records: [] };
    if (counts[area] === 1 && area === 2) throw new Error("offline");
    return { calcDate: latest, records: area === 0 ? [{ name: "A" }] : [] };
  });
  const result = await fetchRankingAreas(80, h.options);
  assert.equal(result.length, 63);
  assert.deepEqual(result[0].records, [{ name: "A" }]);
  assert.deepEqual(result[62].records, []);
  assert(counts.every(count => count === 2));
  assert.deepEqual(h.waits, [30_000]);
  assert.match(h.logs[0], /1 \(old calcDate/);
  assert.match(h.logs[0], /2 \(offline\)/);
});

test("rejects malformed or outdated areas after five minutes without returning partial data", async () => {
  let calls = 0;
  const h = harness(async (_round, area) => {
    calls++;
    if (area === 1) return { calcDate: latest, records: null };
    if (area === 2) return { calcDate: old, records: [] };
    return { calcDate: latest, records: [] };
  });
  await assert.rejects(fetchRankingAreas(80, h.options), /10 attempts within 5 minutes; 2 areas failed/);
  assert.equal(calls, 630);
  assert.equal(h.waits.reduce((sum, ms) => sum + ms, 0), 300_000);
  assert.match(h.logs.at(-1), /1 \(invalid calcDate or records\)/);
  assert.match(h.logs.at(-1), /2 \(old calcDate/);
});

test("does not accept a successful collection that finishes after the deadline", async () => {
  let time = start;
  await assert.rejects(fetchRankingAreas(80, {
    now: () => time,
    sleep: async ms => { time += ms; },
    fetchArea: async (_round, area) => {
      if (area === 62) time = start + 300_001;
      return { calcDate: latest, records: [] };
    },
    log: () => {}
  }), /after the 5-minute deadline/);
});

test("rejects an invalid round before issuing requests", async () => {
  const h = harness(async () => { throw new Error("unexpected request"); });
  await assert.rejects(fetchRankingAreas(0, h.options), /positive integer/);
});
