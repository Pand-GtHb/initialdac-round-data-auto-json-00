const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildRankingData } = require('../tools/build-ranking-data.js');

const emptyRankingData = generatedAt => ({
  formatVersion: 1, generatedAt, fields: [],
  dictionaries: { shopname: [], mytitleId: [], prideId: [], onlineBattleRankId: [] },
  areas: []
});

// Ensure browser globals are mocked for Node.js test environment
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.document = {
  getElementById: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  createElement: (tag) => ({
    getContext: () => ({ measureText: (s) => ({ width: (s || '').length * 8 }) }),
    style: {}
  })
};
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {}
};

const ViewerUtils = require('../0100_utils.js');
const ViewerDomain = require('../0200_domain.js');
const ViewerPersistence = require('../0300_persistence.js');
const ViewerData = require('../0400_data.js');
globalThis.ViewerDomain = ViewerDomain;
const ViewerMatching = require('../0500_matching.js');
const ViewerUI = require('../0600_ui.js');
const ViewerApp = require('../0700_app.js');

test('configured update monitoring covers each six-minute window with exclusive end', () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'update_watch_config.json'), 'utf8'));
  const previous = ViewerApp.State.updateWatchConfig;
  try {
    ViewerApp.applyUpdateWatchConfigJson(config);
    assert.equal(ViewerApp.State.updateWatchConfig.intervalSeconds, 15);
    for (const startMinute of [4, 19, 34, 49]) {
      const start = Date.parse('2026-12-28T18:00:00+09:00') + startMinute * 60_000;
      assert.equal(ViewerApp.isWithinUpdateWatchWindow(start - 1), false);
      assert.equal(ViewerApp.isWithinUpdateWatchWindow(start), true);
      assert.equal(ViewerApp.isWithinUpdateWatchWindow(start + 6 * 60_000 - 1), true);
      assert.equal(ViewerApp.isWithinUpdateWatchWindow(start + 6 * 60_000), false);
    }
  } finally {
    ViewerApp.State.updateWatchConfig = previous;
  }
});

test('record integration derives Pink, area history and missing candidates from saved matches', () => {
  const now = Date.parse('2026-12-07T03:00:00+09:00');
  const first = Date.parse('2026-12-06T04:00:00+09:00');
  const latest = Date.parse('2026-12-07T02:00:00+09:00');
  const match = (name, shop, at, area, rankKey, pridePoint = '') =>
    ({ name, shop, at, area, rankKey, pridePoint });
  const players = [
    { name: '公開相手', shopname: '所属店', area: '24' },
    { name: '曖昧', shopname: '同店' },
    { name: '曖昧', shopname: '同店' }
  ];
  const result = ViewerApp.buildRecordIntegration({
    day: '2026-12-06',
    matches: [
      match('公開相手', '所属店', first, '東京都', 'R4'),
      match('非公開相手', '別店', first, '大阪府', 'P_C', '500'),
      match('非公開相手', '別店', latest, '東京都', 'P_C', '510'),
      match('曖昧', '同店', latest, '大阪府', 'R4')
    ]
  }, players, { 12: '東京都', 24: '大阪府' }, now);
  const key = ViewerDomain.buildPlayerIdentityKey({ name: '非公開相手', shopname: '別店' });
  const publicKey = ViewerDomain.buildPlayerIdentityKey({ name: '公開相手', shopname: '所属店' });
  assert.equal(result.targets[publicKey].battleArea, '12');
  assert.deepEqual(result.targets[key].history, [first, latest]);
  assert.equal(result.targets[key].lastCopiedAt, latest);
  assert.equal(result.targets[key].battleArea, '12');
  assert.deepEqual(result.areaHistory.map(item => item.area), ['12', '24', '12', '24']);
  assert.equal(result.candidates.length, 2);
  const recorded = result.candidates.find(player => player.name === '非公開相手');
  assert.equal(recorded.pridePoint, '510');
  assert.equal(recorded.area, '12');
  assert.equal(recorded.__homeArea, '');
  const integrated = result.candidates.find(player => player.name === '公開相手');
  assert.equal(integrated.area, '12');
  assert.equal(integrated.__homeArea, '24');
  assert.equal(ViewerApp.parseDateJST(recorded.updateDate).getTime(), latest);
  assert.equal(ViewerDomain.getPlayerRankKey(recorded), 'P_C');
  assert.ok(result.overrideKeys.has(publicKey));
  const previousTargets = ViewerApp.State.pinkTargets;
  try {
    result.targets[key].dailyKey = ViewerPersistence.buildDailyKey(new Date(), 540);
    ViewerApp.State.pinkTargets = result.targets;
    const timing = ViewerApp.getCandidateTimingLog(recorded, now);
    assert.equal(timing.phaseAnchorType, 'pink-last-match');
    assert.equal(timing.phaseAnchorAtMs, latest);
    assert.equal(timing.pinkLastEncounterAgeSec, (now - latest) / 1000);
  } finally {
    ViewerApp.State.pinkTargets = previousTargets;
  }
  assert.throws(() => ViewerApp.buildRecordIntegration({ day: '2026-12-07', matches: [] },
    players, {}, now), /当日実績/);
});

test('record-only opponents without rank remain Pink targets but not prediction candidates', () => {
  const at = Date.parse('2026-12-07T04:00:00+09:00');
  const result = ViewerApp.buildRecordIntegration({
    day: '2026-12-07', matches: [
      { name: 'ランク不明', shop: '所属店', at, area: '', rankKey: '', pridePoint: '' }
    ]
  }, [], {}, at);
  const key = ViewerDomain.buildPlayerIdentityKey({ name: 'ランク不明', shopname: '所属店' });
  assert.equal(result.targets[key].lastCopiedAt, at);
  assert.deepEqual(result.candidates, []);
});

test('recorded opponents merge by a unique name only when a shop is missing', () => {
  const at = Date.parse('2026-12-07T04:00:00+09:00');
  const players = [
    { name: '一意', shopname: '所属店', starCnt: 7 },
    { name: '同名', shopname: 'Ａ店' }, { name: '同名', shopname: 'Ｂ店' },
    { name: '別店舗', shopname: '元店' },
    { name: '未設定', shopname: '' }
  ];
  const match = (name, shop, rankKey = 'R4') =>
    ({ name, shop, at, area: '大阪府', rankKey, pridePoint: '' });
  const result = ViewerApp.buildRecordIntegration({ day: '2026-12-07', matches: [
    match('一意', ''), match('同名', ''), match('別店舗', '別店'), match('未設定', '新店'),
    match('ランク不明', '', '')
  ] }, players, { 24: '大阪府' }, at);
  const key = player => ViewerDomain.buildPlayerIdentityKey(player);
  assert.ok(result.overrideKeys.has(key(players[0])));
  assert.ok(result.overrideKeys.has(key(players[4])));
  assert.ok(!result.overrideKeys.has(key(players[1])));
  assert.ok(!result.overrideKeys.has(key(players[2])));
  assert.ok(!result.overrideKeys.has(key(players[3])));
  assert.equal(result.candidates.find(p => p.name === '一意').shopname, '所属店');
  assert.equal(result.candidates.find(p => p.name === '一意').starCnt, 4);
  assert.equal(result.candidates.find(p => p.name === '同名').shopname, '');
  assert.ok(result.targets[key({ name: '未設定', shopname: '新店' })]);
  assert.ok(result.targets[key({ name: 'ランク不明', shopname: '' })]);
  assert.ok(!result.candidates.some(p => p.name === 'ランク不明'));
});

test('recorded players override stale Viewer data and ignore Viewer rank and time filters', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const previousQuery = document.querySelectorAll;
  const previousGet = document.getElementById;
  try {
    document.getElementById = () => null;
    document.querySelectorAll = selector => selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.phaseDiag = { yellow: { sampleCount: 0, trust: 0 }, pink: { sampleCount: 0, trust: 0 } };
    State.yellowSamples = [];
    const day = ViewerPersistence.buildDailyKey(new Date(), 540);
    const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
    const now = Date.parse(`${date}T12:00:00+09:00`);
    const at = now - 20 * 60 * 1000;
    State.generatedAt = new Date(now).toISOString();
    State.all = [
      { name: '記録あり', shopname: '店', area: '12', onlineBattleRankId: ViewerDomain.RUBY_ID,
        starCnt: 7, updateDate: new Date(now - 5 * 60 * 60 * 1000).toISOString() },
      { name: '不明', shopname: '店', area: '12', onlineBattleRankId: ViewerDomain.RUBY_ID,
        starCnt: 7, updateDate: new Date(now).toISOString() }
    ];
    ViewerApp.applyAreaListJson({ areas: [{ area: 12, areaName: '東京都' }, { area: 24, areaName: '大阪府' }] });
    ViewerApp.setRecordIntegration({ day: date, myRankKey: 'R7', matches: [
      { name: '記録あり', shop: '', area: '大阪府', at, rankKey: 'R4', pridePoint: '' },
      { name: '不明', shop: '店', area: '大阪府', at, rankKey: '', pridePoint: '' }
    ] }, now);
    ViewerApp.applyFilters();
    assert.deepEqual(State.filtered.map(p => p.name), ['記録あり']);
    assert.equal(State.filtered[0].area, '24');
    assert.equal(State.filtered[0].starCnt, 4);
    ViewerApp.buildMatchingCandidates({ evaluationTimeMs: now, clickedAtMs: now });
    assert.ok(State.matchingScoredAll.some(p => p.name === '記録あり'));
    assert.ok(!State.matchingScoredAll.some(p => p.name === '不明'));
  } finally {
    Object.assign(State, previous);
    document.querySelectorAll = previousQuery;
    document.getElementById = previousGet;
  }
});

test('recorded battle areas are used in live scoring instead of affiliation areas', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const previousQuery = document.querySelectorAll;
  try {
    document.querySelectorAll = selector => selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.phaseDiag = { yellow: { sampleCount: 0, trust: 0 }, pink: { sampleCount: 0, trust: 0 } };
    State.yellowSamples = [];
    const day = ViewerPersistence.buildDailyKey(new Date(), 540);
    const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
    const now = Date.parse(`${date}T12:00:00+09:00`);
    const at = now - 20 * 60 * 1000;
    const players = [
      { name: '公開相手', shopname: '所属店', area: '12',
        onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, updateDate: new Date(at).toISOString() },
      { name: '未対戦', shopname: '別店', area: '12',
        onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, updateDate: new Date(at).toISOString() },
      { name: '所属大阪', shopname: '別店', area: '24',
        onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, updateDate: new Date(at).toISOString() },
      { name: '対戦場所不明', shopname: '別店', area: '24',
        onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, updateDate: new Date(at).toISOString() },
      { name: '所属ゼロ', shopname: '別店', area: 0,
        onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, updateDate: new Date(at).toISOString() }
    ];
    State.all = players;
    ViewerApp.applyAreaListJson({ areas: [
      { area: 12, areaName: '東京都' }, { area: 24, areaName: '大阪府' }
    ] });
    ViewerApp.setRecordIntegration({
      day: date, myRankKey: 'R7',
      matches: [{ name: '公開相手', shop: '所属店', area: '大阪府', at, rankKey: 'R7', pridePoint: '' },
        { name: '記録相手', shop: '記録店', area: '大阪府', at, rankKey: 'R7', pridePoint: '' },
        { name: '対戦場所不明', shop: '別店', area: '', at, rankKey: 'R7', pridePoint: '' }]
    }, now);
    State.filtered = [players[1], players[2], players[4], ...State.recordCandidates];
    ViewerApp.buildMatchingCandidates({ evaluationTimeMs: now, clickedAtMs: now });
    const known = State.matchingScoredAll.find(p => p.name === '公開相手');
    const missing = State.matchingScoredAll.find(p => p.name === '未対戦');
    const home = State.matchingScoredAll.find(p => p.name === '所属大阪');
    const fallback = State.matchingScoredAll.find(p => p.name === '対戦場所不明');
    const zero = State.matchingScoredAll.find(p => p.name === '所属ゼロ');
    const recordOnly = State.matchingScoredAll.find(p => p.name === '記録相手');
    assert.equal(known.area, '24');
    assert.equal(known.__battleArea, '24');
    assert.equal(missing.__battleArea, '');
    assert.equal(known.__detail.areaTotalCount, 3);
    assert.ok(recordOnly.__detail.areaBoost > 1);
    const comparisons = ViewerApp.buildAnalysisDiagnostics().comparisons;
    const baseline = comparisons.find(c => c.id === 'battle-area-weight-0.00');
    const weighted = comparisons.find(c => c.id === 'battle-area-weight-0.20');
    const row = (result, name) => result.candidates.find(p => p.name === name);
    assert.ok(row(weighted, '公開相手').slotScore > row(baseline, '公開相手').slotScore);
    assert.equal(row(weighted, '未対戦').slotScore, row(baseline, '未対戦').slotScore);
    assert.equal(known.__detail.battleHistoryAreaSource, 'battle');
    assert.equal(known.__detail.battleHistoryArea, '24');
    assert.equal(home.__detail.battleHistoryAreaSource, 'home');
    assert.equal(home.__detail.battleHistoryArea, '24');
    assert.ok(known.__detail.battleHistoryBoost > 1);
    assert.equal(home.__detail.battleHistoryBoost, known.__detail.battleHistoryBoost);
    assert.equal(fallback.__detail.battleHistoryAreaSource, 'home');
    assert.equal(fallback.__detail.battleHistoryArea, '24');
    assert.equal(fallback.__detail.battleHistoryBoost, known.__detail.battleHistoryBoost);
    assert.equal(zero.__detail.battleHistoryArea, '0');
    assert.equal(zero.__detail.battleHistoryAreaSource, 'home');
    assert.equal(missing.__detail.battleHistoryBoost, 1);
    const rowData = ViewerApp.buildAllCandidateRow(home);
    const loggedRow = Object.fromEntries(ViewerApp.ALL_CANDIDATES_COLUMNS.map((key, index) => [key, rowData[index]]));
    assert.equal(loggedRow.battleHistoryAreaSource, 'home');
    assert.equal(loggedRow.battleHistoryMatchCount, 2);
    assert.equal(loggedRow.battleHistorySampleCount, 2);
    assert.equal(loggedRow.battleHistoryBoost, home.__detail.battleHistoryBoost);
    assert.equal(ViewerApp.buildScoreBreakdownLog(known.__detail).battleHistoryAreaSource, 'battle');
  } finally {
    Object.assign(State, previous);
    document.querySelectorAll = previousQuery;
  }
});

test('record integration rejects identity-key collisions instead of guessing a player', () => {
  const at = Date.parse('2026-12-07T01:00:00+09:00');
  const match = (name, shop) => ({ name, shop, at, area: '東京都', rankKey: 'R4', pridePoint: '' });
  const snapshot = { day: '2026-12-06', matches: [match('A@@B', 'C'), match('A', 'B@@C')] };
  const result = ViewerApp.buildRecordIntegration(snapshot, [], { 12: '東京都' }, at);
  assert.deepEqual(result.targets, {});
  assert.deepEqual(result.areaHistory, [{ t: at, area: '12' }, { t: at, area: '12' }]);
  assert.deepEqual(result.candidates, []);
  const one = ViewerApp.buildRecordIntegration({ ...snapshot, matches: [snapshot.matches[0]] },
    [{ name: 'A', shopname: 'B@@C' }], { 12: '東京都' }, at);
  assert.deepEqual(one.targets, {});
  assert.deepEqual(one.areaHistory, [{ t: at, area: '12' }]);
});

test('Recorder area samples reach scoring without identifying or double counting opponents', () => {
  const Model = require('../record-poc/model.js');
  const now = Date.parse('2026-12-07T02:00:00+09:00');
  const saved = (name, area, time, id) => {
    const item = Model.newDraft();
    Object.assign(item.values, { opponent: name, homeShop: '所属店', battleArea: area, date: '2026-12-07',
      opponentRank: 'ルビー', opponentStars: '★★★★' });
    if (time) item.opponentConfirmedAt = `2026-12-07T${time}+09:00`;
    if (id) item.id = id;
    return item;
  };
  const snapshot = Model.viewerSnapshot([
    saved('', '東京都', '00:10:00'),
    saved('相手不明 (Data_No. 818)', '東京都', null, 'excel-datano:818'),
    saved('相手', '東京都', '01:00:00'),
    saved('相手', '大阪府', '01:01:00'),
    saved('', '未登録', '01:10:00'),
    saved('', '重複エリア', '01:20:00')
  ], { myRank: '', myStars: '' }, {}, now);
  const result = ViewerApp.buildRecordIntegration(snapshot, [],
    { 12: '東京都', 24: '大阪府', 25: '重複エリア', 26: '重複エリア' }, now);
  assert.deepEqual(result.areaHistory.map(item => item.area), ['12', '12', '12', '24']);
  assert.equal(Object.keys(result.targets).length, 1);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(snapshot.phaseLearning, { yellow: [], pink: [] });
  const candidate = { __historyArea: '12', __historyAreaSource: 'home', __score: 1, __slotScore: 1,
    __detail: { slotScore: 1, recentAreaAppliedBoost: 1 } };
  const scoringConfig = ViewerMatching.resolveScoringConfig({
    meta: { schemaVersion: 1, version: 'test' },
    candidateSelection: { areaBoost: { battleHistory: { enabled: true, weight: 0.1, smoothingCount: 2 } } }
  });
  ViewerMatching.applyCandidateBattleHistoryBoost([candidate], {
    scoringConfig, copyAreaHistory: result.areaHistory, evaluationTimeMs: now
  });
  assert.equal(candidate.__detail.battleHistorySampleCount, 4);
  assert.equal(candidate.__detail.battleHistoryMatchCount, 3);
  assert.ok(Math.abs(candidate.__slotScore - 1.05) < 1e-12);
});

test('record integration rejects malformed area samples instead of falling back to matches', () => {
  const at = Date.parse('2026-12-07T01:00:00+09:00');
  const snapshot = { day: '2026-12-06', matches: [
    { name: '相手', shop: '店', at, area: '東京都', rankKey: 'R4', pridePoint: '' }
  ] };
  for (const areaMatches of [null, [{}], [{ area: '東京都', at: at + 1 }],
    [{ area: '東京都', at: Date.parse('2026-12-06T03:59:59+09:00') }]]) {
    assert.throws(() => ViewerApp.buildRecordIntegration({ ...snapshot, areaMatches }, [],
      { 12: '東京都' }, at), /対戦エリア実績が不正/);
  }
  const empty = ViewerApp.buildRecordIntegration({ ...snapshot, areaMatches: [] }, [], { 12: '東京都' }, at);
  assert.deepEqual(empty.areaHistory, []);
  assert.equal(Object.keys(empty.targets).length, 1);
});

test('record integration replaces prior Pink and area state on every snapshot', () => {
  const state = ViewerApp.State;
  const previous = {
    all: state.all, recordSnapshot: state.recordSnapshot, recordCandidates: state.recordCandidates,
    pinkTargets: state.pinkTargets, copyAreaHistory: state.copyAreaHistory,
    phaseAdjust: state.phaseAdjust, pinkCycleState: state.pinkCycleState,
    phaseDiag: state.phaseDiag, scoringConfig: state.scoringConfig, myRankKey: state.myRankKey
  };
  try {
    state.all = [];
    state.phaseAdjust = { yellow: 2, pink: 12 };
    state.phaseDiag = { ...state.phaseDiag };
    state.scoringConfig = null;
    ViewerApp.applyAreaListJson({ areas: [{ area: 12, areaName: '東京都' }] });
    const at = Date.parse('2026-12-07T01:00:00+09:00');
    const snapshot = { day: '2026-12-06', myRankKey: 'R4', matches: [
      { name: '相手', shop: '所属店', at, area: '東京都', rankKey: 'R4', pridePoint: '' }
    ] };
    ViewerApp.setRecordIntegration(snapshot, at);
    assert.equal(state.myRankKey, 'R4');
    assert.equal(state.recordCandidates.length, 1);
    assert.equal(Object.keys(state.pinkTargets).length, 1);
    assert.equal(state.copyAreaHistory.length, 1);
    assert.equal(state.phaseAdjust.pink, 0);
    assert.equal(state.phaseAdjust.yellow, 2);
    ViewerApp.setRecordIntegration({ ...snapshot, matches: [] }, at);
    assert.deepEqual(state.pinkTargets, {});
    assert.deepEqual(state.copyAreaHistory, []);
    assert.deepEqual(state.recordCandidates, []);
  } finally {
    Object.assign(state, previous);
  }
});

test('App constants and configuration are exported', () => {
  assert.equal(typeof ViewerApp.BASE_URL, 'string');
  assert.equal(ViewerApp.STATE.SUMMARY, 'summary');
  assert.equal(ViewerApp.STATE.DETAIL, 'detail');
  assert.equal(ViewerApp.STATE.MATCHING, 'matching');
  assert.equal(ViewerApp.DEFAULT_FILTER_MINUTES, 60);
  assert.equal(ViewerApp.DEFAULT_MY_RANK_KEY, 'R7');
  assert.equal(typeof ViewerApp.ANALYSIS_SCRIPT_VERSION, 'string');
  assert.ok(Array.isArray(ViewerApp.ALL_CANDIDATES_COLUMNS));
  assert.ok(ViewerApp.ALL_CANDIDATES_COLUMNS.includes('slotScore'));
});

