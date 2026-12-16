"use strict";

const fs = require("node:fs");
const Model = require("../record-poc/model.js");

const IDS = [
  "yellow-timing-anchor-58",
  "yellow-timing-cycle-minus-32",
  "yellow-timing-anchor-58-cycle-minus-32"
];

function report(log, matches) {
  if (!Array.isArray(log.candidateEvents) || !Array.isArray(matches)) {
    throw new Error("分析ログまたは対戦記録の形式が不正です。");
  }
  const events = log.candidateEvents.filter(event =>
    Number.isFinite(event.evaluationTimeMs) &&
    event.analysisDiagnostics && Array.isArray(event.analysisDiagnostics.comparisons) &&
    IDS.every(id => event.analysisDiagnostics.comparisons.some(c =>
      c.id === id && c.status === "computed" && Array.isArray(c.timingCandidates))))
    .sort((a, b) => a.evaluationTimeMs - b.evaluationTimeMs);
  const counts = { records: matches.length, unknownTime: 0, noEvent: 0, ambiguousEvent: 0,
    duplicateEvent: 0, missingCandidate: 0, ambiguousCandidate: 0, pink: 0, unavailable: 0, eligible: 0 };
  const linked = [];
  for (const match of matches) {
    if (!Number.isFinite(match.at)) {
      counts.unknownTime++;
      continue;
    }
    let low = 0, high = events.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (events[mid].evaluationTimeMs <= match.at) low = mid + 1;
      else high = mid;
    }
    const index = low - 1;
    if (index < 0 || match.at - events[index].evaluationTimeMs > 60000) {
      counts.noEvent++;
      continue;
    }
    if (index > 0 && events[index - 1].evaluationTimeMs === events[index].evaluationTimeMs) {
      counts.ambiguousEvent++;
      continue;
    }
    linked.push({ match, event: events[index] });
  }
  const eventCounts = new Map();
  for (const { event } of linked) eventCounts.set(event, (eventCounts.get(event) || 0) + 1);
  const totals = Object.fromEntries(["production", ...IDS].map(id =>
    [id, { selected: 0, selectedRankSum: 0, phaseErrorSumSec: 0, phaseWithin30: 0 }]));
  for (const { match, event } of linked) {
    if (eventCounts.get(event) !== 1) {
      counts.duplicateEvent++;
      continue;
    }
    if (!Array.isArray(event.allCandidatesColumns) || !Array.isArray(event.allCandidates) ||
        !Array.isArray(event.candidates)) throw new Error("候補一覧が不正です。");
    const cols = event.allCandidatesColumns;
    const nameIdx = cols.indexOf("name"), shopIdx = cols.indexOf("shopname");
    const pinkIdx = cols.indexOf("isPinkManaged"), errorIdx = cols.indexOf("phaseError");
    const anchorIdx = cols.indexOf("phaseAnchorType");
    if ([nameIdx, shopIdx, pinkIdx, errorIdx, anchorIdx].some(i => i < 0)) {
      throw new Error("候補一覧に必要な列がありません。");
    }
    const same = p => p.name === match.name && p.shopname === match.shop;
    const rows = event.allCandidates.filter(row => row[nameIdx] === match.name && row[shopIdx] === match.shop);
    if (!rows.length) {
      counts.missingCandidate++;
      continue;
    }
    if (rows.length !== 1) {
      counts.ambiguousCandidate++;
      continue;
    }
    const row = rows[0];
    if (row[pinkIdx]) {
      counts.pink++;
      continue;
    }
    const variants = IDS.map(id => event.analysisDiagnostics.comparisons.find(c => c.id === id));
    const hits = variants.map(c => c.timingCandidates.filter(same));
    if (hits.some(items => items.length !== 1)) {
      counts.ambiguousCandidate++;
      continue;
    }
    if (hits.some(items => items[0].selectedRank !== null &&
        (!Number.isInteger(items[0].selectedRank) || items[0].selectedRank < 1))) {
      throw new Error("比較候補の選出順位が不正です。");
    }
    if (row[anchorIdx] !== "last-update" || !Number.isFinite(row[errorIdx]) ||
        hits.some(items => items[0].status !== "computed" || !Number.isFinite(items[0].phaseError))) {
      counts.unavailable++;
      continue;
    }
    const currentSelected = event.candidates.filter(same);
    if (currentSelected.length > 1) {
      counts.ambiguousCandidate++;
      continue;
    }
    counts.eligible++;
    const observations = [
      { id: "production", selectedRank: currentSelected.length ? event.candidates.indexOf(currentSelected[0]) + 1 : null,
        error: row[errorIdx] },
      ...hits.map((items, i) => ({ id: IDS[i], selectedRank: items[0].selectedRank,
        error: items[0].phaseError }))
    ];
    for (const observation of observations) {
      const total = totals[observation.id];
      total.selected += Number(observation.selectedRank !== null);
      total.selectedRankSum += observation.selectedRank ?? 0;
      total.phaseErrorSumSec += observation.error;
      total.phaseWithin30 += Number(observation.error <= 30);
    }
  }
  for (const total of Object.values(totals)) {
    total.selectionRate = counts.eligible ? total.selected / counts.eligible : null;
    total.meanSelectedRank = total.selected ? total.selectedRankSum / total.selected : null;
    total.meanPhaseErrorSec = counts.eligible ? total.phaseErrorSumSec / counts.eligible : null;
    delete total.selectedRankSum;
    delete total.phaseErrorSumSec;
  }
  return { eventWindowSec: 60, counts, comparisons: totals };
}

function main(args) {
  if (args.length !== 2) throw new Error("使用方法: node tools\\phase-timing-report.js Viewer分析ログ.json 対戦記録バックアップ.json");
  const readJson = path => JSON.parse(fs.readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  const log = readJson(args[0]);
  const backup = Model.validateBackup(readJson(args[1]));
  const matches = backup.records.map(record => {
    const dateTime = Model.matchDateTime(record, backup.settings.shopAliases);
    const timed = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(dateTime) &&
      !dateTime.endsWith(" 00:00:00");
    return {
      name: record.values.opponent,
      shop: record.values.homeShop,
      at: timed ? Date.parse(dateTime.replace(" ", "T") + "+09:00") : null
    };
  });
  console.log(JSON.stringify(report(log, matches), null, 2));
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { report };
