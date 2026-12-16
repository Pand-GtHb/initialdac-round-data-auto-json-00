"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const Model = require("../record-poc/model.js");
const { report } = require("../tools/phase-timing-report.js");

const ids = ["yellow-timing-anchor-58", "yellow-timing-cycle-minus-32",
  "yellow-timing-anchor-58-cycle-minus-32"];

function event(at) {
  return {
    evaluationTimeMs: at,
    allCandidatesColumns: ["name", "shopname", "isPinkManaged", "phaseError", "phaseAnchorType"],
    allCandidates: [["A", "S", 0, 40, "last-update"], ["P", "S", 1, 10, "pink-last-match"]],
    candidates: [{ name: "A", shopname: "S" }],
    analysisDiagnostics: { comparisons: ids.map((id, i) => ({
      id, status: "computed",
      timingCandidates: [
        { name: "A", shopname: "S", status: "computed", phaseError: 10 + i, selectedRank: i === 1 ? null : 1 },
        { name: "P", shopname: "S", status: "pink-unchanged", phaseError: null, selectedRank: 2 }
      ]
    })) }
  };
}

test("reports only saved matches linked to a recent event and compares the same Yellow cases", () => {
  const result = report({ candidateEvents: [event(100000), event(300000)] }, [
    { name: "A", shop: "S", at: 110000 },
    { name: "P", shop: "S", at: 310000 },
    { name: "A", shop: "S", at: null },
    { name: "A", shop: "S", at: 200000 }
  ]);
  assert.equal(result.counts.eligible, 1);
  assert.equal(result.counts.pink, 1);
  assert.equal(result.counts.unknownTime, 1);
  assert.equal(result.counts.noEvent, 1);
  assert.equal(result.comparisons.production.meanPhaseErrorSec, 40);
  assert.equal(result.comparisons[ids[0]].phaseWithin30, 1);
  assert.equal(result.comparisons[ids[1]].selected, 0);
});

test("excludes ambiguous, absent and unavailable cases without inventing results", () => {
  const e = event(100000);
  e.analysisDiagnostics.comparisons[0].timingCandidates[0].status = "unavailable";
  assert.equal(report({ candidateEvents: [e] }, [{ name: "A", shop: "S", at: 101000 }]).counts.unavailable, 1);
  assert.equal(report({ candidateEvents: [e] }, [{ name: "B", shop: "S", at: 101000 }]).counts.missingCandidate, 1);
  assert.equal(report({ candidateEvents: [e] }, [
    { name: "A", shop: "S", at: 101000 }, { name: "B", shop: "S", at: 102000 }
  ]).counts.duplicateEvent, 2);
  assert.equal(report({ candidateEvents: [e, event(100000)] },
    [{ name: "A", shop: "S", at: 101000 }]).counts.ambiguousEvent, 1);
  delete e.analysisDiagnostics.comparisons[0].timingCandidates[0].selectedRank;
  assert.throws(() => report({ candidateEvents: [e] }, [{ name: "A", shop: "S", at: 101000 }]), /順位/);
});

test("matches the latest event regardless of input order at the exact 60-second boundary", () => {
  const late = event(200000), early = event(100000);
  const result = report({ candidateEvents: [late, early] }, [
    { name: "A", shop: "S", at: 160000 },
    { name: "A", shop: "S", at: 260001 }
  ]);
  assert.equal(result.counts.eligible, 1);
  assert.equal(result.counts.noEvent, 1);
});

test("CLI reads a Recorder backup and treats midnight as unknown", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phase-report-"));
  const logFile = path.join(dir, "log.json"), backupFile = path.join(dir, "backup.json");
  t.after(() => {
    fs.unlinkSync(logFile);
    fs.unlinkSync(backupFile);
    fs.rmdirSync(dir);
  });
  const record = Model.newDraft();
  Object.assign(record.values, { date: "2026-12-01", opponent: "A", homeShop: "S", win: "1" });
  record.opponentConfirmedAt = "2026-12-01T10:00:10+09:00";
  const midnight = Model.newDraft();
  Object.assign(midnight.values, { date: "2026-12-01", opponent: "A", homeShop: "S", win: "1" });
  midnight.opponentConfirmedAt = "2026-12-01T00:00:00+09:00";
  const backup = { schema: 1, records: [record, midnight], draft: Model.newDraft(),
    settings: structuredClone(Model.defaultSettings) };
  fs.writeFileSync(logFile, JSON.stringify({ candidateEvents: [event(Date.parse("2026-12-01T10:00:00+09:00"))] }));
  fs.writeFileSync(backupFile, JSON.stringify(backup));
  const result = spawnSync(process.execPath, [path.join(__dirname, "..", "tools", "phase-timing-report.js"),
    logFile, backupFile], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.counts.eligible, 1);
  assert.equal(output.counts.unknownTime, 1);
});