test('Time filter defaults to 60 minutes and preserves explicit selections', () => {
  const previousConfig = ViewerApp.State.scoringConfig;
  const previousGetElementById = document.getElementById;
  try {
    document.getElementById = () => null;
    ViewerApp.State.scoringConfig = null;
    assert.equal(ViewerApp.readRangeMinutes(), 60);
    const source = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8'));
    ViewerApp.State.scoringConfig = ViewerMatching.resolveScoringConfig(source);
    assert.equal(ViewerApp.readRangeMinutes(), 60);
    ViewerApp.State.scoringConfig.viewerDefaults.filterMinutes = 120;
    assert.equal(ViewerApp.readRangeMinutes(), 120);
    document.getElementById = id => id === 'rangeSelect' ? { value: '30' } : null;
    assert.equal(ViewerApp.readRangeMinutes(), 30);
  } finally {
    ViewerApp.State.scoringConfig = previousConfig;
    document.getElementById = previousGetElementById;
  }
});

test('Default time filter includes exactly 60 minutes before generatedAt, not prediction time', () => {
  const { State } = ViewerApp;
  const previous = {
    scoringConfig: State.scoringConfig, generatedAt: State.generatedAt,
    latestUpdateAt: State.latestUpdateAt, all: State.all, filtered: State.filtered
  };
  const previousGetElementById = document.getElementById;
  try {
    document.getElementById = () => null;
    State.scoringConfig = null;
    State.generatedAt = '2026/10/26 18:00:00';
    State.latestUpdateAt = '2026/10/26 18:10:00';
    State.all = [
      { updateDate: '2026/10/26 16:59:59' },
      { updateDate: '2026/10/26 17:00:00' },
      { updateDate: '2026/10/26 17:00:01' },
      { updateDate: '2026/10/26 18:00:10' }
    ];
    ViewerApp.applyFilters();
    assert.deepEqual(State.filtered, State.all.slice(1));
  } finally {
    Object.assign(State, previous);
    document.getElementById = previousGetElementById;
  }
});

test('Initial JSON request results preserve successes and isolate failures', async () => {
  let successCalls = 0;
  let failureCalls = 0;
  const results = await ViewerApp.settleInitialJsonRequests([
    () => {
      successCalls++;
      return Promise.resolve({ name: 'loaded' });
    },
    () => {
      failureCalls++;
      return Promise.reject(new Error('offline'));
    }
  ]);

  assert.equal(successCalls, 1);
  assert.equal(failureCalls, 1);
  assert.equal(results[0].status, 'fulfilled');
  assert.deepEqual(results[0].value, { name: 'loaded' });
  assert.equal(results[1].status, 'rejected');
  assert.match(results[1].reason.message, /offline/);
});

function createLoadedDataApp({ realData = false, areaPhaseCalls = null, renders = null, pruneCandidates = null } = {}) {
  const vm = require('node:vm');
  const records = [];
  const errors = [];
  const warnings = [];
  const messages = [];
  const clipboard = [];
  const storage = {};
  const context = vm.createContext({
    console, Date, setTimeout, clearTimeout, performance, TextEncoder, AbortController,
    crypto: require('node:crypto'),
    localStorage: {
      getItem: key => storage[key] ?? null,
      setItem: (key, value) => { storage[key] = String(value); },
      removeItem: key => { delete storage[key]; },
      key: i => Object.keys(storage)[i],
      get length() { return Object.keys(storage).length; }
    },
    document: {
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      querySelectorAll: selector => selector.includes('.ruby-filter:checked')
        ? [{ value: '6' }, { value: '7' }] : [],
      createElement: () => ({ style: {} }),
      head: { appendChild() {} }
    },
    navigator: { clipboard: { writeText: async text => { clipboard.push(text); } } }
  });
  for (const file of ['0100_utils.js', '0200_domain.js', '0300_persistence.js',
    '0400_data.js', '0500_matching.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  }
  if (areaPhaseCalls) {
    const calculate = context.ViewerMatching.applyCandidateAreaPhaseDiagnostics;
    context.ViewerMatching.applyCandidateAreaPhaseDiagnostics = (...args) => {
      areaPhaseCalls.push(args[0].length);
      return calculate(...args);
    };
  }
  let logContext = () => ({});
  context.ViewerPersistence.setLogContextProvider = provider => { logContext = provider; };
  context.ViewerPersistence.logEvent = (type, record) => records.push({ e: type, ...logContext(), ...record });
  if (pruneCandidates) context.ViewerPersistence.pruneCandidateEventsStore = pruneCandidates;
  if (!realData) {
    context.ViewerData.fetchLatestUpdateJson = (...args) => context.latestUpdateRequest(...args);
    context.ViewerData.fetchRoundDataJson = (...args) => context.roundDataRequest(...args);
  }
  context.ViewerUI = {
    log: (message, options) => messages.push({ message, options }),
    logWarn: message => warnings.push(message), logError: message => errors.push(message),
    renderMatchingHeader() {}, renderMatchingTable() {}, renderSummary() {},
    renderDetailTable() { renders?.push(['rank']); },
    renderAreaDetailTable(area) { renders?.push(['area', area]); },
    switchDisplayView() {}, startProgress() {}, stopProgress() {}
  };
  const source = fs.readFileSync(path.join(__dirname, '..', '0700_app.js'), 'utf8')
    .replace('    buildRecordIntegration,', '    setupRecordBridge,\n    buildRecordIntegration,');
  vm.runInContext(source, context);
  const app = context.ViewerApp;
  app.applyScoringConfigJson(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
  const { State } = app;
  State.generatedAt = new Date(Date.now() - 600000).toISOString();
  State.latestUpdateAt = new Date(Date.now() - 60000).toISOString();
  State.all = Array.from({ length: 15 }, (_, i) => ({
    name: `LOADED_${i}`, shopname: `SHOP_${i}`,
    onlineBattleRankId: context.ViewerDomain.RUBY_ID,
    starCnt: i < 10 ? 6 : 7, area: '1',
    updateDate: new Date(Date.now() - 690000).toISOString()
  }));
  app.applyFilters();
  return { app, context, records, errors, warnings, clipboard, messages };
}

test('Newer published data does not block matching or candidate regeneration', () => {
  const { app, records, errors } = createLoadedDataApp();
  const { State } = app;
  assert.equal(app.isIntegratedDataBehindLatestUpdate(), true);
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  assert.equal(State.currentView, app.STATE.MATCHING);
  assert.equal(State.matchingList.length, 10);
  assert.equal(State.matchingScoredAll.length, 15);
  const saved = records.find(r => r.e === 'candidate');
  assert(saved);
  assert.equal(saved.integratedDataGeneratedAt, State.generatedAt);
  assert.equal(saved.latestUpdateAt, State.latestUpdateAt);
  assert.equal(State.latestCandidateEventIdForCopy, saved.id);
  app.buildMatchingCandidates({ saveEvent: false });
  assert.equal(State.matchingList.length, 10);
  assert.equal(errors.length, 0);
});

test('MW skips log-only AREA diagnostics without changing selected candidates', () => {
  const calls = [];
  const { app } = createLoadedDataApp({ areaPhaseCalls: calls });
  const evaluationTimeMs = Date.now();
  for (const player of app.State.all) {
    player.updateDate = new Date(evaluationTimeMs - 3 * 345000).toISOString();
  }
  for (const [index, rank] of ['R6', 'R7'].entries()) {
    app.syncMyRankSelection(rank);
    app.buildMatchingCandidates({ mode: 'matching', evaluationTimeMs });
    const selected = app.State.matchingList.map(p => [p.name, p.shopname, p.__score, p.__slotScore]);
    assert.ok(app.State.matchingScoredAll.length > 0);
    assert.ok(app.State.matchingScoredAll.every(p => p.__detail.decay === Math.exp(-0.06 * 3)));
    assert.equal(calls.length, index + 1);
    const wave = app.evaluateWaveMatchingCandidates(evaluationTimeMs);
    assert.deepEqual(wave.matchingList.map(p => [p.name, p.shopname, p.__score, p.__slotScore]), selected);
    assert.equal(calls.length, index + 1);
  }
});

test('Live three-group selection logs group ranks and bypasses population transfers', async () => {
  const { app, records } = createLoadedDataApp();
  app.State.myRankKey = 'R6';
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const event = records.find(r => r.e === 'candidate');
  assert.equal(app.State.matchingSlotAllocationDiagnostics.reason, 'three-group-fixed-quotas');
  assert.equal(app.State.matchingSlotPlan.reduce((sum, p) => sum + p.slots, 0), 8);
  assert(app.State.matchingSlotPlan.every(p => p.selectionPolicy === 'three-group'));
  const pool = event.allCandidates.map(values =>
    Object.fromEntries(event.allCandidatesColumns.map((key, index) => [key, values[index]])));
  assert(pool.every(p => ['same', 'higher'].includes(p.slotBucket)));
  assert(pool.every(p => Number.isInteger(p.slotRank) && p.slotRank > 0));
  const previousPolicyShadow = event.analysisDiagnostics.comparisons.find(
    comparison => comparison.id === 'yellow-phase-no-decay-through-4');
  assert.equal(previousPolicyShadow.parameters.noDecayThroughCycleCount, 4);
  const selected = app.State.matchingList[0];
  assert.match(app.buildPlayerRankSummaryText(selected), /枠内/);
  app.copyToClipboard(selected.name, selected.name, selected.shopname);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(records.some(r => r.e === 'copy'), false);
});

test('Update detection retains loaded candidates, ranks and prediction links', async () => {
  const { app, context, errors, warnings } = createLoadedDataApp();
  const { State } = app;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const list = State.matchingList;
  const ranked = State.matchingRankedAll;
  const predictionId = State.latestCandidateEventIdForCopy;
  State.latestUpdateAt = State.generatedAt;
  const newer = new Date().toISOString();
  context.latestUpdateRequest = async () => ({ lastUpdated: newer });
  context.roundDataRequest = async () => { throw new Error('prefetch offline'); };
  await app.checkUpdate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(State.latestUpdateAt, newer);
  assert.equal(State.pendingPrefetchForUpdateAt, newer);
  assert.equal(State.matchingList, list);
  assert.equal(State.matchingRankedAll, ranked);
  assert.equal(State.latestCandidateEventIdForCopy, predictionId);
  assert.equal(State.activeCandidateEventId, predictionId);
  assert.equal(State.prefetchInFlight, null);
  assert(warnings.some(message => message.includes('prefetch offline')));
  assert.equal(errors.length, 0);
});

test('Successful automatic prefetch stays unalerted and preserves the current prediction', async () => {
  const { app, context } = createLoadedDataApp();
  const classes = new Set();
  const button = { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'reloadBtn' ? button : id === 'matchingUpdateStatus' ? status : null;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const previousList = app.State.matchingList;
  const previousCopyId = app.State.latestCandidateEventIdForCopy;
  const previousGeneration = app.State.generatedAt;
  app.State.latestUpdateAt = previousGeneration;
  const generation = new Date().toISOString();
  let finish;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = () => new Promise(resolve => { finish = resolve; });

  await app.checkUpdate();
  assert.equal(classes.has('update-alert'), false);
  finish(emptyRankingData(generation));
  await app.State.prefetchInFlight;
  assert.equal(classes.has('update-alert'), false);
  assert.equal(app.State.generatedAt, previousGeneration);
  assert.equal(app.State.matchingList, previousList);
  assert.equal(app.State.latestCandidateEventIdForCopy, previousCopyId);
  assert.equal(status.hidden, false);
  assert.match(status.title, /次の予測に反映/);

  app.showMatchingCandidates({ mode: 'matching', push: false });
  assert.equal(app.State.generatedAt, generation);
  assert.equal(classes.has('update-alert'), false);
});

test('Matching notice only appears for updates fetched while matching results are displayed', async () => {
  const { app, context } = createLoadedDataApp();
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'matchingUpdateStatus' ? status : null;
  app.setAutoUpdateEnabled(false);
  let generation = new Date().toISOString();
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => emptyRankingData(generation);
  app.State.latestUpdateAt = generation;
  await app.prefetchLatestRoundData(generation);
  assert.equal(status.hidden, true);

  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  assert.equal(status.hidden, true);
  const list = app.State.matchingList;
  const copyId = app.State.latestCandidateEventIdForCopy;
  generation = new Date(Date.parse(generation) + 60000).toISOString();
  app.State.latestUpdateAt = generation;
  await app.prefetchLatestRoundData(generation);
  assert.equal(status.hidden, false);
  assert.match(status.title, /RELOADで反映/);
  assert.equal(app.State.matchingList, list);
  assert.equal(app.State.latestCandidateEventIdForCopy, copyId);

  app.showSummaryUI(false);
  assert.equal(status.hidden, true);
  app.showMatchingCandidates({ mode: 'matching', push: false });
  assert.equal(status.hidden, false);
  app.evaluateWaveMatchingCandidates();
  assert.equal(status.hidden, false);
  app.syncMyRankSelection('R8');
  assert.equal(status.hidden, true);
});

test('Failed prefetch alerts until a successful retry, even when AUTO is OFF', async () => {
  const { app, context } = createLoadedDataApp();
  const classes = new Set();
  const button = { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'reloadBtn' ? button : id === 'matchingUpdateStatus' ? status : null;
  app.setAutoUpdateEnabled(false);
  app.State.latestUpdateAt = app.State.generatedAt;
  const generation = new Date().toISOString();
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => { throw new Error('offline'); };

  await app.checkUpdate();
  await app.State.prefetchInFlight;
  assert.equal(classes.has('update-alert'), true);

  context.roundDataRequest = async () => emptyRankingData(generation);
  await app.checkUpdate();
  await app.State.prefetchInFlight;
  assert.equal(classes.has('update-alert'), false);
  assert.equal(status.hidden, true);
  assert.notEqual(app.State.generatedAt, generation);
});

test('Update notification errors alert and a successful current-generation check clears it', async () => {
  const { app, context } = createLoadedDataApp();
  const classes = new Set();
  const button = { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
  context.document.getElementById = id => id === 'reloadBtn' ? button : null;
  app.State.latestUpdateAt = app.State.generatedAt;
  context.latestUpdateRequest = async () => { throw new Error('offline'); };
  await app.checkUpdate();
  assert.equal(classes.has('update-alert'), true);

  context.latestUpdateRequest = async () => ({ lastUpdated: app.State.generatedAt });
  await app.checkUpdate();
  assert.equal(classes.has('update-alert'), false);
});

test('Failed automatic application remains alerted until a successful Reload', async () => {
  const { app, context } = createLoadedDataApp();
  const classes = new Set();
  const button = {
    disabled: false,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) }
  };
  context.document.getElementById = id => id === 'reloadBtn' ? button : null;
  const generation = new Date().toISOString();
  app.State.latestUpdateAt = generation;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => emptyRankingData(generation);
  await app.prefetchLatestRoundData(generation);
  const querySelectorAll = context.document.querySelectorAll;
  context.document.querySelectorAll = () => { throw new Error('filter failed'); };
  assert.throws(() => app.showMatchingCandidates({ mode: 'matching', push: false }), /filter failed/);
  assert.equal(classes.has('update-alert'), true);

  context.document.querySelectorAll = querySelectorAll;
  await app.checkUpdate();
  assert.equal(classes.has('update-alert'), true);
  assert.equal(await app.reloadLatestDataPreferPrefetch(), true);
  assert.equal(classes.has('update-alert'), false);
});

test('Verified prefetch preserves matching and copy until the next matching request', async () => {
  const { app, context, messages, clipboard, records } = createLoadedDataApp();
  const { State } = app;
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'matchingUpdateStatus' ? status : null;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const previous = {
    all: State.all, filtered: State.filtered, generatedAt: State.generatedAt,
    matchingList: State.matchingList, matchingScoredAll: State.matchingScoredAll,
    latestCandidateEventIdForCopy: State.latestCandidateEventIdForCopy,
    activeCandidateEventId: State.activeCandidateEventId
  };
  const generation = new Date().toISOString();
  const next = buildRankingData({
    generatedAt: generation,
    records: Array.from(State.all, p => ({ ...p, area: 1, name: p.name.replace('LOADED', 'NEW') }))
  });
  State.latestUpdateAt = generation;
  State.pendingPrefetchForUpdateAt = generation;
  let afterOptions;
  context.latestUpdateRequest = async options => {
    afterOptions = options;
    return { lastUpdated: generation };
  };
  context.roundDataRequest = async () => next;
  await app.prefetchLatestRoundData(generation);
  for (const [key, value] of Object.entries(previous)) assert.equal(State[key], value, key);
  assert.equal(afterOptions.purpose, 'prefetch-after');
  assert.equal(afterOptions.fresh, true);
  assert.equal(status.hidden, false);
  assert.match(status.title, /新データ取得済み/);
  assert(messages.some(({ message }) => message.includes('先読み成功:15件')));
  const selected = State.matchingList[0];
  app.copyToClipboard(selected.name, selected.name, selected.shopname);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(clipboard, [selected.name]);
  assert.equal(State.latestCandidateEventIdForCopy, previous.latestCandidateEventIdForCopy);

  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  assert.equal(State.generatedAt, generation);
  assert(State.matchingList.length > 0);
  assert(State.matchingList.every(player => player.name.startsWith('NEW_')));
  assert.notEqual(State.latestCandidateEventIdForCopy, previous.latestCandidateEventIdForCopy);
  assert.equal(records.filter(record => record.e === 'candidate').at(-1).integratedDataGeneratedAt, generation);
  assert.equal(status.hidden, true);
  assert.equal(State.prefetchedRoundData, null);
});

test('MW applies verified prefetch without overwriting Viewer candidates or saving', async () => {
  const { app, context, records, clipboard } = createLoadedDataApp();
  app.showMatchingCandidates({ mode: 'matching', push: false });
  const oldList = app.State.matchingList;
  const oldGeneration = app.State.generatedAt;
  const generation = new Date().toISOString();
  const next = buildRankingData({
    generatedAt: generation,
    records: Array.from(app.State.all, p => ({ ...p, area: 1, name: p.name.replace('LOADED', 'NEW') }))
  });
  app.State.latestUpdateAt = generation;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => next;
  await app.prefetchLatestRoundData(generation);
  assert.equal(app.State.generatedAt, oldGeneration);
  assert.equal(app.State.matchingList, oldList);
  const wave = app.evaluateWaveMatchingCandidates();
  assert.equal(app.State.generatedAt, generation);
  assert.equal(app.State.matchingList, oldList);
  assert(wave.matchingList.length > 0);
  assert(wave.matchingList.every(player => player.name.startsWith('NEW_')));
  assert.equal(clipboard.length, 0);
  assert.equal(records.filter(record => record.e === 'candidate').length, 0);
});

test('Auto-update OFF keeps prefetch ready through matching and MW until enabled again', async () => {
  const { app, context } = createLoadedDataApp();
  const { State } = app;
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'matchingUpdateStatus' ? status : null;
  const generation = new Date().toISOString();
  const original = State.all;
  const previousGeneration = State.generatedAt;
  const next = buildRankingData({
    generatedAt: generation,
    records: Array.from(original, p => ({ ...p, area: 1, name: p.name.replace('LOADED', 'NEW') }))
  });
  let bodyCalls = 0;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => { bodyCalls++; return next; };
  app.setAutoUpdateEnabled(false);
  await app.checkUpdate();
  await State.prefetchInFlight;
  assert.equal(bodyCalls, 1);
  assert.equal(State.prefetchedForUpdateAt, generation);
  assert.equal(status.hidden, true);
  app.showMatchingCandidates({ mode: 'matching', push: false });
  assert.equal(status.hidden, true);
  assert.equal(State.all, original);
  assert.equal(State.generatedAt, previousGeneration);
  app.evaluateWaveMatchingCandidates();
  assert.equal(State.all, original);
  assert.equal(State.generatedAt, previousGeneration);
  assert.equal(State.prefetchedRoundData, next);
  app.setAutoUpdateEnabled(true);
  assert.equal(status.hidden, true);
  assert.equal(State.all, original);
  const wave = app.evaluateWaveMatchingCandidates();
  assert.equal(State.generatedAt, generation);
  assert(wave.matchingList.length > 0);
  assert(wave.matchingList.every(player => player.name.startsWith('NEW_')));
  assert.equal(bodyCalls, 1);
  assert.equal(status.hidden, true);
});

test('Manual Reload uses verified prefetch even with auto-update OFF', async () => {
  const { app, context } = createLoadedDataApp();
  const generation = new Date().toISOString();
  let bodyCalls = 0;
  app.setAutoUpdateEnabled(false);
  app.State.latestUpdateAt = generation;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => { bodyCalls++; return emptyRankingData(generation); };
  await app.prefetchLatestRoundData(generation);
  assert.equal(await app.reloadLatestDataPreferPrefetch(), true);
  assert.equal(app.State.generatedAt, generation);
  assert.equal(app.State.prefetchedRoundData, null);
  assert.equal(app.State.autoUpdateEnabled, false);
  assert.equal(bodyCalls, 1);
});

test('Prefetch rejects a generation replaced before the fresh post-fetch notification', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const { State } = app;
  const generation = new Date().toISOString();
  const newer = new Date(Date.parse(generation) + 60000).toISOString();
  State.latestUpdateAt = generation;
  State.pendingPrefetchForUpdateAt = generation;
  const loaded = State.all;
  context.roundDataRequest = async () => emptyRankingData(generation);
  context.latestUpdateRequest = async () => ({ lastUpdated: newer });
  await app.prefetchLatestRoundData(generation);
  assert.equal(State.all, loaded);
  assert.equal(State.prefetchedRoundData, null);
  assert.equal(State.latestUpdateAt, newer);
  assert.equal(State.pendingPrefetchForUpdateAt, newer);
  assert(warnings.some(message => message.includes('先読み中に新世代')));
});

test('Prefetch keeps current data when the fresh post-fetch notification fails', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const { State } = app;
  const generation = new Date().toISOString();
  const loaded = State.all;
  State.latestUpdateAt = generation;
  State.pendingPrefetchForUpdateAt = generation;
  context.roundDataRequest = async () => emptyRankingData(generation);
  context.latestUpdateRequest = async () => { throw new Error('notification offline'); };
  await app.prefetchLatestRoundData(generation);
  assert.equal(State.all, loaded);
  assert.equal(State.prefetchedRoundData, null);
  assert.equal(State.pendingPrefetchForUpdateAt, generation);
  assert(warnings.some(message => message.includes('notification offline')));
});

test('A newer observation during the fresh notification prevents an outdated prefetch', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const generation = new Date().toISOString();
  const newer = new Date(Date.parse(generation) + 60000).toISOString();
  let finish;
  app.State.latestUpdateAt = generation;
  context.roundDataRequest = async () => emptyRankingData(generation);
  context.latestUpdateRequest = () => new Promise(resolve => { finish = resolve; });
  const prefetch = app.prefetchLatestRoundData(generation);
  await new Promise(resolve => setImmediate(resolve));
  app.State.latestUpdateAt = newer;
  app.State.pendingPrefetchForUpdateAt = newer;
  finish({ lastUpdated: generation });
  await prefetch;
  assert.equal(app.State.prefetchedRoundData, null);
  assert.equal(app.State.pendingPrefetchForUpdateAt, newer);
  assert(warnings.some(message => message.includes('先読み世代不一致')));
});

test('Failed Reload discards ready data older than the latest observed notification', async () => {
  const { app, context } = createLoadedDataApp();
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'matchingUpdateStatus' ? status : null;
  app.showMatchingCandidates({ mode: 'matching', push: false });
  const generation = new Date().toISOString();
  const newer = new Date(Date.parse(generation) + 60000).toISOString();
  app.State.latestUpdateAt = generation;
  context.roundDataRequest = async () => emptyRankingData(generation);
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  await app.prefetchLatestRoundData(generation);
  assert.equal(status.hidden, false);
  context.latestUpdateRequest = async () => ({ lastUpdated: newer });
  context.roundDataRequest = async () => { throw new Error('offline'); };
  assert.equal(await app.reloadLatestDataPreferPrefetch(), false);
  assert.equal(app.State.prefetchedRoundData, null);
  assert.equal(app.State.pendingPrefetchForUpdateAt, newer);
  assert.equal(status.hidden, true);
});

test('Newer watcher notification clears the ready status until its own prefetch completes', async () => {
  const { app, context } = createLoadedDataApp();
  const { State } = app;
  const status = { hidden: true, title: '' };
  context.document.getElementById = id => id === 'matchingUpdateStatus' ? status : null;
  app.showMatchingCandidates({ mode: 'matching', push: false });
  const generation = new Date().toISOString();
  const newer = new Date(Date.parse(generation) + 60000).toISOString();
  State.latestUpdateAt = generation;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = async () => emptyRankingData(generation);
  await app.prefetchLatestRoundData(generation);
  assert.equal(status.hidden, false);
  let finish;
  context.latestUpdateRequest = async () => ({ lastUpdated: newer });
  context.roundDataRequest = () => new Promise(resolve => { finish = resolve; });
  await app.checkUpdate();
  assert.equal(State.prefetchedRoundData, null);
  assert.equal(status.hidden, true);
  assert.equal(State.pendingPrefetchForUpdateAt, newer);
  finish(emptyRankingData(newer));
  await State.prefetchInFlight;
  assert.equal(State.prefetchedForUpdateAt, newer);
  assert.equal(status.hidden, false);
});

test('Reload failure preserves loaded data and predictions and reports the fetch error', async () => {
  const { app, context, errors } = createLoadedDataApp();
  const { State } = app;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const data = State.all;
  const filtered = State.filtered;
  const list = State.matchingList;
  const generatedAt = State.generatedAt;
  const predictionId = State.latestCandidateEventIdForCopy;
  const newer = new Date().toISOString();
  context.latestUpdateRequest = async () => ({ lastUpdated: newer });
  context.roundDataRequest = async () => { throw new Error('offline'); };
  assert.equal(await app.reloadLatestDataPreferPrefetch(), false);
  assert.equal(State.all, data);
  assert.equal(State.filtered, filtered);
  assert.equal(State.generatedAt, generatedAt);
  assert.equal(State.matchingList, list);
  assert.equal(State.latestCandidateEventIdForCopy, predictionId);
  assert.equal(State.activeCandidateEventId, predictionId);
  assert.equal(State.latestUpdateAt, newer);
  assert.equal(State.pendingPrefetchForUpdateAt, newer);
  assert.equal(State.currentView, app.STATE.MATCHING);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /offline/);
});

