"use strict";

const fs = require("node:fs");

const DICTIONARY_FIELDS = ["shopname", "mytitleId", "prideId", "onlineBattleRankId"];

function buildRankingData(source) {
  if (!source || typeof source.generatedAt !== "string" || !source.generatedAt ||
      !Array.isArray(source.records) || source.records.length === 0) {
    throw new Error("integrated_data.json must contain generatedAt and non-empty records");
  }

  const fields = [];
  const fieldSet = new Set();
  const seenAreas = new Set();
  let lastArea;
  for (const record of source.records) {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        !Number.isInteger(record.area) || record.area < 0 || record.area > 62) {
      throw new Error("integrated_data.json contains an invalid record or area");
    }
    if (record.area !== lastArea) {
      if (seenAreas.has(record.area)) throw new Error("integrated_data.json areas are not contiguous");
      seenAreas.add(record.area);
      lastArea = record.area;
    }
    for (const key of Object.keys(record)) {
      if (key !== "area" && !fieldSet.has(key)) {
        fieldSet.add(key);
        fields.push(key);
      }
    }
  }

  const dictionaries = Object.fromEntries(DICTIONARY_FIELDS.map(key => [key, []]));
  const indexes = Object.fromEntries(DICTIONARY_FIELDS.map(key => [key, new Map()]));
  const areas = [];
  for (const record of source.records) {
    if (!areas.length || areas[areas.length - 1].area !== record.area) {
      areas.push({ area: record.area, records: [] });
    }
    const missing = [];
    const row = fields.map((key, index) => {
      if (!Object.hasOwn(record, key)) {
        missing.push(index);
        return null;
      }
      const value = record[key];
      if (!Object.hasOwn(indexes, key)) return value;
      const lookup = indexes[key];
      if (!lookup.has(value)) {
        lookup.set(value, dictionaries[key].length);
        dictionaries[key].push(value);
      }
      return lookup.get(value);
    });
    if (missing.length) row.push(missing);
    areas[areas.length - 1].records.push(row);
  }

  return { formatVersion: 1, generatedAt: source.generatedAt, fields, dictionaries, areas };
}

if (require.main === module) {
  if (process.argv.length !== 3) throw new Error("Usage: node tools/build-ranking-data.js integrated_data.json");
  const source = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  process.stdout.write(JSON.stringify(buildRankingData(source)));
}

module.exports = { buildRankingData };
