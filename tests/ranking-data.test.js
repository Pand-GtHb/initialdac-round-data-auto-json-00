const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { buildRankingData } = require("../tools/build-ranking-data.js");
const { decodeRankingData } = require("../0400_data.js");

const source = {
  generatedAt: "2026/12/20 19:01:02",
  records: [
    { area: 0, name: "A", shopname: "店", mytitleId: "title", updateDate: "2026/12/19 23:59:59", point: "30" },
    { area: 10, name: "B", shopname: "店", mytitleId: "title", updateDate: "2026/12/20 00:00:00", extra: null },
    { area: 10, name: "C", shopname: null, updateDate: "", extra: { values: [1, 2] } },
    { area: 2, name: "D", shopname: "店", updateDate: "unexpected date", point: "5" }
  ]
};

test("ranking encoding restores record order, dates, types, missing fields and dictionary values", () => {
  const ranking = buildRankingData(source);
  assert.equal(ranking.generatedAt, source.generatedAt);
  assert.deepEqual(ranking.areas.map(group => group.area), [0, 10, 2]);
  assert.deepEqual(ranking.dictionaries.shopname, ["店", null]);
  assert.deepEqual(ranking.dictionaries.mytitleId, ["title"]);
  assert.deepEqual(decodeRankingData(JSON.parse(JSON.stringify(ranking))), source.records);
});

test("ranking decoder preserves special field names and missing fields without changing prototypes", () => {
  const ranking = {
    formatVersion: 1,
    fields: ["__proto__", "name", "shopname"],
    dictionaries: { shopname: [null], mytitleId: [], prideId: [], onlineBattleRankId: [] },
    areas: [{ area: 1, records: [
      [{ marker: true }, "A", 0],
      [null, "B", 0, [0]]
    ] }]
  };
  const records = decodeRankingData(ranking);
  assert.deepEqual(records, [
    JSON.parse('{"__proto__":{"marker":true},"name":"A","shopname":null,"area":1}'),
    { name: "B", shopname: null, area: 1 }
  ]);
  assert.equal(Object.getPrototypeOf(records[0]), Object.prototype);
  assert.equal(Object.hasOwn(records[1], "__proto__"), false);
});

test("ranking decoder rejects invalid versions, rows, dictionaries and missing-field markers", () => {
  const valid = buildRankingData(source);
  const corruptions = [
    data => { data.formatVersion = 2; },
    data => { data.fields.push(data.fields[0]); },
    data => { delete data.dictionaries.shopname; },
    data => { data.dictionaries.unknown = []; },
    data => { data.areas[0].records[0][data.fields.indexOf("shopname")] = 99; },
    data => { data.areas[0].records[0].splice(0, 2); },
    data => { data.areas[0].records[0].push([0]); },
    data => { data.areas[1].records[0].at(-1).push(data.areas[1].records[0].at(-1)[0]); },
    data => { data.areas.push({ area: 0, records: [] }); }
  ];
  for (const corrupt of corruptions) {
    const data = structuredClone(valid);
    corrupt(data);
    assert.throws(() => decodeRankingData(data), /ranking_data\.json/);
  }
});

test("ranking generator refuses invalid input and noncontiguous areas", () => {
  assert.throws(() => buildRankingData({ generatedAt: source.generatedAt, records: [] }), /records/);
  assert.throws(() => buildRankingData({
    generatedAt: source.generatedAt,
    records: [{ area: 0 }, { area: 1 }, { area: 0 }]
  }), /contiguous/);
  assert.throws(() => buildRankingData({ generatedAt: source.generatedAt, records: [{ area: 63 }] }), /area/);
});

test("ranking generator CLI fails explicitly for an unreadable input file", () => {
  const result = spawnSync(process.execPath, ["tools/build-ranking-data.js", "nonexistent-ranking-source.json"], {
    cwd: path.join(__dirname, ".."), encoding: "utf8"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /nonexistent-ranking-source/);
});