test('Reload rejects malformed ranking data without changing loaded data or prediction links', async () => {
  for (const patch of [
    { areas: undefined }, { areas: {} }, { areas: [null] },
    { areas: [{ area: 0, records: [null] }] },
    { areas: [{ area: 63, records: [] }] },
    { areas: [{ area: 0, records: [] }, { area: 0, records: [] }] },
    { fields: ['shopname'], areas: [{ area: 0, records: [[0]] }] }
  ]) {
    const { app, context, errors } = createLoadedDataApp();
    const { State } = app;
    app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
    const previous = {
      all: State.all, filtered: State.filtered, generatedAt: State.generatedAt,
      matchingList: State.matchingList, latestCandidateEventIdForCopy: State.latestCandidateEventIdForCopy,
      activeCandidateEventId: State.activeCandidateEventId
    };
    const generation = new Date().toISOString();
    context.latestUpdateRequest = async () => ({ lastUpdated: generation });
    context.roundDataRequest = async () => ({ ...emptyRankingData(generation), ...patch });
    assert.equal(await app.reloadLatestDataPreferPrefetch(), false);
    for (const [key, value] of Object.entries(previous)) assert.equal(State[key], value, key);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /ranking_data\.json.*records/);
  }
});

test('Applying ranking data rejects missing or invalid generatedAt before updating state', () => {
  const { app } = createLoadedDataApp();
  const { State } = app;
  const generatedAt = State.generatedAt;
  const data = State.all;
  for (const value of [null, '', 'not-a-date']) {
    assert.throws(() => app.applyRoundDataJson(emptyRankingData(value)), /generatedAt/);
    assert.equal(State.generatedAt, generatedAt);
    assert.equal(State.all, data);
  }
});

test('Prefetch rejects malformed ranking data rather than caching it', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const generation = app.State.latestUpdateAt;
  context.roundDataRequest = async () => ({ ...emptyRankingData(generation), areas: [{ area: 12, records: null }] });
  await app.prefetchLatestRoundData(generation);
  assert.equal(app.State.prefetchedRoundData, null);
  assert(warnings.some(message => /ranking_data\.json.*records/.test(message)));
});

test('Applying grouped ranking data restores area numbers and retains order and player fields', () => {
  const { app } = createLoadedDataApp();
  app.applyAreaListJson({ areas: [{ area: 12, areaName: '東京' }, { area: 2, areaName: '岩手' }] });
  app.applyRoundDataJson(buildRankingData({
    generatedAt: '2026/12/20 19:01:02',
    records: [
      { area: 12, name: 'Ａ', shopname: '店', point: 50 },
      { area: 12, name: 'Ｂ', point: 40 },
      { area: 2, name: 'Ｃ', point: 30 }
    ]
  }));
  assert.deepEqual(Array.from(app.State.all, p => [p.name, p.area, p.areaName, p.point]), [
    ['Ａ', 12, '東京', 50], ['Ｂ', 12, '東京', 40], ['Ｃ', 2, '岩手', 30]
  ]);
});

test('Ranking encoding preserves prediction candidates and scores', () => {
  const { app, context } = createLoadedDataApp();
  const now = Date.now();
  context.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const { State } = app;
  const original = Array.from(State.all, p => ({ ...p, area: 1 }));
  State.all = original.map(p => ({
    ...p, normalizedName: context.ViewerUtils.normalize(p.name), areaName: app.getAreaDisplayName(p.area)
  }));
  app.applyFilters();
  app.showMatchingCandidates({ mode: 'matching', saveEvent: false, push: false });
  const snapshot = () => ({
    ranked: Array.from(State.matchingRankedAll, p => [p.name, p.__score]),
    selected: Array.from(State.matchingList, p => [p.name, p.__score])
  });
  const expected = snapshot();
  assert(expected.selected.length > 0);
  assert(expected.ranked.some(([, score]) => Number.isFinite(score)));

  app.applyRoundDataJson(buildRankingData({ generatedAt: State.generatedAt, records: original }));
  app.applyFilters();
  app.showMatchingCandidates({ mode: 'matching', saveEvent: false, push: false });
  assert.deepEqual(snapshot(), expected);
});

test('disconnected embedded Viewer logs failed sends and allows explicit copying', async () => {
  const { app, context, warnings, clipboard, records } = createLoadedDataApp();
  context.window = { parent: {} };
  const text = '★★★★★★★\tLOADED_0\t東京都\tSHOP_0';
  app.copyToClipboard(text, 'LOADED_0', 'SHOP_0', 'four');
  assert.deepEqual(clipboard, []);
  assert.match(warnings.at(-1), /最新版/);
  assert.match(warnings.at(-1), /右クリック・長押し.*コピー/);
  const sends = records.filter(record => record.e === 'record-send');
  assert.deepEqual(sends.map(record => record.outcome), ['pending', 'disconnected']);
  assert.equal(sends[0].requestId, sends[1].requestId);
  assert.equal(sends[0].name, 'LOADED_0');
  assert.equal(sends[0].shop, 'SHOP_0');
  app.copyToClipboard(text, 'LOADED_0', 'SHOP_0', 'copy');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(clipboard, [text]);
});

test('record send logs one correlated result and ignores untrusted or duplicate replies', () => {
  const { app, context, records } = createLoadedDataApp();
  const listeners = {};
  const sent = [];
  const timers = new Map();
  let nextTimer = 0;
  const parent = { postMessage: (message, origin) => sent.push({ message, origin }) };
  context.window = { parent, addEventListener: (type, callback) => { listeners[type] = callback; } };
  context.setTimeout = callback => { timers.set(++nextTimer, callback); return nextTimer; };
  context.clearTimeout = id => timers.delete(id);
  app.setupRecordBridge();
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  const payload = { day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`,
    myRankKey: 'R6', matches: [] };
  const receive = (data, origin = 'https://pand-gthb.github.io', source = parent) =>
    listeners.message({ origin, source, data: { channel: 'dac-record-viewer-v1', ...data } });
  const themes = [];
  context.window.setMatchingWaveTheme = theme => themes.push(theme);
  receive({ type: 'theme', theme: 'dark' }, 'https://example.invalid');
  receive({ type: 'theme', theme: 'invalid' });
  receive({ type: 'theme', theme: 'dark' });
  receive({ type: 'theme', theme: 'light' });
  assert.deepEqual(themes, ['dark', 'light']);
  receive({ type: 'snapshot', id: 'snapshot', payload });
  app.copyToClipboard('R6\t名前\tエリア\t店', '名前', '店', 'four');
  const request = sent.find(item => item.message.type === 'apply').message;
  receive({ type: 'result', id: request.id, ok: true }, 'https://example.invalid');
  receive({ type: 'result', id: request.id, ok: true }, 'https://pand-gthb.github.io', {});
  assert.equal(records.filter(record => record.e === 'record-send').length, 1);
  receive({ type: 'confirm-wait', id: request.id }, 'https://example.invalid');
  assert.equal(timers.size, 1);
  receive({ type: 'confirm-wait', id: request.id });
  assert.equal(timers.size, 0);
  assert(sent.some(item => item.message.type === 'confirm-ready' && item.message.id === request.id));
  receive({ type: 'confirm-wait', id: request.id });
  assert.equal(sent.filter(item => item.message.type === 'confirm-ready').length, 1);
  receive({ type: 'confirm-done', id: request.id });
  assert.equal(timers.size, 1);
  receive({ type: 'result', id: request.id, ok: true });
  assert.equal(timers.size, 0);
  receive({ type: 'result', id: request.id, ok: false });
  app.copyToClipboard('別名', '別名', '別店', 'name');
  const timeout = [...timers.values()][0];
  timeout();
  const sends = records.filter(record => record.e === 'record-send');
  assert.deepEqual(sends.map(record => record.outcome), ['pending', 'success', 'pending', 'timeout']);
  assert.equal(sends[0].requestId, sends[1].requestId);
  assert.equal(sends[2].requestId, sends[3].requestId);
  assert.notEqual(sends[0].requestId, sends[2].requestId);
  assert.equal(sends[0].name, '名前');
  assert.equal(sends[0].shop, '店');
  assert.equal(sends[0].source, 'viewer');
  assert.equal(sends[1].source, 'viewer');
  assert.equal(sends[0].text, undefined);
  app.State.latestCandidateEventIdForCopy = 'unrelated-viewer-event';
  app.sendWaveCandidate(app.State.all[0]);
  const waveRequest = sent.filter(item => item.message.type === 'apply').at(-1).message;
  receive({ type: 'result', id: waveRequest.id, ok: true });
  app.sendWaveCandidate(app.State.all[1]);
  const failedRequest = sent.filter(item => item.message.type === 'apply').at(-1).message;
  receive({ type: 'result', id: failedRequest.id, ok: false });
  const waveSends = records.filter(record => record.e === 'record-send' && record.source === 'mw');
  assert.deepEqual(waveSends.map(record => record.outcome), ['pending', 'success', 'pending', 'error']);
  assert.equal(waveSends[0].requestId, waveSends[1].requestId);
  assert.equal(waveSends[2].requestId, waveSends[3].requestId);
  assert(waveSends.every(record => record.candidateEventId === null));
});

test('saved Recorder evidence learns both phases once, persists, and reverses on deletion', () => {
  const { app } = createLoadedDataApp();
  const state = app.State;
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
  const now = Date.parse(`${date}T12:00:00+09:00`);
  const phaseLearning = {
    yellow: [{ at: now - 1000, anchor: now - 701000 }],
    pink: [{ at: now - 2000, anchor: now - 702000 }]
  };
  state.phaseAdjust = { yellow: -10, pink: 0 };
  state.manualPhase = { yellow: { committed: 3, pending: 2 }, pink: { committed: -4, pending: 1 } };
  const pinkPlayer = { name: 'Pink', shopname: '所属店' };
  const snapshot = { day: date, myRankKey: null, phaseLearning, matches: [
    { name: pinkPlayer.name, shop: pinkPlayer.shopname, area: '', at: now - 2000, rankKey: null, pridePoint: '' }
  ] };
  app.setRecordIntegration(snapshot, now);
  const learned = { ...state.phaseAdjust };
  assert.notEqual(learned.yellow, -10);
  assert.notEqual(learned.pink, 0);
  assert.ok(Math.abs(learned.yellow + 10) < 2);
  assert.ok(Math.abs(learned.pink) < 2);
  assert.equal(state.phaseDiag.yellow.sampleCount, 1);
  assert.equal(state.phaseDiag.pink.sampleCount, 1);
  assert.equal(app.getManualPhaseInfo().yellow.applied, 345 + learned.yellow + 5);
  assert.equal(app.getManualPhaseInfo().pink.applied, 345 + learned.pink - 3);
  assert.equal(app.getCurrentCycle({ name: 'Yellow', shopname: '所属店' }), 345 + learned.yellow + 5);
  assert.equal(app.getCurrentCycle(pinkPlayer), 345 + learned.pink - 3);
  app.setRecordIntegration(snapshot, now);
  assert.equal(state.phaseAdjust.yellow, learned.yellow);
  assert.equal(state.phaseAdjust.pink, learned.pink);
  state.phaseAdjust = { yellow: 0, pink: 0 };
  state.phaseLearningBase = null;
  assert.equal(app.restorePinkStateFromStorage(), true);
  assert.equal(state.phaseAdjust.yellow, learned.yellow);
  assert.equal(state.phaseAdjust.pink, learned.pink);
  assert.equal(state.phaseLearningBase.yellow, -10);
  app.initializePinkCycleState();
  assert.equal(state.phaseAdjust.pink, learned.pink);
  app.setRecordIntegration(snapshot, now);
  assert.equal(state.phaseAdjust.yellow, learned.yellow);
  assert.equal(state.phaseAdjust.pink, learned.pink);
  assert.throws(() => app.setRecordIntegration({ ...snapshot,
    phaseLearning: { yellow: [{ at: now, anchor: now }], pink: [] } }, now), /不正/);
  assert.equal(state.phaseAdjust.yellow, learned.yellow);
  app.setRecordIntegration({ ...snapshot, phaseLearning: { yellow: [], pink: [] } }, now);
  assert.equal(state.phaseAdjust.yellow, -10);
  assert.equal(state.phaseAdjust.pink, 0);
  assert.equal(state.manualPhase.yellow.pending, 2);
  assert.equal(state.manualPhase.pink.committed, -4);
});

test('MW sends only uniquely evaluated Yellow evidence with the selected player', () => {
  const { app, context } = createLoadedDataApp();
  const listeners = {};
  const sent = [];
  const parent = { postMessage: message => sent.push(message) };
  context.window = { parent, addEventListener: (type, callback) => { listeners[type] = callback; } };
  context.setTimeout = () => 1;
  context.clearTimeout = () => {};
  app.setupRecordBridge();
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
  listeners.message({ origin: 'https://pand-gthb.github.io', source: parent,
    data: { channel: 'dac-record-viewer-v1', type: 'snapshot', id: 'initial',
      payload: { day: date, myRankKey: null, matches: [], phaseLearning: { yellow: [], pink: [] } } } });
  const evaluation = app.evaluateWaveMatchingCandidates(Date.now());
  const player = evaluation.matchingScoredAll.find(p => p.__detail.phaseAnchorType === 'last-update');
  assert.ok(player);
  app.sendWaveCandidate(player, false, { evaluation, displayMode: 'predicted' });
  const message = sent.find(item => item.type === 'apply');
  assert.equal(message.phaseEvidence.requestId, message.id);
  assert.equal(message.phaseEvidence.lastUpdateAt, player.__detail.lastUpdateAtMs);
  assert.equal(message.phaseEvidence.name, player.name);
  assert.equal(message.phaseEvidence.shop, player.shopname);
  assert.equal(message.phaseEvidence.evaluatedAt, evaluation.matchingContext.clickedAtMs);

  const M = require('../record-poc/model.js');
  const draft = M.newDraft();
  const values = M.applyPaste(draft.values, message.text);
  const started = M.startOpponentTime(draft, values, {}, new Date());
  const linked = M.attachPhaseEvidence(started, message.phaseEvidence);
  assert.deepEqual(M.viewerSnapshot([], values, {}, Date.now()).phaseLearning.yellow, []);
  const snapshot = M.viewerSnapshot([linked], values, {}, Date.now());
  app.setRecordIntegration(snapshot, Date.now());
  assert.equal(app.State.phaseDiag.yellow.sampleCount, 1);

  evaluation.matchingScoredAll.push(player);
  app.sendWaveCandidate(player, false, { evaluation, displayMode: 'predicted' });
  assert.equal(sent.filter(item => item.type === 'apply').at(-1).phaseEvidence, undefined);
  evaluation.matchingScoredAll.pop();
  player.__detail.phaseAnchorType = 'pink-last-match';
  app.sendWaveCandidate(player, false, { evaluation, displayMode: 'predicted' });
  assert.equal(sent.filter(item => item.type === 'apply').at(-1).phaseEvidence, undefined);
});

test('MW candidate and memo sends save both lists and the full applied evaluation', () => {
  const { app, context, records } = createLoadedDataApp();
  const evaluatedAt = Date.now();
  app.State.manualPhase.yellow = { committed: 3, pending: 2 };
  app.State.manualPhase.pink = { committed: -4, pending: 1 };
  const expectedPhase = app.getManualPhaseInfo();
  const evaluation = app.evaluateWaveMatchingCandidates(evaluatedAt);
  const generatedAt = app.State.generatedAt;
  let mode = 'predicted';
  context.window = { parent: {}, getMatchingWaveLogContext: () => ({ evaluation, displayMode: mode }) };
  context.document.body = { classList: { contains: () => true } };
  context.document.getElementById = id => id === 'searchInput' ? { value: 'outside' } : null;
  app.State.generatedAt = 'later generation';
  app.State.manualPhase.yellow.pending = 7;
  app.sendWaveCandidate(app.State.all[0], true);
  mode = 'byScore';
  app.recordUnmatchedSearchMemo();
  const sends = records.filter(record => record.e === 'record-send' && record.outcome === 'pending');
  const candidates = records.filter(record => record.e === 'candidate');
  assert.equal(candidates.length, 2);
  assert.notEqual(candidates[0].id, candidates[1].id);
  assert.equal(sends[0].candidateEventId, candidates[0].id);
  assert.equal(sends[1].candidateEventId, candidates[1].id);
  assert.equal(sends[0].selectionOrigin, 'search');
  assert.equal(sends[1].selectionOrigin, 'memo');
  assert.deepEqual(sends.map(send => send.displayMode), ['predicted', 'byScore']);
  for (const candidate of candidates) {
    assert.equal(candidate.evaluationTimeMs, evaluatedAt);
    assert.equal(candidate.predictionLogic.name, 'RAMP');
    assert.equal(candidate.predictionLogic.version, '1.3');
    assert.equal(candidate.cmpComparison.name, 'CMP');
    assert.deepEqual(candidate.cmpComparison, evaluation.matchingCmpComparison);
    assert.deepEqual(candidate.rampComparison, evaluation.matchingRampComparison);
    assert.equal(candidate.rampComparison.version, '1.1');
    assert.deepEqual(candidate.rampPreviousComparison, evaluation.matchingRampPreviousComparison);
    assert.equal(candidate.rampPreviousComparison.version, '1.2');
    assert.ok(candidate.allCandidatesColumns.includes('rampPoint'));
    assert.ok(candidate.allCandidatesColumns.includes('rampPointStatus'));
    assert.equal(candidate.integratedDataGeneratedAt, generatedAt);
    assert.equal(candidate.yellowCycle, expectedPhase.yellow.applied);
    assert.equal(candidate.pinkCycle, expectedPhase.pink.applied);
    assert.equal(candidate.manualPhase.yellow.pending, 2);
    assert.equal(candidate.allCandidates.length, evaluation.matchingScoredAll.length);
    assert.equal(candidate.areaPhaseDiagnostics, 'not-computed');
    const phaseIndex = candidate.allCandidatesColumns.indexOf('phaseError');
    for (const key of ['areaBucketScoredCandidateCount', 'areaBucketPhaseMatchedCount',
      'areaBucketPhaseMatchCount30', 'areaBucketPhaseMatchCount60', 'areaBucketPhaseScoreSum',
      'areaBucketPeerPhaseMatchedCount', 'areaBucketPeerPhaseMatchCount30', 'areaBucketPeerPhaseScoreSum',
      'areaBucketTop3BaseScoreSum', 'areaPhaseDensity30', 'areaPhaseCounterfactualBoost',
      'areaPhaseCounterfactualSlotScore', 'areaPhaseCounterfactualSlotRank']) {
      const index = candidate.allCandidatesColumns.indexOf(key);
      assert.notEqual(index, -1, key);
      assert.equal(candidate.allCandidates[0][index], null, key);
      assert.equal(candidate.candidates[0].scoreBreakdown[key], null, key);
    }
    assert.equal(candidate.allCandidates[0][phaseIndex],
      evaluation.matchingScoredAll.find(p => p.name === candidate.allCandidates[0][1]).__detail.phaseError);
    assert.deepEqual(Array.from(candidate.candidates, p => p.name),
      Array.from(evaluation.matchingList, p => p.name));
    assert.deepEqual(Array.from(candidate.scoreTop10, p => p.name),
      Array.from(evaluation.matchingScoredAll)
        .filter(p => p.__score > 0).sort((a, b) => b.__score - a.__score).slice(0, 10).map(p => p.name));
  }
});

test('RAMP changes live selection while CMP comparison preserves the unboosted result', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const originalQSA = document.querySelectorAll;
  try {
    document.querySelectorAll = selector =>
      selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.pinkTargets = {};
    State.copyAreaHistory = [];
    State.filtered = Array.from({ length: 11 }, (_, i) => ({
      name: `RP_${i}`, shopname: 'S', area: '1', point: i,
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: '2026/10/19 09:50:00'
    }));
    State.all = State.filtered;
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    const result = ViewerApp.buildMatchingCandidates({
      mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now
    });
    const live = result.matchingList.map(p => p.name);
    const cmp = result.matchingCmpComparison.selection.map(p => p.name);
    assert.equal(live.length, 10);
    assert.equal(cmp.length, 10);
    assert.ok(live.includes('RP_10'));
    assert.ok(!cmp.includes('RP_10'));
    assert.ok(cmp.includes('RP_0'));
  } finally {
    Object.assign(State, previous);
    document.querySelectorAll = originalQSA;
  }
});

test('RAMP v1.3 independently logs the exact v1.2 selection and preserves v1.1 comparison', () => {
  const { app, context, records } = createLoadedDataApp();
  const now = Date.parse('2026-12-30T13:06:00+09:00');
  context.document.querySelectorAll = selector =>
    selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
  const players = Array.from({ length: 40 }, (_, i) => ({
    name: `RP_FRESH_${i}`, shopname: 'S', area: '1',
    point: i < 20 ? 100 + i : i,
    onlineBattleRankId: context.ViewerDomain.RUBY_ID, starCnt: 7,
    updateDate: i < 20 ? '2026/12/30 12:43:00' : '2026/12/30 12:48:45'
  }));
  app.State.filtered = players;
  app.State.all = players;
  app.State.myRankKey = 'R7';
  const modern = app.buildMatchingCandidates({ mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now });
  const modernNames = Array.from(modern.matchingList, p => p.name);
  const previous = modern.matchingRampPreviousComparison;
  const modernScores = JSON.stringify(modern.matchingScoredAll);
  assert.equal(modern.matchingContext.predictionLogic.version, '1.3');
  assert.equal(previous.version, '1.2');
  assert.equal(previous.selection.length, 10);
  app.State.scoringConfig.candidateSelection.slotAllocation.rpFreshnessEnabled = false;
  const prior = app.buildMatchingCandidates({ mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now });
  assert.equal(prior.matchingContext.predictionLogic.version, '1.2');
  assert.equal(prior.matchingRampPreviousComparison, null);
  assert.deepEqual(Array.from(previous.selection, p => p.name), Array.from(prior.matchingList, p => p.name));
  assert.notDeepEqual(modernNames, Array.from(prior.matchingList, p => p.name));
  assert.deepEqual(modern.matchingRampComparison, prior.matchingRampComparison);
  for (let i = 0; i < 10; i++) {
    const logged = previous.selection[i];
    const actual = prior.matchingList[i];
    assert.equal(logged.score, context.ViewerMatching.getCandidateSelectionScore(actual));
    assert.equal(logged.slotScore, context.ViewerMatching.getCandidateSlotScore(actual));
    assert.equal(logged.crossBucketScore, context.ViewerMatching.getCandidateCrossBucketScore(actual));
    assert.equal(logged.selectionRoute, actual.__wildcard ? 'wildcard' : actual.__crossBucket ? 'cross' : 'normal');
  }
  assert.equal(JSON.stringify(modern.matchingScoredAll), modernScores);
  context.window = { parent: {}, getMatchingWaveLogContext: () => ({ evaluation: modern, displayMode: 'predicted' }) };
  app.sendWaveCandidate(modern.matchingList[0], false, { evaluation: modern, displayMode: 'predicted' });
  const saved = records.find(record => record.e === 'candidate' && record.trigger === 'record-send');
  assert.deepEqual(saved.rampPreviousComparison, previous);
  assert.equal(saved.predictionLogic.version, '1.3');
  app.State.scoringConfig.candidateSelection.slotAllocation.rpFreshnessEnabled = true;
  app.buildMatchingCandidates({ mode: 'matching', saveEvent: true, evaluationTimeMs: now, clickedAtMs: now });
  const liveEvent = records.find(record => record.e === 'candidate' && record.trigger !== 'record-send');
  app.State.scoringConfig.candidateSelection.slotAllocation.rpFreshnessEnabled = false;
  app.buildMatchingCandidates({ mode: 'matching', evaluationTimeMs: now, clickedAtMs: now });
  assert.deepEqual(Array.from(liveEvent.rampPreviousComparison.selection, p => p.name),
    Array.from(app.State.matchingList, p => p.name));
  assert.deepEqual(liveEvent.rampComparison, app.State.matchingRampComparison);
});

test('PRIDE rescue logs v1.1 and disabling it restores exactly the old ten candidates', () => {
  const { app, context, records } = createLoadedDataApp();
  app.State.scoringConfig.candidateSelection.slotAllocation.rpFreshnessEnabled = false;
  const now = Date.parse('2026-12-30T13:06:00+09:00');
  context.document.querySelectorAll = selector => {
    if (selector.includes('.ruby-filter:checked')) return [6, 7, 8].map(value => ({ value: String(value) }));
    if (selector.includes('.pride-filter:checked')) return [{ value: 'P_A' }];
    return [];
  };
  const make = (name, rank) => ({
    name, shopname: name, area: '1', point: 100,
    ...(rank === 'P_A' ? { pridePoint: 30 } :
      { onlineBattleRankId: context.ViewerDomain.RUBY_ID, starCnt: rank }),
    updateDate: rank === 'P_A' ? '2026/12/30 12:47:45' : '2026/12/30 13:00:15'
  });
  const players = [
    ...Array.from({ length: 25 }, (_, i) => make(`lower${i}`, 6)),
    ...Array.from({ length: 25 }, (_, i) => make(`same${i}`, 7)),
    ...Array.from({ length: 25 }, (_, i) => make(`higher${i}`, 8)),
    ...Array.from({ length: 80 }, (_, i) => make(`pride${i}`, 'P_A'))
  ];
  app.State.generatedAt = '2026/12/30 13:06:00';
  app.State.filtered = players;
  app.State.all = players;
  app.State.myRankKey = 'R7';
  const modern = app.buildMatchingCandidates({ mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now });
  assert.equal(modern.matchingContext.predictionLogic.version, '1.2');
  assert.ok(modern.matchingRampComparison.rescue);
  const oldNames = Array.from(modern.matchingRampComparison.selection, p => p.name);
  const modernNames = Array.from(modern.matchingList, p => p.name);
  assert.equal(oldNames.length, 10);
  assert.equal(modernNames.length, 10);
  assert.equal(oldNames.filter(name => !modernNames.includes(name)).length, 1);
  assert.equal(modernNames.filter(name => !oldNames.includes(name)).length, 1);
  app.State.scoringConfig.candidateSelection.slotAllocation.rpFreshnessEnabled = true;
  const freshness = app.buildMatchingCandidates({ mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now });
  assert.deepEqual(Array.from(freshness.matchingRampPreviousComparison.selection, p => p.name), modernNames);
  assert.deepEqual(freshness.matchingRampPreviousComparison.rescue, modern.matchingRampComparison.rescue);
  assert.deepEqual(freshness.matchingRampComparison, modern.matchingRampComparison);
  app.State.scoringConfig.candidateSelection.slotAllocation.prideBandRescueEnabled = false;
  const legacy = app.buildMatchingCandidates({ mode: 'preview', resultState: {}, evaluationTimeMs: now, clickedAtMs: now });
  assert.equal(legacy.matchingContext.predictionLogic.version, '1.1');
  assert.deepEqual(Array.from(legacy.matchingList, p => p.name), oldNames);
  assert.equal(legacy.matchingRampComparison.rescue, null);
  context.window = { parent: {}, getMatchingWaveLogContext: () => ({ evaluation: modern, displayMode: 'predicted' }) };
  app.sendWaveCandidate(modern.matchingList[0], false, { evaluation: modern, displayMode: 'predicted' });
  const saved = records.find(record => record.e === 'candidate' && record.trigger === 'record-send');
  assert.equal(saved.predictionLogic.version, '1.2');
  assert.deepEqual(Array.from(saved.rampComparison.selection, p => p.name), oldNames);
});

test('MATCHING sends reuse the candidate event and missing MW evaluations remain unlinked', () => {
  const { app, context, records } = createLoadedDataApp();
  app.State.manualPhase.yellow = { committed: 3, pending: 2 };
  const expectedCycle = app.getManualPhaseInfo().yellow.applied;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  context.window = { parent: {}, getMatchingWaveLogContext: () => null };
  app.copyToClipboard('sample', 'LOADED_0', 'SHOP_0', 'four');
  app.sendWaveCandidate(app.State.all[0]);
  const candidate = records.find(record => record.e === 'candidate');
  const sends = records.filter(record => record.e === 'record-send' && record.outcome === 'pending');
  assert.deepEqual(candidate.rampComparison, app.State.matchingRampComparison);
  assert.deepEqual(candidate.rampPreviousComparison, app.State.matchingRampPreviousComparison);
  assert.equal(candidate.yellowCycle, expectedCycle);
  assert.equal(candidate.manualPhase.yellow.pending, 2);
  assert.equal(candidate.areaPhaseDiagnostics, 'computed');
  assert.equal(candidate.scoreTop10.length, 10);
  assert.equal(sends[0].candidateEventId, candidate.id);
  assert.equal(sends[0].displayMode, 'matching');
  assert.equal(sends[0].displayedCandidates.length, app.State.matchingList.length);
  assert.equal(sends[1].candidateEventId, null);
  assert.equal(sends[1].evaluationStatus, 'unavailable');
  assert.equal(records.filter(record => record.e === 'candidate').length, 1);
});

test('MATCHING send logs the filtered visible candidates, not the unfiltered list', () => {
  const { app, context, records } = createLoadedDataApp();
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  assert.ok(app.State.matchingList.length);
  context.window = { parent: {} };
  app.State.searchText = 'no candidate matches';
  app.copyToClipboard('sample', 'LOADED_0', 'SHOP_0', 'four');
  const send = records.find(record => record.e === 'record-send' && record.outcome === 'pending');
  assert.equal(send.displayedCandidates.length, 0);
});

test('a MATCHING evaluation without an existing event is saved with computed diagnostics', () => {
  const { app, context, records } = createLoadedDataApp();
  app.showMatchingCandidates({ mode: 'matching', saveEvent: false, push: false });
  context.window = { parent: {} };
  app.copyToClipboard('sample', 'LOADED_0', 'SHOP_0', 'four');
  const candidate = records.find(record => record.e === 'candidate');
  const send = records.find(record => record.e === 'record-send' && record.outcome === 'pending');
  const index = candidate.allCandidatesColumns.indexOf('areaBucketScoredCandidateCount');
  assert.equal(candidate.areaPhaseDiagnostics, 'computed');
  assert.notEqual(candidate.allCandidates[0][index], null);
  assert.equal(send.candidateEventId, candidate.id);
});

test('a candidate retention failure is reported without blocking Recorder delivery', () => {
  const { app, context, errors } = createLoadedDataApp({
    pruneCandidates() { throw new Error('test retention failure'); }
  });
  const listeners = {}, sent = [];
  const parent = { postMessage: message => sent.push(message) };
  context.window = { parent, addEventListener: (type, fn) => { listeners[type] = fn; } };
  context.setTimeout = () => 1;
  context.clearTimeout = () => {};
  app.setupRecordBridge();
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  listeners.message({ origin: 'https://pand-gthb.github.io', source: parent, data: {
    channel: 'dac-record-viewer-v1', type: 'snapshot', id: 'snapshot',
    payload: { day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`, myRankKey: 'R6', matches: [] }
  } });
  const evaluation = app.evaluateWaveMatchingCandidates(Date.now());
  context.window.getMatchingWaveLogContext = () => ({ evaluation, displayMode: 'predicted' });
  assert.equal(app.sendWaveCandidate(app.State.all[0]), true);
  assert(sent.some(message => message.type === 'apply'));
  assert(errors.some(message => /候補ログの整理失敗.*test retention failure/.test(message)));
});

test('embedded toolbar synchronizes changes and rejects stale or untrusted commands', () => {
  const { app, context } = createLoadedDataApp();
  const listeners = {}, sent = [], events = [];
  const parent = { postMessage: message => sent.push(message) };
  const search = { value: '', dispatchEvent: event => events.push(event.type) };
  const rank = { value: 'R6', options: [{ value: 'R6' }, { value: 'R7' }],
    dispatchEvent: event => events.push(event.type) };
  context.Event = class { constructor(type) { this.type = type; } };
  context.document.getElementById = id => id === 'searchInput' ? search : id === 'myRankSelect' ? rank : null;
  context.document.body = { classList: { add: name => events.push(name) } };
  context.window = { parent, addEventListener: (type, callback) => { listeners[type] = callback; } };
  app.setupRecordBridge();
  const receive = (data, origin = 'https://pand-gthb.github.io') =>
    listeners.message({ origin, source: parent, data: { channel: 'dac-record-viewer-v1', ...data } });
  receive({ type: 'toolbar-init', token: 'current' }, 'https://example.invalid');
  assert.equal(sent.some(message => message.type === 'toolbar-state'), false);
  receive({ type: 'toolbar-init', token: 'current' });
  assert.equal(sent.at(-1).rank, 'R6');
  receive({ type: 'toolbar-set', field: 'search', value: '相手', seq: 1, token: 'current' });
  receive({ type: 'toolbar-set', field: 'rank', value: 'R7', seq: 2, token: 'current' });
  receive({ type: 'toolbar-set', field: 'search', value: '古い', seq: 1, token: 'current' });
  receive({ type: 'toolbar-set', field: 'rank', value: 'R6', seq: 3, token: 'old' });
  receive({ type: 'toolbar-set', field: 'rank', value: 'INVALID', seq: 3, token: 'current' });
  assert.equal(search.value, '相手');
  assert.equal(rank.value, 'R7');
  assert.equal(sent.at(-1).seq, 2);
  assert.deepEqual(events, ['record-toolbar', 'input', 'change']);
});

test('card changes return the embedded Viewer to rank without generating candidates', () => {
  const { app, context, records, errors } = createLoadedDataApp();
  const listeners = {};
  const historyStates = [];
  const parent = { postMessage() {} };
  context.history = { replaceState: state => historyStates.push(state) };
  context.window = { parent, addEventListener: (type, callback) => { listeners[type] = callback; } };
  app.setupRecordBridge();
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  const payload = { day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`,
    myRankKey: 'R6', matches: [] };
  const receive = (data, origin = 'https://pand-gthb.github.io') =>
    listeners.message({ origin, source: parent, data: { channel: 'dac-record-viewer-v1', ...data } });
  receive({ type: 'snapshot', id: '1', payload });
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const candidateCount = records.filter(record => record.e === 'candidate').length;
  receive({ type: 'snapshot', id: '2', payload, cardChanged: true }, 'https://example.invalid');
  assert.equal(app.State.currentView, app.STATE.MATCHING);
  receive({ type: 'snapshot', id: '3', payload, cardChanged: true });
  assert.equal(app.State.currentView, app.STATE.SUMMARY);
  assert.equal(app.State.summaryMode, 'rank');
  assert.equal(records.filter(record => record.e === 'candidate').length, candidateCount);
  assert.equal(historyStates.at(-1).summaryMode, 'rank');
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  receive({ type: 'snapshot', id: 'same-card', payload, cardChanged: false });
  assert.equal(app.State.currentView, app.STATE.MATCHING);
  const changedPayload = { ...payload, myRankKey: 'R7' };
  const before = records.filter(record => record.e === 'candidate').length;
  receive({ type: 'snapshot', id: '4', payload: changedPayload, cardChanged: true });
  assert.equal(app.State.currentView, app.STATE.SUMMARY);
  assert.equal(app.State.myRankKey, 'R7');
  assert.equal(records.filter(record => record.e === 'candidate').length, before);
  assert.deepEqual(errors, []);
});

test('analysis events record actual component versions and preserve unknown legacy versions', () => {
  const { app, context, records } = createLoadedDataApp();
  const listeners = {};
  const parent = { postMessage() {} };
  context.window = { parent, getMatchingWaveVersion: () => 'MW013-e',
    addEventListener: (type, callback) => { listeners[type] = callback; } };
  context.document.getElementById = id => id === 'viewerVersion' ? { textContent: 'VAV-g' } : null;
  app.setupRecordBridge();
  const day = ViewerPersistence.buildDailyKey(new Date(), 540);
  const payload = { day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`,
    myRankKey: 'R6', matches: [] };
  const receive = data => listeners.message({ origin: 'https://pand-gthb.github.io', source: parent,
    data: { channel: 'dac-record-viewer-v1', ...data } });
  receive({ type: 'snapshot', id: '1', payload, recorderVersion: 'V013-b' });
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const first = records.filter(record => record.e === 'candidate').at(-1);
  assert.deepEqual(JSON.parse(JSON.stringify(first.componentVersions)),
    { viewer: 'VAV-g', matchingWave: 'MW013-e', recorder: 'V013-b' });
  assert.deepEqual(JSON.parse(JSON.stringify(first.predictionLogic)), { name: 'RAMP', version: '1.3' });
  receive({ type: 'snapshot', id: '2', payload });
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const legacy = records.filter(record => record.e === 'candidate').at(-1);
  assert.equal(legacy.componentVersions.recorder, null);
  assert.equal(first.componentVersions.recorder, 'V013-b');
  context.window.getMatchingWaveVersion = () => null;
  receive({ type: 'clear' });
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const disconnected = records.filter(record => record.e === 'candidate').at(-1);
  assert.equal(disconnected.componentVersions.recorder, null);
  assert.equal(disconnected.componentVersions.matchingWave, null);
});

test('Copy does not record copy history, a match, or a Pink target', async () => {
  const { app, records, clipboard, errors } = createLoadedDataApp();
  const { State } = app;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const player = State.matchingList[0];
  app.copyToClipboard(player.name, player.name, player.shopname);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(clipboard, [player.name]);
  assert.equal(records.some(r => r.e === 'copy'), false);
  assert.equal(State.recentClicks.length, 0);
  assert.equal(app.getPinkTarget(player), null);
  assert(State.matchingScoredAll.length > 0);
  assert.equal(errors.length, 0);
});

test('Copy preserves the current AREA or rank detail view after success', async () => {
  for (const detailType of ['area', 'rank']) {
    const renders = [];
    const { app, clipboard } = createLoadedDataApp({ renders });
    const player = app.State.all[0];
    app.State.currentView = app.STATE.DETAIL;
    app.State.currentDetailType = detailType;
    app.State.currentDetailKey = detailType === 'area' ? '1' : 'R6';
    app.copyToClipboard(player.name, player.name, player.shopname);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(clipboard, [player.name]);
    assert.deepEqual(renders, []);
    assert.equal(app.State.currentView, app.STATE.DETAIL);
    assert.equal(app.State.currentDetailType, detailType);
  }
});

test('Reload latest-update failure returns false without losing candidates or masking the fetch error', async () => {
  const { app, context, errors } = createLoadedDataApp();
  const { State } = app;
  app.showMatchingCandidates({ mode: 'matching', saveEvent: true, push: false });
  const list = State.matchingList;
  const latest = State.latestUpdateAt;
  const predictionId = State.latestCandidateEventIdForCopy;
  context.latestUpdateRequest = async () => { throw new Error('latest offline'); };
  assert.equal(await app.reloadLatestDataPreferPrefetch(), false);
  assert.equal(State.matchingList, list);
  assert.equal(State.latestUpdateAt, latest);
  assert.equal(State.latestCandidateEventIdForCopy, predictionId);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /latest offline/);
});

test('Concurrent Reload calls share one operation, one render and a disabled button', async () => {
  const { app, context, errors } = createLoadedDataApp();
  const { State } = app;
  const button = { disabled: false, style: {}, classList: { remove() {} } };
  context.document.getElementById = id => id === 'reloadBtn' ? button : null;
  const generation = new Date().toISOString();
  let finish;
  let bodyCalls = 0;
  const manifestOptions = [];
  context.latestUpdateRequest = async options => {
    manifestOptions.push(options);
    return { lastUpdated: generation };
  };
  context.roundDataRequest = () => {
    bodyCalls++;
    return new Promise(resolve => { finish = () => resolve(emptyRankingData(generation)); });
  };
  const first = app.reloadLatestDataPreferPrefetch();
  const second = app.reloadLatestDataPreferPrefetch();
  assert.equal(first, second);
  assert.equal(button.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bodyCalls, 1);
  finish();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(State.generatedAt, generation);
  assert.equal(State.reloadInFlight, null);
  assert.equal(button.disabled, false);
  assert.equal(manifestOptions.length, 2);
  assert.equal(manifestOptions[1].purpose, 'reload-after');
  assert.equal(manifestOptions[1].fresh, true);
  assert.equal(errors.length, 0);
});

test('Reload waits for a pending prefetch and verifies its generation without another body request', async () => {
  const { app, context, errors } = createLoadedDataApp();
  const generation = new Date().toISOString();
  let finish;
  let bodyCalls = 0;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = () => {
    bodyCalls++;
    return new Promise(resolve => { finish = () => resolve(emptyRankingData(generation)); });
  };
  const prefetch = app.prefetchLatestRoundData(generation);
  const reload = app.reloadLatestDataPreferPrefetch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bodyCalls, 1);
  finish();
  await prefetch;
  assert.equal(await reload, true);
  assert.equal(bodyCalls, 1);
  assert.equal(app.State.prefetchInFlight, null);
  assert.equal(app.State.prefetchedRoundData, null);
  assert.equal(errors.length, 0);
});

test('Failed pending prefetch releases Reload for a sequential retry, restoring its button on failure', async () => {
  const { app, context, warnings, errors } = createLoadedDataApp();
  const { State } = app;
  const data = State.all;
  const button = { disabled: false, classList: { add() {}, remove() {} } };
  context.document.getElementById = id => id === 'reloadBtn' ? button : null;
  const generation = new Date().toISOString();
  let fail;
  let calls = 0;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = () => {
    calls++;
    return calls === 1
      ? new Promise((_resolve, reject) => { fail = () => reject(new Error('prefetch failed')); })
      : Promise.reject(new Error('reload failed'));
  };
  const prefetch = app.prefetchLatestRoundData(generation);
  const reload = app.reloadLatestDataPreferPrefetch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  fail();
  await prefetch;
  assert.equal(await reload, false);
  assert.equal(calls, 2);
  assert.equal(State.all, data);
  assert.equal(State.reloadInFlight, null);
  assert.equal(button.disabled, false);
  assert.equal(errors.length, 1);
  assert(warnings.some(message => message.includes('prefetch failed')));
});

test('Watcher does not start a competing prefetch while Reload is waiting for data', async () => {
  const { app, context } = createLoadedDataApp();
  const generation = new Date().toISOString();
  let finish;
  let calls = 0;
  context.latestUpdateRequest = async () => ({ lastUpdated: generation });
  context.roundDataRequest = () => {
    calls++;
    return new Promise(resolve => { finish = () => resolve(emptyRankingData(generation)); });
  };
  const reload = app.reloadLatestDataPreferPrefetch();
  await new Promise(resolve => setImmediate(resolve));
  await app.checkUpdate();
  assert.equal(calls, 1);
  assert.equal(app.State.prefetchInFlight, null);
  finish();
  assert.equal(await reload, true);
});

test('Older watcher notifications cannot move the latest known generation backwards', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const latest = app.State.latestUpdateAt;
  context.latestUpdateRequest = async () => ({ lastUpdated: app.State.generatedAt });
  context.roundDataRequest = () => assert.fail('old notification must not trigger prefetch');
  await app.checkUpdate();
  assert.equal(app.State.latestUpdateAt, latest);
  assert(warnings.some(message => message.includes('旧世代')));
});

test('Watcher ignores malformed generation timestamps without losing the known generation', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const { State } = app;
  const latest = State.latestUpdateAt;
  State.pendingPrefetchForUpdateAt = latest;
  context.latestUpdateRequest = async () => ({ lastUpdated: 'not-a-date' });
  context.roundDataRequest = () => assert.fail('invalid notification must not trigger prefetch');
  await app.checkUpdate();
  assert.equal(State.latestUpdateAt, latest);
  assert.equal(State.pendingPrefetchForUpdateAt, latest);
  assert(warnings.some(message => message.includes('更新時刻') && message.includes('不正')));
});

test('Reload rejects an internally consistent old generation and never downgrades loaded data', async () => {
  const { app, context, errors } = createLoadedDataApp();
  const { State } = app;
  const generatedAt = State.generatedAt;
  const data = State.all;
  const older = new Date(Date.parse(generatedAt) - 60000).toISOString();
  State.latestUpdateAt = older;
  context.setTimeout = callback => { queueMicrotask(callback); return 0; };
  context.latestUpdateRequest = async () => ({ lastUpdated: older });
  context.roundDataRequest = async () => emptyRankingData(older);
  assert.equal(await app.reloadLatestDataPreferPrefetch(), false);
  assert.equal(State.generatedAt, generatedAt);
  assert.equal(State.all, data);
  assert.equal(errors.length, 1);
});

test('A newer observation during prefetch keeps pending generation and discards the old prefetched body', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  const generation = app.State.latestUpdateAt;
  let finish;
  context.roundDataRequest = () => new Promise(resolve => {
    finish = () => resolve(emptyRankingData(generation));
  });
  const prefetch = app.prefetchLatestRoundData(generation);
  const newer = new Date().toISOString();
  app.State.latestUpdateAt = newer;
  app.State.pendingPrefetchForUpdateAt = newer;
  finish();
  await prefetch;
  assert.equal(app.State.prefetchedRoundData, null);
  assert.equal(app.State.pendingPrefetchForUpdateAt, newer);
  assert(warnings.some(message => message.includes('先読み中に新世代')));
});

test('Real data loader records shared request IDs and successful Reload timing in runtime logs', async () => {
  const { app, context, records } = createLoadedDataApp({ realData: true });
  const generation = new Date().toISOString();
  let finish;
  let calls = 0;
  context.fetch = async url => {
    if (url.includes('latest_update.json')) {
      return { ok: true, status: 200, json: async () => ({ lastUpdated: generation }) };
    }
    calls++;
    return new Promise(resolve => {
      finish = () => resolve({ ok: true, status: 200, json: async () => emptyRankingData(generation) });
    });
  };
  const first = app.fetchRoundDataJson({ purpose: 'prefetch', expectedGeneration: generation });
  const second = app.fetchRoundDataJson({ purpose: 'reload', expectedGeneration: generation });
  finish();
  await Promise.all([first, second]);
  const bodyLogs = records.filter(r => r.message === 'data-fetch' && r.path === 'ranking_data.json');
  assert.equal(calls, 1);
  assert.equal(bodyLogs.length, 2);
  assert.equal(bodyLogs[0].result, 'shared');
  assert.equal(bodyLogs[0].requestId, bodyLogs[1].requestId);
  assert.equal(bodyLogs[1].generatedAt, generation);
  assert.equal(bodyLogs[1].logSchemaVersion, 'data_fetch_v1');
  assert.equal(typeof bodyLogs[1].headersMs, 'number');
  assert.equal(typeof bodyLogs[1].bodyMs, 'number');
});

test('Pink cycle learning respects zero shift and zero alpha settings', () => {
  const { State } = ViewerApp;
  const previous = {
    scoringConfig: State.scoringConfig, pinkTargets: State.pinkTargets,
    phaseAdjust: State.phaseAdjust, phaseDiag: State.phaseDiag,
    pinkCycleState: State.pinkCycleState
  };
  try {
    State.scoringConfig = { phase: { pink: { baseCycleSec: 345, maxShiftSec: 0, alpha: 0, minSamples: 8 } } };
    State.phaseAdjust = { yellow: 0, pink: 12 };
    assert.equal(ViewerApp.calcPinkCycle(), 345);
    State.scoringConfig.phase.pink.maxShiftSec = 45;
    State.phaseAdjust.pink = 0;
    State.pinkTargets = { test: { history: [1000, 376000] } };
    assert.equal(ViewerApp.calcPinkCycle({ learn: true }), 345);
    assert.equal(State.phaseAdjust.pink, 0);
  } finally {
    Object.assign(State, previous);
  }
});

test('Pink startup migrates legacy adjustment once and preserves learned cycle across restarts', () => {
  const { State } = ViewerApp;
  const previous = {
    scoringConfig: State.scoringConfig, phaseAdjust: State.phaseAdjust,
    pinkCycleState: State.pinkCycleState, phaseDiag: State.phaseDiag,
    pinkTargets: State.pinkTargets, yellowSamples: State.yellowSamples
  };
  const originalStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.phaseAdjust = { yellow: 4.16, pink: 23.430700054742243 };
    State.pinkCycleState = null;
    State.pinkTargets = {};
    State.yellowSamples = [1, 2, 3];
    ViewerApp.initializePinkCycleState();
    assert.equal(ViewerApp.calcPinkCycle(), 345);
    assert.equal(State.phaseAdjust.yellow, 4.16);
    assert.deepEqual(State.yellowSamples, [1, 2, 3]);
    assert.equal(State.pinkCycleState.source, 'initial');
    const initial = JSON.stringify(State.pinkCycleState);
    ViewerApp.restorePinkStateFromStorage();
    ViewerApp.initializePinkCycleState();
    assert.equal(JSON.stringify(State.pinkCycleState), initial);

    State.pinkTargets = { test: { history: [1000, 376000] } };
    const learnedCycle = ViewerApp.calcPinkCycle({ learn: true });
    assert.notEqual(learnedCycle, 345);
    assert.equal(State.pinkCycleState.sampleCount, 1);
    assert.equal(State.pinkCycleState.trust, Math.sqrt(1 / 8));
    assert.equal(State.pinkCycleState.source, 'encounter-learning');
    ViewerApp.savePinkStateToStorage();
    const metadata = JSON.stringify(State.pinkCycleState);
    State.phaseAdjust.pink = 0;
    State.pinkCycleState = null;
    ViewerApp.restorePinkStateFromStorage();
    ViewerApp.initializePinkCycleState();
    assert.equal(ViewerApp.calcPinkCycle(), learnedCycle);
    assert.equal(JSON.stringify(State.pinkCycleState), metadata);
    ViewerApp.applyScoringConfigJson(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    assert.equal(ViewerApp.calcPinkCycle(), learnedCycle);
    for (const invalid of [
      { ...State.pinkCycleState, baseCycleSec: 350 },
      { ...State.pinkCycleState, adjustSec: NaN },
      { ...State.pinkCycleState, trust: 2 },
      { ...State.pinkCycleState, version: 0 }
    ]) {
      State.pinkCycleState = invalid;
      ViewerApp.initializePinkCycleState();
      assert.equal(ViewerApp.calcPinkCycle(), 345);
      assert.equal(State.phaseAdjust.yellow, 4.16);
    }
  } finally {
    globalThis.localStorage = originalStorage;
    Object.assign(State, previous);
  }
});

test('Pink startup ignores the three historical residuals that previously produced 368.431 seconds', async () => {
  const { State } = ViewerApp;
  const previous = {
    scoringConfig: State.scoringConfig, phaseAdjust: State.phaseAdjust,
    pinkCycleState: State.pinkCycleState, yellowSamples: State.yellowSamples
  };
  const previousDB = ViewerPersistence.getLogDB();
  const records = [
    { isPinkManaged: true, scoreBreakdown: { signedPhaseError: 57.64738731744103 }, cycleCountAtCopy: 2 },
    { isPinkManaged: true, scoreBreakdown: { signedPhaseError: -103.24789493952926 }, cycleCountAtCopy: 9 },
    { isPinkManaged: true, scoreBreakdown: { signedPhaseError: 164.0149003831957 }, cycleCountAtCopy: 7 }
  ];
  const db = {
    transaction: () => ({ objectStore: () => ({
      getAll: () => {
        const request = { result: records };
        queueMicrotask(() => request.onsuccess());
        return request;
      }
    }) })
  };
  try {
    ViewerPersistence.setLogDB(db);
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.phaseAdjust = { yellow: 4, pink: 0 };
    State.pinkCycleState = null;
    State.yellowSamples = Array(50).fill({});
    ViewerApp.initializePinkCycleState();
    await ViewerApp.seedPhaseAdjustFromCopyHistory();
    await ViewerApp.seedPhaseAdjustFromCopyHistory();
    assert.equal(ViewerApp.calcPinkCycle(), 345);
    assert.equal(State.phaseAdjust.yellow, 4);
  } finally {
    ViewerPersistence.setLogDB(previousDB);
    Object.assign(State, previous);
  }
});

test('new copy logs do not seed Yellow learning as confirmed matches', async () => {
  const { State } = ViewerApp;
  const previous = { scoringConfig: State.scoringConfig, phaseAdjust: State.phaseAdjust,
    yellowSamples: State.yellowSamples };
  const previousDB = ViewerPersistence.getLogDB();
  const records = Array.from({ length: 3 }, () => ({
    matchConfirmed: false, scoreBreakdown: { signedPhaseError: 30 }, cycleCountAtCopy: 1
  }));
  const db = { transaction: () => ({ objectStore: () => ({ getAll: () => {
    const request = { result: records };
    queueMicrotask(() => request.onsuccess());
    return request;
  } }) }) };
  try {
    ViewerPersistence.setLogDB(db);
    State.scoringConfig = null;
    State.phaseAdjust = { yellow: 4, pink: 0 };
    State.yellowSamples = [];
    await ViewerApp.seedPhaseAdjustFromCopyHistory();
    assert.equal(State.phaseAdjust.yellow, 4);
  } finally {
    ViewerPersistence.setLogDB(previousDB);
    Object.assign(State, previous);
  }
});

test('analysis diagnostics do not count unavailable Phase as a zero-error match', () => {
  const { State } = ViewerApp;
  const previous = {
    scoringConfig: State.scoringConfig, matchingScoredAll: State.matchingScoredAll,
    matchingRankedAll: State.matchingRankedAll, matchingList: State.matchingList,
    matchingContext: State.matchingContext, generatedAt: State.generatedAt
  };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8'))
    );
    const evaluationTimeMs = Date.parse('2026-01-01T00:01:00+09:00');
    State.generatedAt = '2026/01/01 00:00:00';
    State.matchingContext = { evaluationTimeMs };
    State.matchingRankedAll = [];
    State.matchingList = [];
    State.matchingScoredAll = [
      { __rankKey: 'R7', __detail: { phaseError: 0, phaseScore: 0 } },
      { __rankKey: 'R7', __detail: { phaseError: 0, phaseScore: 1 } }
    ];
    const diagnostics = ViewerApp.buildAnalysisDiagnostics();
    assert.equal(diagnostics.phasePopulation.R7.phaseUnknown, 1);
    assert.equal(diagnostics.phasePopulation.R7.phaseUnder30, 1);
    assert.equal(diagnostics.integratedDataAgeSecAtPrediction, 60);
    assert.equal(diagnostics.provenance.scoringConfigVersion, State.scoringConfig.meta.version);
    assert.equal(Object.hasOwn(diagnostics.provenance, 'scoringConfigSnapshot'), false);
  } finally {
    Object.assign(State, previous);
  }
});

test('candidate timing logs preserve anchor types, missing values and exact cooldown boundary', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.pinkTargets = {};
    const evaluationTimeMs = Date.parse('2026-10-19T10:00:00+09:00');
    const player = { name: 'timing', shopname: 'S', updateDate: '2026/10/19 09:50:00' };
    const yellow = ViewerApp.getCandidateTimingLog(player, evaluationTimeMs);
    assert.equal(yellow.phaseAnchorType, 'last-update');
    assert.equal(yellow.phaseAnchorAtMs, Date.parse('2026-10-19T09:50:00+09:00'));
    assert.equal(yellow.lastUpdateAgeSec, 600);
    assert.equal(yellow.pinkLastEncounterAtMs, null);
    assert.equal(yellow.cooldownCycleSec, null);
    const missing = ViewerApp.getCandidateTimingLog({ name: 'missing', updateDate: 'invalid' }, evaluationTimeMs);
    assert.equal(missing.phaseAnchorAtMs, null);
    assert.equal(missing.phaseAnchorType, 'unavailable');
    assert.equal(missing.lastUpdateAtMs, null);
    assert.equal(missing.lastUpdateAgeSec, null);

    const target = { ...player, lastCopiedAt: evaluationTimeMs - 60000 };
    State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(player)] = target;
    const pink = ViewerApp.getCandidateTimingLog(player, evaluationTimeMs);
    assert.equal(pink.phaseAnchorType, 'pink-last-match');
    assert.equal(pink.phaseAnchorAtMs, target.lastCopiedAt);
    assert.equal(pink.pinkLastEncounterAgeSec, 60);
    assert.equal(pink.lastUpdateAgeSec, 600);
    assert.equal(pink.cooldownCycleSec, 345);
    assert.equal(pink.cooldownDurationSec, 517.5);
    assert.equal(pink.cooldownRemainingSec, 457.5);
    target.lastCopiedAt = evaluationTimeMs - 517500;
    assert.equal(ViewerApp.getCandidateTimingLog(player, evaluationTimeMs).cooldownRemainingSec, 0);
    for (const slim of [true, false]) {
      const breakdown = ViewerApp.buildScoreBreakdownLog(pink, slim);
      for (const key of Object.keys(pink)) assert.equal(breakdown[key], pink[key], key);
    }
    const row = ViewerApp.buildAllCandidateRow({ name: 'timing', __detail: pink });
    assert.equal(row.length, ViewerApp.ALL_CANDIDATES_COLUMNS.length);
    const decoded = Object.fromEntries(ViewerApp.ALL_CANDIDATES_COLUMNS.map((key, i) => [key, row[i]]));
    for (const key of Object.keys(pink)) assert.equal(decoded[key], pink[key], key);
  } finally {
    Object.assign(State, previous);
  }
});

test('Pink scoring uses Phase only even with legacy activity state and a Phase mismatch', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.phaseDiag = { yellow: { sampleCount: 8, trust: 1 }, pink: { sampleCount: 8, trust: 1 } };
    State.pinkTargets = {};
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    const player = {
      name: 'PHASE_ONLY', shopname: 'S', area: '1',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: '2026/10/19 09:45:00'
    };
    const target = { ...player, lastCopiedAt: now - 862500 };
    State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(player)] = target;
    State.playerActivity = { PHASE_ONLY: { count: 100, lastSeen: now } };
    State.rankActivity = { R7: { count: 100, lastSeen: now } };
    const detail = ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now);
    assert.equal(detail.isPinkManaged, true);
    assert.equal(detail.phaseAnchorType, 'pink-last-match');
    assert.equal(detail.phaseAnchorAtMs, target.lastCopiedAt);
    assert.equal(detail.cycleSec, 345);
    assert.equal(detail.phaseWeight, 0.55);
    assert.equal(detail.phaseTrust, 1);
    assert.equal(detail.pinkPhaseMatched, false);
    assert.equal(detail.phaseError, 172.5);
    assert.equal(detail.realtimeBoost, 1);
    assert.equal(detail.playerBoost, 1);
    assert.equal(detail.rankBoost, 1);
    assert.equal(detail.pinkMismatchBoostFactor, 1);
    for (const key of ['playerActivitySignal', 'rankActivitySignal', 'playerRealtimeBonus',
      'rankRealtimeBonus', 'realtimeBonusBeforeCap', 'realtimeBonusCap']) assert.equal(detail[key], 0, key);
    assert.equal(detail.score, detail.historicalScore * detail.effectivePhaseScore);
    assert.ok(Math.abs(detail.effectivePhaseScore - (1 - 0.55 * (1 - detail.finalPhaseScore))) < 1e-12);
    State.playerActivity = {};
    State.rankActivity = {};
    assert.deepEqual(ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now), detail);
    delete State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(player)];
    const yellow = ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now);
    assert.equal(yellow.phaseAnchorType, 'last-update');
    assert.equal(yellow.phaseWeight, 0.55);
    assert.equal(yellow.score, yellow.historicalScore * yellow.effectivePhaseScore);
  } finally {
    delete State.playerActivity;
    delete State.rankActivity;
    Object.assign(State, previous);
  }
});

test('Yellow and Pink share Phase weight but use independent decay, without scoring trust', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.pinkTargets = {};
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    const player = {
      name: 'COMMON_PHASE', shopname: 'S', area: '1',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: '2026/10/19 09:45:00'
    };
    let baseline;
    for (const trust of [0, Math.sqrt(1 / 8), 1]) {
      State.phaseDiag = {
        yellow: { sampleCount: 1, trust },
        pink: { sampleCount: 1, trust: 1 - trust }
      };
      State.pinkTargets = {};
      const yellow = ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now);
      State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(player)] = {
        ...player, lastCopiedAt: now - 900000
      };
      const learningBefore = JSON.stringify({
        diag: State.phaseDiag, adjust: State.phaseAdjust, targets: State.pinkTargets
      });
      const pink = ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now);
      for (const detail of [yellow, pink]) {
        assert.equal(detail.phaseWeight, 0.55);
        assert.ok(Math.abs(detail.effectivePhaseScore - (1 - 0.55 * (1 - detail.finalPhaseScore))) < 1e-12);
        assert.ok(detail.effectivePhaseScore >= 0.45 && detail.effectivePhaseScore <= 1);
      }
      assert.equal(yellow.phaseTrust, trust);
      assert.equal(pink.phaseTrust, 1 - trust);
      assert.equal(pink.phaseError, yellow.phaseError);
      assert.equal(yellow.decay, 1);
      assert.ok(Math.abs(pink.decay - Math.exp(-0.03 * 2)) < 1e-12);
      assert.ok(yellow.finalPhaseScore > pink.finalPhaseScore);
      assert.ok(yellow.effectivePhaseScore > pink.effectivePhaseScore);
      assert.ok(yellow.score > pink.score);
      if (baseline !== undefined) assert.equal(pink.score, baseline);
      baseline = pink.score;
      assert.equal(JSON.stringify({
        diag: State.phaseDiag, adjust: State.phaseAdjust, targets: State.pinkTargets
      }), learningBefore);
    }
  } finally {
    Object.assign(State, previous);
  }
});

test('Yellow no-decay cutoff is shared by scoring, phase judgment and live detail at exact boundaries', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.pinkTargets = {};
    State.yellowSamples = [];
    State.myRankKey = 'R7';
    const anchor = Date.parse('2026-10-29T17:00:00+09:00');
    const player = {
      name: 'CUTOFF', shopname: 'S', area: '1',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: '2026/10/29 17:00:00'
    };
    for (const diffSec of [0, 100, 345, 2 * 345, 3 * 345 - .001, 3 * 345, 3 * 345 + 30, 4 * 345, 5 * 345, 6 * 345]) {
      const now = anchor + diffSec * 1000;
      const cycle = Math.floor(diffSec / 345);
      const lambda = cycle <= 2 ? 0 : .06;
      const expected = ViewerDomain.computePhaseMetrics(diffSec, 345, lambda, 90);
      const detail = ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, now);
      assert.equal(ViewerApp.getPhaseLambda('yellow', diffSec, 345), lambda);
      assert.equal(detail.decay, expected.decay);
      assert.equal(detail.finalPhaseScore, expected.finalPhaseScore);
      assert.equal(ViewerApp.getYellowPhaseScore(player, now), expected.finalPhaseScore);
      assert.equal(ViewerApp.isMatchingCandidateByPhase(player, now), expected.finalPhaseScore > .7);
      const live = ViewerApp.getPlayerPhaseDetail(player, now);
      assert.equal(live.cycleCount, expected.cycleCount);
      assert.equal(live.phaseError, expected.phaseError);
      assert.equal(ViewerApp.getPhaseLambda('pink', diffSec, 345), .03);
    }
    assert.equal(ViewerApp.calcMatchingScoreDetail(player, { R7: 1 }, null, anchor + 3 * 345000).decay,
      Math.exp(-.06 * 3));
    assert.equal(ViewerApp.getYellowPhaseScore(player, anchor - 1), 0);
    assert.equal(ViewerApp.isMatchingCandidateByPhase(player, anchor - 1), false);
    const missing = { ...player, updateDate: null };
    assert.equal(ViewerApp.getYellowPhaseScore(missing, anchor), 0);
    assert(ViewerApp.getPlayerPhaseDetail(missing, anchor).error);
    State.scoringConfig.phaseError.yellowNoDecayThroughCycleCount = 0;
    assert.equal(ViewerApp.getPhaseLambda('yellow', 690, 345), .06);
    assert.equal(ViewerApp.getYellowPhaseScore(player, anchor + 690000), Math.exp(-.06 * 2));
  } finally {
    Object.assign(State, previous);
  }
});

test('AREA history keeps the newest same-player copy within 60 seconds without changing raw records', () => {
  const { State } = ViewerApp;
  const previous = State.copyAreaHistory;
  const at = Date.parse('2026-11-16T03:59:30+09:00');
  const raw = [
    { e: 'copy', t: at, n: 'Alice', shopname: 'S', area: '1' },
    { e: 'copy', t: at + 1000, n: 'Bob', shopname: 'S', area: '2' },
    { e: 'copy', t: at + 2000, n: 'Alice', shopname: 'Other', area: '3' },
    { e: 'copy', t: at + 60000, n: 'Alice', shopname: 'S', area: '4' },
    { e: 'copy', t: at + 120000, n: 'Alice', shopname: 'S', area: '5' },
    { e: 'copy', t: at + 180001, n: 'Alice', shopname: 'S', area: '6' },
    { e: 'copy', t: at + 180002, n: 'Memo', shopname: 'S', area: '7', unmatchedPlayer: true },
    { e: 'candidate', t: at + 180003, n: 'Ignored', shopname: 'S', area: '8' }
  ];
  const before = JSON.stringify(raw);
  try {
    const loaded = ViewerApp.normalizeCopyAreaHistory(raw);
    assert.deepEqual(loaded.map(r => [r.name, r.shopname, r.area, r.t]), [
      ['Bob', 'S', '2', at + 1000],
      ['Alice', 'Other', '3', at + 2000],
      ['Alice', 'S', '5', at + 120000],
      ['Alice', 'S', '6', at + 180001]
    ]);
    State.copyAreaHistory = [];
    for (const record of raw.filter(r => r.e === 'copy')) ViewerApp.appendCopyAreaHistory(record);
    assert.deepEqual(State.copyAreaHistory, loaded);
    assert.equal(JSON.stringify(raw), before);

    const longHistory = Array.from({ length: 201 }, (_, i) =>
      ({ e: 'copy', t: at + i * 1000, n: `P${i}`, shopname: 'S', area: '1' }));
    longHistory.push({ ...longHistory.at(-1), t: longHistory.at(-1).t + 1 });
    State.copyAreaHistory = [];
    for (const record of longHistory) ViewerApp.appendCopyAreaHistory(record);
    assert.deepEqual(State.copyAreaHistory, ViewerApp.normalizeCopyAreaHistory(longHistory));
  } finally {
    State.copyAreaHistory = previous;
  }
});

test('live and shadow selection retain more than two Pink candidates without cap backfill', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const previousDB = ViewerPersistence.getLogDB();
  const origQSA = globalThis.document.querySelectorAll;
  const saved = [];
  try {
    globalThis.document.querySelectorAll = selector =>
      selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    ViewerPersistence.setLogDB({
      transaction: () => ({ objectStore: () => ({
        put: record => saved.push(JSON.parse(JSON.stringify(record))),
        getAllKeys: () => ({})
      }) })
    });
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.phaseDiag = { yellow: { sampleCount: 8, trust: 1 }, pink: { sampleCount: 8, trust: 1 } };
    State.pinkTargets = {};
    State.copyAreaHistory = [];
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    const players = Array.from({ length: 16 }, (_, i) => ({
      name: `UNCAPPED_${i}`, shopname: 'S', area: '1',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: '2026/10/19 09:46:30'
    }));
    for (const player of players.slice(0, 6)) {
      State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(player)] = { ...player, lastCopiedAt: now - 690000 };
    }
    const cooldownPlayer = players.at(-1);
    State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(cooldownPlayer)] = {
      ...cooldownPlayer, lastCopiedAt: now - 60000
    };
    State.all = players;
    State.filtered = players;
    const learnedBefore = JSON.stringify({ adjust: State.phaseAdjust, diag: State.phaseDiag, targets: State.pinkTargets });
    ViewerApp.buildMatchingCandidates({ evaluationTimeMs: now, clickedAtMs: now, saveEvent: false });
    assert.equal(State.matchingList.length, 10);
    assert.equal(new Set(State.matchingList.map(p => p.name)).size, 10);
    assert.equal(State.matchingList.filter(p => p.__detail.isPinkManaged).length, 6);
    assert.equal(State.matchingScoredAll.some(p => p.name === cooldownPlayer.name), false);
    assert.equal(State.matchingCooldownExcludedCandidates[0].name, cooldownPlayer.name);
    assert.equal(State.matchingPinkCapDiagnostics.pinkCapEnabled, false);
    assert.equal(State.matchingPinkCapDiagnostics.maxPinkManagedSlots, null);
    assert.equal(State.matchingPinkCapDiagnostics.pinkCapDroppedCount, 0);
    assert.equal(State.matchingPinkCapDiagnostics.pinkManagedSlotsBeforeCap, 6);
    assert.equal(State.matchingPinkCapDiagnostics.pinkManagedSlotsAfterCap, 6);
    for (const comparison of ViewerApp.buildAnalysisDiagnostics().comparisons) {
      assert.equal(comparison.candidates.length, 10);
      assert.equal(comparison.candidates.filter(p => players.slice(0, 6).some(q => q.name === p.name)).length, 6);
    }
    assert.equal(JSON.stringify({ adjust: State.phaseAdjust, diag: State.phaseDiag, targets: State.pinkTargets }), learnedBefore);
    ViewerApp.saveCandidateEvent({ clickedAtMs: now, evaluationTimeMs: now });
    const record = saved.find(r => r.e === 'candidate');
    assert.ok(record);
    assert.equal(record.pinkCapEnabled, false);
    assert.equal(record.maxPinkManagedSlots, null);
    assert.equal(record.pinkMismatchEnabled, false);
    assert.equal(record.pinkMismatchFloor, null);
    assert.equal(record.pinkMismatchDecaySec, null);
    assert.equal(record.pinkCapDroppedCount, 0);
    assert.equal(record.pinkManagedSlotsAfterCap, 6);
    const decoded = record.allCandidates.map(row =>
      Object.fromEntries(record.allCandidatesColumns.map((key, i) => [key, row[i]])));
    for (const p of decoded) {
      assert.equal(p.realtimeBoost, 1);
      assert.equal(p.pinkMismatchBoostFactor, 1);
      assert.equal(p.playerActivitySignal, 0);
    }
    assert.equal(Object.hasOwn(record.scoringConfigSnapshot.effective, 'realtimeBoost'), false);
  } finally {
    ViewerPersistence.setLogDB(previousDB);
    globalThis.document.querySelectorAll = origQSA;
    Object.assign(State, previous);
  }
});

test('manual phase remains separate from learning, survives reload and commits atomically', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  let saved = null;
  const storage = {
    getItem: () => saved,
    setItem: (key, value) => { saved = value; }
  };
  try {
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.phaseAdjust = { yellow: 4, pink: -3 };
    State.manualPhase = { yellow: { committed: 0, pending: 0 }, pink: { committed: 0, pending: 0 } };
    const yellowBase = ViewerApp.calcYellowCycle();
    const pinkBase = ViewerApp.calcPinkCycle();
    ViewerApp.changeManualPhase('yellow', 8, false, storage);
    ViewerApp.changeManualPhase('pink', -5, false, storage);
    assert.equal(ViewerApp.calcYellowCycle(), yellowBase + 8);
    assert.equal(ViewerApp.calcPinkCycle(), pinkBase - 5);
    assert.deepEqual(State.phaseAdjust, { yellow: 4, pink: -3 });
    ViewerApp.changeManualPhase('pink', null, true, storage);
    assert.equal(ViewerApp.getManualPhaseInfo().pink.learned, pinkBase - 5);
    assert.equal(ViewerApp.getManualPhaseInfo().pink.pending, 0);
    State.manualPhase = { yellow: { committed: 0, pending: 0 }, pink: { committed: 0, pending: 0 } };
    ViewerApp.loadManualPhase(storage);
    assert.equal(ViewerApp.calcYellowCycle(), yellowBase + 8);
    assert.equal(ViewerApp.calcPinkCycle(), pinkBase - 5);
    State.phaseDiag = { ...State.phaseDiag, pink: { ...State.phaseDiag.pink } };
    State.all = [];
    const day = ViewerPersistence.buildDailyKey(new Date(), 540);
    ViewerApp.setRecordIntegration({
      day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`,
      myRankKey: null, matches: []
    });
    assert.equal(ViewerApp.calcPinkCycle(), pinkBase - 2);
    const before = JSON.stringify(State.manualPhase);
    assert.throws(() => ViewerApp.changeManualPhase('yellow', 999, false, storage), /以内/);
    assert.throws(() => ViewerApp.changeManualPhase('yellow', null, true, {
      setItem() { throw new Error('storage failed'); }
    }), /storage failed/);
    assert.equal(JSON.stringify(State.manualPhase), before);
    ViewerApp.changeManualPhase('pink', 2, false, storage);
    const beforeReset = JSON.stringify(State.manualPhase);
    assert.throws(() => ViewerApp.resetManualPhase('pink', {
      setItem() { throw new Error('storage failed'); }
    }), /storage failed/);
    assert.equal(JSON.stringify(State.manualPhase), beforeReset);
    const result = ViewerApp.resetManualPhase('pink', storage);
    assert.equal(result.pink.committed, 0);
    assert.equal(result.pink.pending, 0);
    assert.equal(result.pink.applied, result.pink.automatic);
    assert.equal(result.yellow.pending, 8);
    State.manualPhase.pink = { committed: -1, pending: 1 };
    ViewerApp.loadManualPhase(storage);
    assert.deepEqual(State.manualPhase.pink, { committed: 0, pending: 0 });
    State.manualPhase.yellow = { committed: 0, pending: 0 };
    const maxShift = State.scoringConfig.phase.yellow.maxShiftSec;
    for (let i = 0; i < maxShift * 10; i++) {
      ViewerApp.changeManualPhase('yellow', 0.1, false, storage);
      ViewerApp.changeManualPhase('yellow', null, true, storage);
    }
    assert.equal(State.manualPhase.yellow.committed, maxShift);
    assert.throws(() => ViewerApp.changeManualPhase('yellow', 0.1, false, storage), /以内/);
  } finally {
    Object.assign(State, previous);
  }
});

test('wave candidate evaluation preserves Viewer state and matches preview selection', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const origQSA = globalThis.document.querySelectorAll;
  try {
    globalThis.document.querySelectorAll = selector =>
      selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.yellowSamples = [];
    State.pinkTargets = {};
    State.copyAreaHistory = [];
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    State.filtered = Array.from({ length: 16 }, (_, i) => ({
      name: `WAVE_${i}`, shopname: 'S', area: '1',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7,
      updateDate: `2026/10/19 09:${50 + i % 8}:00`
    }));
    State.all = State.filtered;
    ViewerApp.buildMatchingCandidates({ mode: 'preview', evaluationTimeMs: now, clickedAtMs: now });
    const selected = State.matchingList.map(player => player.name);
    assert.ok(selected.length > 0);
    State.latestCandidateEventIdForCopy = 'existing-copy-event';
    State.activeCandidateEventId = 'existing-active-event';
    const before = Object.fromEntries(Object.entries(State).filter(([key]) =>
      key.startsWith('matching') || key === 'latestCandidateEventIdForCopy' ||
      key === 'activeCandidateEventId' || key === 'phaseAdjust'));
    const beforeValues = JSON.stringify(before);
    const wave = ViewerApp.evaluateWaveMatchingCandidates(now);
    assert.deepEqual(wave.matchingList.map(player => player.name), selected);
    for (const [key, value] of Object.entries(before)) assert.strictEqual(State[key], value, key);
    assert.equal(JSON.stringify(before), beforeValues);
    assert.notStrictEqual(wave.matchingScoredAll, State.matchingScoredAll);
    assert.notStrictEqual(wave.matchingSlotPlan, State.matchingSlotPlan);
  } finally {
    globalThis.document.querySelectorAll = origQSA;
    Object.assign(State, previous);
  }
});

test('saved shadow diagnostics and timing logs do not change production candidates or learning', () => {
  const { State } = ViewerApp;
  const previous = { ...State };
  const previousDB = ViewerPersistence.getLogDB();
  const origQSA = globalThis.document.querySelectorAll;
  const saved = [];
  try {
    globalThis.document.querySelectorAll = selector =>
      selector.includes('.ruby-filter:checked') ? [{ value: '7' }] : [];
    ViewerPersistence.setLogDB({
      transaction: () => ({ objectStore: () => ({
        put: record => saved.push(JSON.parse(JSON.stringify(record))),
        getAllKeys: () => ({})
      }) })
    });
    State.scoringConfig = ViewerMatching.resolveScoringConfig(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8')));
    State.myRankKey = 'R7';
    State.phaseAdjust = { yellow: 0, pink: 0 };
    State.yellowSamples = [];
    State.phaseDiag = { yellow: { sampleCount: 8, trust: 1 }, pink: { sampleCount: 0, trust: 0 } };
    State.pinkTargets = {};
    const now = Date.parse('2026-10-19T10:00:00+09:00');
    const players = Array.from({ length: 16 }, (_, i) => ({
      name: `SHADOW_${i}`, shopname: 'S', area: i < 4 ? '1' : '2',
      onlineBattleRankId: ViewerDomain.RUBY_ID, starCnt: 7, point: i * 100,
      updateDate: `2026/10/19 09:${50 + i % 8}:00`
    }));
    State.filtered = players;
    State.all = players;
    State.pinkTargets[ViewerDomain.buildPlayerIdentityKey(players[0])] = {
      ...players[0], lastCopiedAt: now - 60000
    };
    State.copyAreaHistory = [{ t: now - 20000, area: '1' }];
    const buildOptions = { evaluationTimeMs: now, clickedAtMs: now, saveEvent: false };
    ViewerApp.buildMatchingCandidates(buildOptions);
    const before = JSON.stringify({
      list: State.matchingList, scored: State.matchingScoredAll,
      plan: State.matchingSlotPlan, pink: State.pinkTargets,
      adjust: State.phaseAdjust, pinkCycle: State.pinkCycleState,
      samples: State.yellowSamples
    });
    const diagnostics = ViewerApp.buildAnalysisDiagnostics();
    assert.deepEqual(diagnostics.comparisons.map(c => c.id), [
      'pride-rescue-cross-slot', 'day-relative-area', 'yellow-phase-weight-070',
      'yellow-phase-decay-006', 'yellow-phase-decay-010', 'yellow-phase-decay-003', 'yellow-phase-no-decay-through-4',
      'yellow-phase-error-060', 'yellow-phase-no-decay',
      'area-basic-recent', 'area-recent-only', 'area-none', 'area-day-relative-only', 'area-without-day-relative',
      'previous-phase-area-policy',
      'yellow-timing-anchor-58', 'yellow-timing-cycle-minus-32', 'yellow-timing-anchor-58-cycle-minus-32',
      'battle-area-weight-0.00', 'battle-area-weight-0.05', 'battle-area-weight-0.10', 'battle-area-weight-0.20',
      'resurfacing-rank-score', 'resurfacing-phase'
    ]);
    for (const c of diagnostics.comparisons) {
      assert.equal(c.candidates.length, 10);
      assert.equal(new Set(c.candidates.map(p => p.name)).size, 10);
    }
    assert.equal(JSON.stringify({
      list: State.matchingList, scored: State.matchingScoredAll,
      plan: State.matchingSlotPlan, pink: State.pinkTargets,
      adjust: State.phaseAdjust, pinkCycle: State.pinkCycleState,
      samples: State.yellowSamples
    }), before);
    ViewerApp.saveCandidateEvent({ clickedAtMs: now, evaluationTimeMs: now });
    const record = saved.find(r => r.e === 'candidate');
    assert.ok(record);
    assert.equal(record.scriptVersion, ViewerApp.ANALYSIS_SCRIPT_VERSION);
    assert.equal(record.matchingScriptVersion, ViewerMatching.MATCHING_SCRIPT_VERSION);
    assert.equal(record.scoringConfigSnapshot.effective.phaseError.yellowLambda, 0.06);
    assert.equal(record.scoringConfigSnapshot.effective.phaseError.yellowNoDecayThroughCycleCount, 2);
    const cutoffShadow = record.analysisDiagnostics.comparisons.find(c => c.id === 'yellow-phase-no-decay-through-4');
    assert.equal(cutoffShadow.parameters.noDecayThroughCycleCount, 4);
    for (const id of ['yellow-timing-anchor-58', 'yellow-timing-cycle-minus-32', 'yellow-timing-anchor-58-cycle-minus-32']) {
      const timing = record.analysisDiagnostics.comparisons.find(c => c.id === id);
      assert.equal(timing.timingCandidates.length, record.allCandidates.length);
      assert.ok(timing.timingCandidates.every(p => p.status === 'computed' && Number.isFinite(p.phaseError)));
      assert.equal(timing.timingCandidates.filter(p => p.selectedRank !== null).length, 10);
    }
    assert.equal(record.scoringConfigSnapshot.effective.phaseError.pinkLambda, 0.03);
    assert.equal(record.scoringConfigSnapshot.effective.candidateSelection.areaBoost.recentMatch.weight, 0);
    assert.equal(Object.hasOwn(record, 'softmaxBacktest'), false);
    assert.equal(record.analysisDiagnostics.storageCoverage.complete, true);
    assert.equal(record.logSchemaVersion, 'slot_area_v33_ramp');
    assert.deepEqual(record.predictionLogic, { name: 'RAMP', version: '1.3' });
    const notes = record.scoringConfigSnapshot.effective.meta.parameterNotes;
    assert.ok(notes.predictionLogic.startsWith(`${record.predictionLogic.name} v${record.predictionLogic.version}。`));
    assert.ok(notes.candidateTimingLogs.includes('pink-last-match'));
    assert.ok(!notes.candidateTimingLogs.includes('pink-last-copy'));
    assert.equal(record.cmpComparison.name, 'CMP');
    assert.equal(record.cmpComparison.version, '1.0');
    assert.equal(record.cmpComparison.selection.length, 10);
    assert.equal(record.scoringConfigSnapshot.effective.candidateSelection.areaBoost.dayRelativeEnabled, false);
    assert.equal(record.analysisDiagnostics.resurfacing.diagnosticOnly, true);
    assert.deepEqual(record.analysisDiagnostics.resurfacing, diagnostics.resurfacing);
    assert.deepEqual(record.analysisDiagnostics.comparisons, diagnostics.comparisons);
    const excluded = record.filteredPopulationAfterTimeAndRankFilters.pinkCooldownExcludedCandidates[0];
    assert.equal(excluded.name, 'SHADOW_0');
    assert.equal(excluded.cooldownRemainingSec, 457.5);
    assert.equal(excluded.cooldownCycleSec, 345);
    assert.equal(excluded.phaseAnchorAtMs, now - 60000);
    for (const row of record.allCandidates) {
      assert.equal(row.length, record.allCandidatesColumns.length);
      assert.equal(row[record.allCandidatesColumns.indexOf('phaseAnchorType')], 'last-update');
      assert.equal(typeof row[record.allCandidatesColumns.indexOf('lastUpdateAgeSec')], 'number');
      const decoded = Object.fromEntries(record.allCandidatesColumns.map((key, i) => [key, row[i]]));
      assert.equal(decoded.rampPointPopulation, 15);
      assert.equal(typeof decoded.rampPoint, 'number');
      assert.ok(Math.abs(decoded.slotScore -
        decoded.effectivePhaseScore * decoded.areaBoost * decoded.prideBandPriorWeight *
        decoded.recentAreaCounterfactualBoostWindow * decoded.rampBoost) < 1e-12);
    }
    assert.equal(record.candidates[0].scoreBreakdown.phaseAnchorType, 'last-update');
    const names = State.matchingList.map(p => p.name);
    const baseline = diagnostics.comparisons.find(c => c.id === 'area-without-day-relative');
    State.scoringConfig.candidateSelection.areaBoost.dayRelativeEnabled = false;
    ViewerApp.buildMatchingCandidates(buildOptions);
    assert.deepEqual(State.matchingList.map(p => p.name), baseline.candidates.map(p => p.name));
    State.scoringConfig.candidateSelection.areaBoost.dayRelativeEnabled = true;
    State.scoringConfig.experimental.dayRelativeArea.enabled = false;
    State.scoringConfig.experimental.yellowPhase.enabled = false;
    ViewerApp.buildMatchingCandidates(buildOptions);
    assert.deepEqual(State.matchingList.map(p => p.name), names);
    assert.ok(ViewerApp.buildAnalysisDiagnostics().comparisons.slice(1, 3).every(c =>
      c.status === 'disabled' && c.candidates.length === 0 && c.removed.length === 0));
    const historyBeforePreview = JSON.stringify(State.matchingResurfacingState);
    ViewerApp.buildMatchingCandidates({
      ...buildOptions, mode: 'preview', evaluationTimeMs: now + 300000
    });
    assert.equal(State.matchingResurfacing, null);
    assert.equal(JSON.stringify(State.matchingResurfacingState), historyBeforePreview);
    ViewerApp.buildMatchingCandidates({ ...buildOptions, evaluationTimeMs: now + 60000 });
    assert.equal(State.matchingResurfacing.diagnostics.previousEvaluationTimeMs, now);
    assert.equal(State.matchingResurfacing.diagnostics.comparableSnapshot, true);
  } finally {
    globalThis.document.querySelectorAll = origQSA;
    ViewerPersistence.setLogDB(previousDB);
    Object.assign(State, previous);
  }
});

test('State object initialization and view state helpers', () => {
  assert.ok(Array.isArray(ViewerApp.State.all));
  assert.ok(Array.isArray(ViewerApp.State.filtered));
  assert.ok(Array.isArray(ViewerApp.State.matchingList));
  assert.equal(typeof ViewerApp.State.pinkTargets, 'object');

  ViewerApp.setCurrentView(ViewerApp.STATE.SUMMARY);
  assert.equal(ViewerApp.isCurrentView(ViewerApp.STATE.SUMMARY), true);
  assert.equal(ViewerApp.isCurrentView(ViewerApp.STATE.MATCHING), false);

  ViewerApp.setCurrentView(ViewerApp.STATE.MATCHING);
  assert.equal(ViewerApp.isCurrentView(ViewerApp.STATE.MATCHING), true);

  // Reset to summary
  ViewerApp.setCurrentView(ViewerApp.STATE.SUMMARY);
});

test('syncMyRankSelection updates rank and clears candidate caches on change', () => {
  ViewerApp.State.matchingList = [{ name: 'Dummy' }];
  const updated = ViewerApp.syncMyRankSelection('R5');
  assert.equal(updated, 'R5');
  assert.equal(ViewerApp.State.myRankKey, 'R5');
  assert.equal(ViewerApp.State.matchingList.length, 0);

  // Restore default
  ViewerApp.syncMyRankSelection('R7');
  assert.equal(ViewerApp.State.myRankKey, 'R7');
});

test('analysisChecksum produces consistent 8-character hash', () => {
  const hash1 = ViewerApp.analysisChecksum({ test: 123 });
  const hash2 = ViewerApp.analysisChecksum({ test: 123 });
  const hash3 = ViewerApp.analysisChecksum({ test: 456 });

  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hash3);
  assert.equal(hash1.length, 8);
});

test('buildSummaryPopulationText formats rank counts and percentages', () => {
  const total = 100;
  const rankCounts = {
    R1: 5, R2: 5, R3: 5, R4: 5, R5: 5, R6: 5, // low ruby: 30
    R7: 20, R8: 10,                           // high ruby: 30
    P_A: 10, P_B: 10, P_C: 20                 // pride: 40
  };

  const text = ViewerApp.buildSummaryPopulationText(total, rankCounts);
  assert.ok(text.includes('計100人'));
  assert.ok(text.includes('R1～6＝30人[30%]'));
  assert.ok(text.includes('R7～8＝30人[30%]'));
  assert.ok(text.includes('PRIDE帯＝40人[40%]'));
});

test('getPinkTarget and self-healing lookups', () => {
  assert.equal(ViewerApp.getPinkTarget(null), null);

  const testPlayer = {
    name: 'TEST_DRIVER',
    shopname: 'SEGA_AKIHABARA',
    starCnt: 7
  };

  // Initially null
  const identityKey = ViewerDomain.buildPlayerIdentityKey(testPlayer);
  delete ViewerApp.State.pinkTargets[identityKey];
  assert.equal(ViewerApp.getPinkTarget(testPlayer), null);

  // Register target for today
  ViewerApp.State.pinkTargets[identityKey] = {
    name: 'TEST_DRIVER',
    shopname: 'SEGA_AKIHABARA',
    dateKey: ViewerPersistence.buildDailyKey(),
    copiedAt: Date.now()
  };

  const target = ViewerApp.getPinkTarget(testPlayer);
  assert.ok(target);
  assert.equal(target.name, 'TEST_DRIVER');
});

test('browser entry loads all modules in correct order in index.html', () => {
  const htmlPath = path.join(__dirname, '..', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /id="copyStorageUsage"/);
  assert.doesNotMatch(html, /コピー記録は記録のある営業日|容量上限時は当営業日を保護/);

  const scriptMatches = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);

  const scriptBaseNames = scriptMatches.map(s => s.split('?')[0]);

  const expectedOrder = [
    '0100_utils.js',
    '0200_domain.js',
    '0300_persistence.js',
    '0400_data.js',
    '0500_matching.js',
    '0600_ui.js',
    '0700_app.js',
    '0800_main.js'
  ];

  for (let i = 0; i < expectedOrder.length; i++) {
    const expected = expectedOrder[i];
    const actualIdx = scriptBaseNames.indexOf(expected);
    assert.ok(actualIdx >= 0, `Script ${expected} should be included in index.html`);
    if (i > 0) {
      const prev = expectedOrder[i - 1];
      const prevIdx = scriptBaseNames.indexOf(prev);
      assert.ok(
        actualIdx > prevIdx,
        `${prev} (index ${prevIdx}) must precede ${expected} (index ${actualIdx})`
      );
    }
  }
});

test('ViewerApp delegates matching and candidate calculations correctly', () => {
  assert.equal(typeof ViewerApp.calcMatchingScoreDetail, 'function');
  assert.equal(typeof ViewerApp.buildCandidateScore, 'function');
  assert.equal(typeof ViewerApp.buildMatchingCandidates, 'function');

  // Provide mock player for score calculation
  const mockPlayer = {
    name: 'TEST_DELEGATE_PLAYER',
    shopname: 'TEST_SHOP',
    starCnt: 7,
    areaNo: 1,
    time: Date.now() - 60000
  };

  const scoreDetail = ViewerApp.calcMatchingScoreDetail(mockPlayer, {
    baseNow: Date.now(),
    myRankKey: 'R7'
  });

  assert.ok(scoreDetail);
  assert.equal(typeof scoreDetail.score, 'number');
  assert.ok(Number.isFinite(scoreDetail.score));

  const candidateScore = ViewerApp.buildCandidateScore(mockPlayer);
  assert.equal(typeof candidateScore, 'object');
  assert.equal(typeof candidateScore.__score, 'number');
  assert.ok(Number.isFinite(candidateScore.__score));
});

test('ViewerApp persistence wrappers interact with State and storage correctly', () => {
  assert.equal(typeof ViewerApp.savePinkStateToStorage, 'function');
  assert.equal(typeof ViewerApp.restorePinkStateFromStorage, 'function');
  assert.equal(typeof ViewerApp.checkAndCleanDailyState, 'function');

  // Mock localStorage for test
  let storedData = {};
  globalThis.localStorage = {
    getItem: (k) => storedData[k] ?? null,
    setItem: (k, v) => { storedData[k] = String(v); },
    removeItem: (k) => { delete storedData[k]; },
    clear: () => { storedData = {}; }
  };

  const todayKey = ViewerPersistence.buildDailyKey();
  ViewerApp.State.pinkTargets['test_key'] = {
    name: 'TEST_PERSIST_PLAYER',
    dailyKey: todayKey,
    copiedAt: Date.now()
  };

  ViewerApp.savePinkStateToStorage();
  assert.ok(storedData[ViewerPersistence.PERSIST_STATE_KEY]);

  // Clear in-memory state and restore
  ViewerApp.State.pinkTargets = {};
  ViewerApp.restorePinkStateFromStorage();
  assert.ok(ViewerApp.State.pinkTargets['test_key']);
  assert.equal(ViewerApp.State.pinkTargets['test_key'].name, 'TEST_PERSIST_PLAYER');
});

test('exportTodayViewerLogsAsJSON uses active LogDB and exports candidateEvents', async () => {
  const now = Date.now();
  let downloadedContent = null;
  let downloadedFilename = null;

  // Mock document.createElement and URL for Node test environment
  const origCreateElement = globalThis.document.createElement;
  const origCreateObjectURL = globalThis.URL?.createObjectURL;
  const origRevokeObjectURL = globalThis.URL?.revokeObjectURL;
  if (!globalThis.URL) globalThis.URL = {};
  globalThis.URL.createObjectURL = () => 'blob:mock-url';
  globalThis.URL.revokeObjectURL = () => {};

  globalThis.document.createElement = (tag) => {
    if (tag === 'a') {
      return {
        set href(v) {},
        set download(v) { downloadedFilename = v; },
        click: () => {}
      };
    }
    return null;
  };

  // Intercept Blob constructor or capture before downloadBlob
  // In Node 18+, Blob is globally available. We can intercept downloadBlob via Blob.text or mock Blob
  const origBlob = globalThis.Blob;
  globalThis.Blob = class MockBlob {
    constructor(parts, opts) {
      downloadedContent = parts.join('');
      this.parts = parts;
      this.opts = opts;
    }
  };

  // Mock mockLogDB
  const mockCandidates = [
    { id: 1, t: now, candidates: [{ name: 'TEST_P1' }] },
    { id: 3, t: now - 7 * 86400000, candidates: [] },
    { id: 4, t: now - 7 * 86400000, candidates: [] }
  ];
  const mockEvents = [
    { id: 2, t: now, e: 'runtime', message: 'test' },
    { id: 5, t: now, e: 'record-send', candidateEventId: 3 }
  ];

  const mockDb = {
    transaction: (stores, mode) => {
      const tx = {
        objectStore: (storeName) => {
          return {
            getAll: () => {
              const req = { onsuccess: null, onerror: null };
              setTimeout(() => {
                req.result = storeName === ViewerPersistence.LOG_STORE.candidateEvents
                  ? mockCandidates
                  : storeName === ViewerPersistence.LOG_STORE.copyEvents ? [] : mockEvents;
                if (req.onsuccess) req.onsuccess();
                if (storeName === ViewerPersistence.LOG_STORE.events) tx.oncomplete();
              }, 0);
              return req;
            }
          };
        }
      };
      return tx;
    }
  };

  ViewerPersistence.setLogDB(mockDb);
  const previousConfig = ViewerApp.State.scoringConfig;
  ViewerApp.State.scoringConfig = ViewerMatching.resolveScoringConfig(
    JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8'))
  );

  await ViewerApp.exportTodayViewerLogsAsJSON();

  assert.ok(downloadedContent, 'downloadBlob should be called with blob content');
  assert.ok(downloadedFilename.startsWith('viewer_analysis_'), 'filename should match viewer_analysis pattern');

  const parsed = JSON.parse(downloadedContent);
  assert.equal(parsed.candidateEvents.length, 2);
  assert.equal(parsed.candidateEvents[0].id, 3);
  assert.equal(parsed.candidateEvents[1].candidates[0].name, 'TEST_P1');
  assert.equal(parsed.runtimeEvents.length, 1);
  assert.equal(parsed.scoringConfigSnapshot.version, ViewerApp.State.scoringConfig.meta.version);
  assert.equal(parsed.scoringConfigSnapshot.effective.phase.yellow.weight, 0.55);
  assert.equal(parsed.scoringConfigSnapshot.effective.candidateSelection.slots.normal, 8);
  assert.equal(parsed.scriptVersion, ViewerApp.ANALYSIS_SCRIPT_VERSION);
  assert.equal(parsed.matchingScriptVersion, ViewerMatching.MATCHING_SCRIPT_VERSION);
  assert.deepEqual(parsed.predictionLogic, { name: 'RAMP', version: '1.3' });
  assert.ok('viewer' in parsed.componentVersions);
  assert.ok('matchingWave' in parsed.componentVersions);
  assert.ok('recorder' in parsed.componentVersions);

  // Restore mocks
  globalThis.document.createElement = origCreateElement;
  globalThis.URL.createObjectURL = origCreateObjectURL;
  globalThis.URL.revokeObjectURL = origRevokeObjectURL;
  globalThis.Blob = origBlob;
  ViewerPersistence.setLogDB(null);
  ViewerApp.State.scoringConfig = previousConfig;
});

test('regular export includes record sends, not copy history, and stops on read failure', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '..', '0700_app.js'), 'utf8');
  const start = new Date(2026, 9, 25, 4).getTime();
  const end = new Date(2026, 9, 26, 4).getTime();
  for (const failure of [null, 'uninitialized', 'abort', 'read']) {
    const messages = [];
    const downloads = [];
    const transactions = [];
    const records = [
      { t: start - 1, e: 'record-send' },
      { t: start, e: 'record-send', requestId: '1', name: 'normal', outcome: 'pending' },
      { t: end - 1, e: 'record-send', requestId: '1', name: 'normal', outcome: 'success' },
      { t: end, e: 'record-send' }
    ];
    const local = {
      initialdac_copy_events_20261025: 'old-copy-history',
      matchingRealtimeActivity_v1: '{"legacy":true}',
      unrelated: 'do-not-export-this-value'
    };
    const db = {
      transaction(stores, mode) {
        transactions.push({ stores: [...stores], mode });
        const tx = {
          objectStore(name) {
            return {
              getAll() {
                const req = {};
                setTimeout(() => {
                  if (failure === 'read') {
                    req.error = new Error('read failed');
                    req.onerror();
                  } else if (failure === 'abort') {
                    tx.error = new Error('transaction aborted');
                    tx.onabort();
                  } else {
                    req.result = name === ViewerPersistence.LOG_STORE.events ? records : [];
                    req.onsuccess();
                    if (name === ViewerPersistence.LOG_STORE.events) tx.oncomplete();
                  }
                }, 0);
                return req;
              }
            };
          }
        };
        return tx;
      }
    };
    const context = vm.createContext({
      console: { error() {} }, setTimeout, Date,
      ViewerUtils, ViewerDomain, ViewerMatching, ViewerData,
      ViewerPersistence: {
        ...ViewerPersistence,
        getLogDB: () => failure === 'uninitialized' ? null : db,
        initLogDB: async () => { throw new Error('uninitialized'); }
      },
      ViewerUI: { ...ViewerUI, log: message => messages.push(message), logError: message => messages.push(message) },
      document: {
        getElementById: id => id === 'logExportDate' ? { value: '2026-10-25' } : null,
        createElement: () => ({ click() {} })
      },
      localStorage: {
        get length() { return Object.keys(local).length; },
        key: i => Object.keys(local)[i],
        getItem(key) {
          if (failure === 'storage') throw new Error('storage access denied');
          return local[key] ?? null;
        },
        setItem() { assert.fail('Recovery must not write localStorage'); },
        removeItem() { assert.fail('Recovery must not delete localStorage'); },
        clear() { assert.fail('Recovery must not clear localStorage'); }
      },
      Blob: class {
        constructor(parts) { downloads.push(parts.join('')); }
      },
      URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }
    });
    vm.runInContext(source, context);
    assert.equal(context.ViewerApp.exportCopyRecovery20261025, undefined);
    const success = await context.ViewerApp.exportTodayViewerLogsAsJSON();
    assert(transactions.every(tx => tx.mode === 'readonly'));
    if (failure) {
      assert.equal(success, false);
      assert.equal(downloads.length, 0);
      assert(messages.some(message => /失敗|中止/.test(message)));
    } else {
      assert.equal(success, true);
      const payload = JSON.parse(downloads[0]);
      assert.equal(payload.dateKey, '20261025');
      assert.deepEqual(payload.recordSendEvents, records.slice(1, 3));
      assert.equal(payload.recordSendEvents[0].requestId, '1');
      assert.equal(payload.copyEvents, undefined);
      assert(!downloads[0].includes('old-copy-history'));
      assert(!downloads[0].includes('do-not-export-this-value'));
      assert(messages.some(message => message.includes('出力完了')));
    }
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert(!html.includes('recoverCopyLogBtn'));
  const main = fs.readFileSync(path.join(__dirname, '..', '0800_main.js'), 'utf8');
  assert(!main.includes('exportCopyRecovery20261025'));
});

test('shared unmatched search sends with the active Viewer or MW source', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '0700_app.js'), 'utf8');
  const start = source.indexOf('function recordUnmatchedSearchMemo(');
  const end = source.indexOf('\n}', start) + 2;
  assert.ok(start >= 0 && end > start);
  const calls = [];
  let wave = true;
  const context = require('node:vm').createContext({
    document: { getElementById: () => ({ value: 'sample' }),
      body: { classList: { contains: () => wave } } },
    isRecordFrame: () => true,
    sendToRecord: (...args) => calls.push(args),
    logWarn: () => assert.fail('search should not be empty')
  });
  require('node:vm').runInContext(source.slice(start, end), context);
  context.recordUnmatchedSearchMemo();
  wave = false;
  context.recordUnmatchedSearchMemo();
  assert.deepEqual(calls.map(call => call[4]), ['mw', 'viewer']);
});

test('standalone unmatched text can be copied without creating copy history', () => {
  const vm = require('node:vm');
  const errors = [];
  const info = [];
  const stored = [];
  let writes = 0;
  const context = vm.createContext({
    console: { error() {} }, Date, crypto: require('node:crypto'),
    ViewerUtils, ViewerDomain, ViewerMatching, ViewerData,
    ViewerPersistence: {
      ...ViewerPersistence,
      setLogContextProvider() {},
      saveCopyRecordToStorage() {
        writes++;
      },
      logEvent(type, record, options) {
        stored.push({ type, record, options });
      }
    },
    ViewerUI: {
      ...ViewerUI, log: message => info.push(message),
      logWarn: message => info.push(message), logError: message => errors.push(message)
    },
    localStorage: {},
    document: {
      getElementById: id => id === 'searchInput' ? { value: 'outside memo' } : null,
      createElement: () => ({ style: {}, setAttribute() {}, select() {}, setSelectionRange() {}, remove() {} }),
      body: { appendChild() {} },
      execCommand: () => true
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '0700_app.js'), 'utf8'), context);
  context.ViewerApp.State.latestCandidateEventIdForCopy = 123;
  context.ViewerApp.recordUnmatchedSearchMemo();
  assert.equal(writes, 0);
  assert.deepEqual(stored, []);
  assert.deepEqual(errors, []);
  assert(info.some(message => message.includes('クリップボードにコピー')));
});

test('buildMatchingCandidates correctly integrates normal, crossBucket and wildcard slots', () => {
  // Mock checkbox selection so UI filter passes all stars
  const origQSA = globalThis.document.querySelectorAll;
  globalThis.document.querySelectorAll = (selector) => {
    if (selector.includes('.ruby-filter:checked')) {
      return [{ value: '6' }, { value: '7' }];
    }
    if (selector.includes('.pride-filter:checked')) {
      return [];
    }
    return [];
  };

  // Setup 15 mock players across R6 and R7
  const mockPlayers = [];
  for (let i = 1; i <= 15; i++) {
    mockPlayers.push({
      name: `PLAYER_${i}`,
      shopname: `SHOP_${i}`,
      onlineBattleRankId: ViewerDomain.RUBY_ID,
      starCnt: i <= 10 ? 6 : 7,
      areaNo: 1,
      time: Date.now() - 60000,
      updateDate: '2026/10/13 15:00:00'
    });
  }

  ViewerApp.State.filtered = mockPlayers;
  ViewerApp.State.myRankKey = 'R6';

  ViewerApp.buildMatchingCandidates({ saveEvent: false });
  const candidates = ViewerApp.State.matchingList;
  assert.ok(Array.isArray(candidates));
  assert.ok(candidates.length <= 10);
  assert.ok(candidates.length >= 8);

  // Check if at least one wildcard or crossBucket was selected
  const hasSpecial = candidates.some(p => p.__crossBucket || p.__wildcard);
  assert.ok(hasSpecial, 'Should have selected cross-bucket or wildcard candidate');

  const previousConfig = ViewerApp.State.scoringConfig;
  const previousDistribution = ViewerApp.State.historicalMatchupDistribution;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scoring_config.json'), 'utf8'));
    config.candidateSelection.slots = { normal: 7, crossBucket: 1, wildcard: 2 };
    config.candidateSelection.slotAllocation.threeGroupEnabled = false;
    ViewerApp.applyScoringConfigJson(config);
    ViewerApp.State.historicalMatchupDistribution = {
      historicalSupportSize: 2,
      byViewerTier: { R7: {
        total: 200,
        opponentTierMap: { R6: 0.5, R7: 0.5 },
        probList: [{ opponentTier: "R6", prob: 0.5 }, { opponentTier: "R7", prob: 0.5 }]
      } }
    };
    ViewerApp.buildMatchingCandidates({ saveEvent: false });
    assert.equal(ViewerApp.State.matchingSlotPlan.reduce((sum, p) => sum + p.slots, 0), 7);
    assert.equal(ViewerApp.State.matchingCrossBucketDiagnostics.wildcardSlotCount, 2);
    assert.equal(ViewerApp.State.matchingList.length, 10);
    assert.equal(ViewerApp.State.matchingPinkCapDiagnostics.maxPinkManagedSlots, null);
    assert.equal(ViewerApp.State.matchingPinkCapDiagnostics.pinkCapEnabled, false);
    assert.equal(ViewerApp.State.matchingContext.scoringConfigSnapshot.version, config.meta.version);
    assert.equal(ViewerApp.State.matchingContext.scoringConfigSnapshot.effective.candidateSelection.slots.wildcard, 2);
    const active = ViewerApp.State.scoringConfig;
    assert.throws(() => ViewerApp.applyScoringConfigJson({
      ...config, candidateSelection: { ...config.candidateSelection, maxPinkManagedSlots: -1 }
    }), /scoring_config.json/);
    assert.equal(ViewerApp.State.scoringConfig, active);
  } finally {
    ViewerApp.State.scoringConfig = previousConfig;
    ViewerApp.State.historicalMatchupDistribution = previousDistribution;
  }

  globalThis.document.querySelectorAll = origQSA;
});

test('applyMatchingFilter handles cross-search between MATCHING candidates and RANK summary', () => {
  // Setup mock DOM elements
  const elements = {};
  const createMockEl = (id) => ({
    id,
    style: {},
    textContent: '',
    innerHTML: '',
    querySelectorAll: () => []
  });

  const ids = [
    'matchingRankCounts',
    'matchingSearchResultsHeader',
    'matchingSearchResultsTitle',
    'matchingCandidateEmptyMessage',
    'matchingTableWrapper',
    'matchingCrossRankSection',
    'matchingCrossRankTitle',
    'matchingCrossRankEmptyMessage',
    'matchingCrossRankTableWrapper',
    'matchingTableBody',
    'matchingCrossRankTableBody'
  ];
  ids.forEach(id => { elements[id] = createMockEl(id); });

  const origGetElementById = globalThis.document.getElementById;
  globalThis.document.getElementById = (id) => elements[id] || null;

  // Setup mock State data
  const pMatching = {
    name: 'MATCH_TARGET',
    normalizedName: ViewerUtils.normalize('MATCH_TARGET'),
    shopname: 'SHOP1',
    area: 'AREA1',
    onlineBattleRankId: ViewerDomain.RUBY_ID,
    starCnt: 6,
    updateDate: '2026/10/14 08:00:00'
  };
  const pRankOnly = {
    name: 'RANK_ONLY_TARGET',
    normalizedName: ViewerUtils.normalize('RANK_ONLY_TARGET'),
    shopname: 'SHOP2',
    area: 'AREA2',
    onlineBattleRankId: ViewerDomain.RUBY_ID,
    starCnt: 7,
    updateDate: '2026/10/14 08:00:00'
  };

  ViewerApp.State.matchingList = [pMatching];
  ViewerApp.State.summary = [
    { key: 'R6', label: '★6', list: [pMatching] },
    { key: 'R7', label: '★7', list: [pRankOnly] }
  ];

  // Case 1: Empty search keyword -> returns to normal view
  ViewerApp.applyMatchingFilter('');
  assert.equal(elements.matchingRankCounts.style.display, 'flex');
  assert.equal(elements.matchingSearchResultsHeader.style.display, 'none');
  assert.equal(elements.matchingTableWrapper.style.display, 'block');
  assert.equal(elements.matchingCrossRankSection.style.display, 'none');

  // Case 2: Search matching candidate
  ViewerApp.State.searchText = 'MATCH';
  ViewerApp.applyMatchingFilter('MATCH');
  assert.equal(elements.matchingRankCounts.style.display, 'none');
  assert.equal(elements.matchingSearchResultsHeader.style.display, 'block');
  assert.ok(elements.matchingSearchResultsTitle.textContent.includes('1名'));
  assert.equal(elements.matchingTableWrapper.style.display, 'block');
  assert.equal(elements.matchingCandidateEmptyMessage.style.display, 'none');
  assert.equal(elements.matchingCrossRankSection.style.display, 'block');

  // Case 3: Search rank-only player (not in MATCHING candidates, but in RANK)
  ViewerApp.State.searchText = 'RANK_ONLY';
  ViewerApp.applyMatchingFilter('RANK_ONLY');
  // Matching candidate should show only the zero-count header.
  assert.ok(elements.matchingSearchResultsTitle.textContent.includes('0名'));
  assert.equal(elements.matchingTableWrapper.style.display, 'none');
  assert.equal(elements.matchingCandidateEmptyMessage.style.display, 'none');
  assert.equal(elements.matchingCandidateEmptyMessage.textContent, '');
  // Cross rank section should show 1 player
  assert.equal(elements.matchingCrossRankSection.style.display, 'block');
  assert.ok(elements.matchingCrossRankTitle.textContent.includes('1名'));
  assert.equal(elements.matchingCrossRankTableWrapper.style.display, 'block');
  assert.equal(elements.matchingCrossRankEmptyMessage.style.display, 'none');

  // Case 4: Search non-existent player
  ViewerApp.State.searchText = 'UNKNOWN_PLAYER';
  ViewerApp.applyMatchingFilter('UNKNOWN_PLAYER');
  assert.ok(elements.matchingSearchResultsTitle.textContent.includes('0名'));
  assert.equal(elements.matchingTableWrapper.style.display, 'none');
  assert.equal(elements.matchingCandidateEmptyMessage.style.display, 'none');
  assert.equal(elements.matchingCandidateEmptyMessage.textContent, '');
  assert.ok(elements.matchingCrossRankTitle.textContent.includes('0名'));
  assert.equal(elements.matchingCrossRankTableWrapper.style.display, 'none');
  assert.equal(elements.matchingCrossRankEmptyMessage.style.display, 'none');
  assert.equal(elements.matchingCrossRankEmptyMessage.textContent, '');

  // Restore mocks
  globalThis.document.getElementById = origGetElementById;
  ViewerApp.State.searchText = '';
});

test('Cooldown-held copied players are displayed at their pre-copy position without altering the scored list', () => {
  const { State, getMatchingDisplayList } = ViewerApp;
  const previous = State.matchingCooldownHeld;
  try {
    const list = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
    State.matchingCooldownHeld = [];
    assert.equal(getMatchingDisplayList(list), list);

    State.matchingCooldownHeld = [
      { player: { name: 'held1' }, index: 1 },
      { player: { name: 'held2' }, index: 9 }
    ];
    assert.deepEqual(
      getMatchingDisplayList(list).map(p => p.name),
      ['a', 'held1', 'b', 'c', 'held2']
    );
    assert.deepEqual(list.map(p => p.name), ['a', 'b', 'c']);
  } finally {
    State.matchingCooldownHeld = previous;
  }
});
test('strength and feature-label display helpers are removed', () => {
  assert.equal(ViewerApp.buildPlayerStrengthLines, undefined);
  assert.equal(ViewerApp.getStrengthTierLabels, undefined);
});
test('Phase detail rank summary shows global and slot ranks without strength labels', () => {
  const previous = State.matchingRankedAll;
  try {
    State.matchingRankedAll = [{
      name: 'ranked-player', shopname: 'S',
      __scoreRank: 1, __slotRank: 1, __detail: { slotRank: 1 }
    }];
    assert.equal(
      ViewerApp.buildPlayerRankSummaryText({ name: 'ranked-player', shopname: 'S' }),
      '順位：全体 1位／枠内 1位'
    );
    assert.equal(
      ViewerApp.buildPlayerRankSummaryText({ name: 'unranked-player', shopname: 'S' }),
      ''
    );
  } finally {
    State.matchingRankedAll = previous;
  }
});
test('Phase popup renders Phase and rank as separate rows and omits the strength row', () => {
  const previous = {
    matchingRankedAll: State.matchingRankedAll,
    document: globalThis.document,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval
  };
  const elements = [];
  const makeElement = () => {
    const element = {
      style: {},
      children: [],
      addEventListener() {},
      append(...children) { this.children.push(...children); },
      remove() {}
    };
    elements.push(element);
    return element;
  };
  try {
    State.matchingRankedAll = [{
      name: 'popup-player', shopname: 'S',
      __scoreRank: 1, __slotRank: 1
    }];
    globalThis.document = {
      createElement: makeElement,
      body: { append() {} }
    };
    globalThis.setInterval = () => 1;
    globalThis.clearInterval = () => {};

    ViewerApp.showPlayerPhaseDetailDialog({ name: 'popup-player', shopname: 'S' });

    const phaseLine = elements[3];
    const rankLine = elements[4];
    assert.ok(phaseLine.textContent.length > 0);
    assert.equal(rankLine.textContent, '順位：全体 1位／枠内 1位');
    assert.equal(rankLine.hidden, false);
    assert.doesNotMatch(`${phaseLine.textContent}${rankLine.textContent}`, /強み/);
  } finally {
    State.matchingRankedAll = previous.matchingRankedAll;
    globalThis.document = previous.document;
    globalThis.setInterval = previous.setInterval;
    globalThis.clearInterval = previous.clearInterval;
  }
});
test('candidate logs preserve numeric Phase, AREA, matchup and selection features', () => {
  const columns = ViewerApp.ALL_CANDIDATES_COLUMNS;
  for (const key of [
    'historicalScore', 'historicalMatched', 'historicalBackoff',
    'tierProbability', 'pooledTierProbability', 'tierCandidateCount',
    'candidateCountAlpha', 'ownSampleCount', 'adjacentSampleCount',
    'phaseCycleCount', 'phaseError', 'phaseScore', 'effectivePhaseScore',
    'areaBucketCount', 'areaTotalCount', 'areaBucketTotal', 'areaBucketTrust',
    'areaDensity', 'areaBoost', 'globalScoreRank', 'slotRank',
    'crossBucketSelectionReason'
  ]) assert.ok(columns.includes(key), key);
  assert.equal(columns.includes('strengthTier'), false);

  const source = {
    name: 'feature-test', __scoreRank: 1,
    __detail: {
      historicalScore: 0.12, historicalMatched: true, historicalBackoff: false,
      tierProbability: 0.4, pooledTierProbability: 0.4, tierCandidateCount: 8,
      candidateCountAlpha: 0.35, ownSampleCount: 120, adjacentSampleCount: 0,
      cycleCount: 4, phaseError: 22, phaseScore: 0.97, effectivePhaseScore: 0.96,
      areaBucketCount: 5, areaTotalCount: 9, areaBucketTotal: 40,
      areaBucketTrust: 0.8, areaDensity: 0.7, areaBoost: 1.035,
      slotRank: 1
    }
  };
  const row = ViewerApp.buildAllCandidateRow(source);
  const decoded = Object.fromEntries(columns.map((key, index) => [key, row[index]]));
  assert.equal(decoded.historicalScore, source.__detail.historicalScore);
  assert.equal(decoded.candidateCountAlpha, source.__detail.candidateCountAlpha);
  assert.equal(decoded.phaseCycleCount, source.__detail.cycleCount);
  assert.equal(decoded.areaBucketTrust, source.__detail.areaBucketTrust);
});
test('Startup record carries versions and checksums', async () => {
  const record = await ViewerApp.buildStartupRecord();
  assert.equal(record.logSchemaVersion, 'slot_area_v33_ramp');
  assert.ok(record.scriptVersion);
  assert.ok(record.matchingScriptVersion);
  assert.ok('configChecksum' in record);
  assert.deepEqual(record.assetCacheKeys, {});
});

test('Startup reads the resolved config version and reports checksum retrieval failures', async () => {
  const { app, context, warnings } = createLoadedDataApp();
  warnings.length = 0;
  const sources = ['0500_matching.js?cb=36', '0600_ui.js?cb=40', '0700_app.js?cb=46'];
  context.document.querySelectorAll = () => sources.map(src => ({ getAttribute: () => src }));
  const requested = [];
  context.fetch = async (src, options) => {
    requested.push(src);
    assert.equal(options.cache, 'force-cache');
    if (src.startsWith('0500')) return { ok: false, status: 503, text: () => assert.fail('must not checksum an HTTP error page') };
    if (src.startsWith('0600')) throw new Error('offline');
    return { ok: true, text: async () => 'script\r\ntext' };
  };
  const record = await app.buildStartupRecord();
  assert.equal(record.configVersion, app.State.scoringConfig.meta.version);
  assert.equal(record.configChecksum, app.analysisChecksum(app.State.scoringConfig));
  assert.equal(record.scriptChecksum['0500_matching.js'], null);
  assert.equal(record.scriptChecksum['0600_ui.js'], null);
  assert.equal(record.scriptChecksum['0700_app.js'], app.analysisChecksum('script\ntext'));
  assert.deepEqual(requested, sources);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /0500_matching.*HTTP 503/);
  assert.match(warnings[1], /0600_ui.*offline/);
});

test('Rank filters accept a shared snapshot without additional DOM queries', () => {
  const { app, context } = createLoadedDataApp();
  const filters = { selectedStars: [7], selectedPrides: ['P_B'] };
  const ruby = starCnt => ({ onlineBattleRankId: context.ViewerDomain.RUBY_ID, starCnt });
  let reads = 0;
  context.document.querySelectorAll = selector => {
    reads++;
    return selector.includes('.ruby') ? [{ value: '7' }] : [{ value: 'P_B' }];
  };
  for (const [player, included] of [
    [ruby(7), true], [ruby(6), false],
    [{ pridePoint: 100 }, true], [{ pridePoint: 99 }, false], [{}, false]
  ]) {
    assert.equal(app.isPlayerIncludedInRankFilters(player, filters), included);
  }
  assert.equal(reads, 0);
  assert.equal(app.isPlayerIncludedInRankFilters(ruby(7)), true);
  assert.equal(app.isPlayerIncludedInRankFilters({ pridePoint: 100 }), true);
  assert.equal(reads, 2);
});
test('Undo clears held cooldown rows and restores Pink state', () => {
  const prev = { clicks: State.recentClicks, held: State.matchingCooldownHeld, pink: State.pinkTargets, enc: State.encounterHistory };
  try {
    const key = 'undo-test-key';
    State.pinkTargets = {};
    State.encounterHistory = {};
    State.matchingCooldownHeld = [{ player: { name: 'A', shopname: 'S' }, index: 0 }];
    State.recentClicks = [{ name: 'A', shopname: 'S', __undoApplied: true, __undoIdentityKey: key, __undoSnapshot: { pinkEntry: null, encounterEntry: null, yellowSamples: [], phaseAdjust: State.phaseAdjust, pinkCycleState: State.pinkCycleState } }];
    State.pinkTargets[key] = { lastCopiedAt: Date.now() };
    assert.equal(ViewerApp.undoLastCopiedInfo(), true);
    assert.equal(State.pinkTargets[key], undefined);
    assert.deepEqual(State.matchingCooldownHeld, []);
  } finally {
    State.recentClicks = prev.clicks;
    State.matchingCooldownHeld = prev.held;
    State.pinkTargets = prev.pink;
    State.encounterHistory = prev.enc;
  }
});