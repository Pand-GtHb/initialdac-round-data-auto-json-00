const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const utilsSource = fs.readFileSync(path.join(__dirname, "..", "0100_utils.js"), "utf8");
const domainSource = fs.readFileSync(path.join(__dirname, "..", "0200_domain.js"), "utf8");
const persistenceSource = fs.readFileSync(path.join(__dirname, "..", "0300_persistence.js"), "utf8");
const dataSource = fs.readFileSync(path.join(__dirname, "..", "0400_data.js"), "utf8");
const matchingSource = fs.readFileSync(path.join(__dirname, "..", "0500_matching.js"), "utf8");
const uiSource = fs.readFileSync(path.join(__dirname, "..", "0600_ui.js"), "utf8");
const appSource = fs.readFileSync(path.join(__dirname, "..", "0700_app.js"), "utf8");
const indexSource = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function createUIContext(customState = {}) {
  const context = vm.createContext({
    console,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    JSON,
    State: customState,
    document: {
      createElement: (tag) => {
        if (tag === "canvas") {
          return {
            getContext: () => ({
              measureText: (text) => ({ width: text.length * 10 }),
              font: ""
            })
          };
        }
        return {};
      },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    }
  });
  vm.runInContext(utilsSource, context);
  vm.runInContext(domainSource, context);
  vm.runInContext(persistenceSource, context);
  vm.runInContext(dataSource, context);
  vm.runInContext(matchingSource, context);
  vm.runInContext(uiSource, context);
  return context;
}

test("MONITOR info updates one row without moving warnings or changing runtime records", () => {
  const context = createUIContext();
  const box = {
    children: [],
    prepend(line) { this.children.unshift(line); },
    removeChild(line) { this.children.splice(this.children.indexOf(line), 1); },
    get lastChild() { return this.children.at(-1); }
  };
  context.document.getElementById = id => id === "logBox" ? box : null;
  context.document.createElement = () => ({ dataset: {}, style: {} });
  let time = "00:00:00";
  context.getNowLabelJa = () => time;
  const records = [];
  context.logEvent = (type, payload) => records.push({ type, payload });
  const { log, logWarn, logError, appendLog, MAX_LOG_LINES } = context.ViewerUI;
  const options = { replaceKey: "monitor-candidates" };
  log("候補生成: first", options);
  const monitorLine = box.children[0];
  logError("connection failed");
  time = "00:00:10";
  log("候補生成: second", options);
  assert.equal(box.children.length, 2);
  assert.equal(box.children[1], monitorLine);
  assert.equal(monitorLine.textContent, "[00:00:10] 候補生成: second");
  assert.equal(records.length, 1);
  assert.equal(records[0].payload.severity, "error");
  logWarn("先読み失敗");
  appendLog("another failure", "error", options);
  assert.equal(box.children.length, 4);
  assert.equal(records.length, 3);
  assert.equal(monitorLine.dataset.type, "info");
  log("候補生成: MATCHING");
  assert.equal(box.children.length, 5);
  for (let i = 0; i < MAX_LOG_LINES; i++) log(`コピー: ${i}`);
  assert.equal(box.children.length, MAX_LOG_LINES);
  assert(!box.children.includes(monitorLine));
  log("候補生成: recreated", options);
  const replacement = box.children[0];
  log("候補生成: updated", options);
  assert.equal(box.children.length, MAX_LOG_LINES);
  assert.equal(box.children[0], replacement);
  assert.equal(box.children.filter(line => line.dataset.logKey === options.replaceKey).length, 1);
  log("候補生成: MATCHING");
  const matchingLine = box.children[0];
  const nextSession = { replaceKey: "monitor-candidates-next" };
  log("MONITOR候補生成: new MONITOR", nextSession);
  const nextLine = box.children[0];
  log("MONITOR候補生成: refreshed MONITOR", nextSession);
  assert.equal(box.children[0], nextLine);
  assert.equal(box.children[1], matchingLine);
  assert.equal(box.children[2], replacement);
  assert(nextLine.textContent.includes("refreshed MONITOR"));
  assert.equal(nextLine.style.color, "#7dd3fc");
  assert.equal(matchingLine.style.color, "#00ff00");
  appendLog("MONITOR候補生成: failure", "error");
  assert.equal(box.children[0].style.color, "#ff5555");
  appendLog("MONITOR候補生成: warning", "warn");
  assert.equal(box.children[0].style.color, "#ffeb3b");
});

test("renderStars outputs correct stars and line breaks", () => {
  const context = createUIContext();
  const { renderStars } = context.ViewerUI;

  assert.equal(renderStars(0), "");
  assert.equal(renderStars(null), "");
  assert.equal(renderStars(1), "★");
  assert.equal(renderStars(3), "★★★");
  assert.equal(renderStars(4), "★★★★");
  assert.equal(renderStars(5), "★★★★<br>★");
  assert.equal(renderStars(7), "★★★★<br>★★★");
  assert.equal(renderStars(8), "★★★★<br>★★★★");
});

test("player rows display and copy names and shops containing HTML and quotes literally", () => {
  const context = createUIContext();
  context.getAreaDisplayName = () => 'Area & <North>';
  context.isCopiedPlayer = () => false;
  context.isMatchingCandidateByCopyPhase = () => false;
  const player = {
    name: `A "double" 'single' \\ <name>`,
    shopname: `Shop "quoted" & 'store'`,
    onlineBattleRankId: context.ViewerDomain.RUBY_ID,
    starCnt: 6, point: 123, updateDate: '2026/11/15 14:30:00'
  };
  const html = context.ViewerUI.buildPlayerRowHTML(player);
  assert(html.includes('A &quot;double&quot; \'single\' \\ &lt;name&gt;'));
  assert(html.includes('Shop &quot;quoted&quot; &amp; \'store\''));
  const handlers = [...html.matchAll(/onclick="([^"]*)"/g)].map(match =>
    match[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.equal(handlers.length, 3);
  const calls = [];
  context.event = {};
  context.handlePlayerAction = (_event, ...args) => calls.push(args);
  for (const handler of handlers) vm.runInContext(handler, context);
  assert.deepEqual(calls, [
    [`★★★★★★\t${player.name}\tArea & <North>\t${player.shopname}`, player.name, player.shopname, "four"],
    [player.name, player.name, player.shopname, "name"],
    [player.shopname, player.name, player.shopname, "shop"]
  ]);
});

test("recorded player sends known Viewer affiliation, not the battle area", () => {
  const context = createUIContext();
  context.getAreaDisplayName = area => ({ 12: "東京都", 24: "大阪府" })[area] || "";
  context.isCopiedPlayer = () => false;
  context.isMatchingCandidateByCopyPhase = () => false;
  const player = {
    name: "相手", shopname: "所属店", __recordOnly: true, __homeArea: "24", area: "12",
    onlineBattleRankId: context.ViewerDomain.RUBY_ID, starCnt: 4
  };
  const handler = context.ViewerUI.buildPlayerRowHTML(player).match(/onclick="([^"]*)"/)[1]
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  let sent;
  context.event = {};
  context.handlePlayerAction = (_event, text) => { sent = text; };
  vm.runInContext(handler, context);
  assert.equal(sent, "★★★★\t相手\t大阪府\t所属店");
  assert.match(context.ViewerUI.buildPlayerRowHTML(player), /対戦：東京都/);
  player.__homeArea = "";
  const unknown = context.ViewerUI.buildPlayerRowHTML(player).match(/onclick="([^"]*)"/)[1]
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  vm.runInContext(unknown, context);
  assert.equal(sent, "★★★★\t相手\t\t所属店");
});

test("buildFilterGroupHTML generates expected checkbox labels", () => {
  const context = createUIContext();
  const { buildFilterGroupHTML } = context.ViewerUI;

  const items = [{ id: 1, name: "Item1" }, { id: 2, name: "Item2" }];
  const html = buildFilterGroupHTML(items, {
    labelClass: "chk-label",
    inputClass: "chk-input",
    getValue: item => item.id,
    getText: item => item.name
  });

  assert.ok(html.includes('class="filter-row"'));
  assert.ok(html.includes('value="1"'));
  assert.ok(html.includes('Item1'));
  assert.ok(html.includes('value="2"'));
  assert.ok(html.includes('Item2'));
});

test("shortenStoreName abbreviates long Japanese store names", () => {
  const context = createUIContext();
  const { shortenStoreName } = context.ViewerUI;

  assert.equal(shortenStoreName(""), "");
  assert.equal(shortenStoreName("秋葉原店"), "秋葉原店");

  // Under 18 zenkaku characters stays unchanged
  const normalStore = "ラウンドワン池袋店";
  assert.equal(shortenStoreName(normalStore), normalStore);

  // Very long Japanese store name gets shortened with ellipsis
  const veryLongStore = "ナムコランドプラザ東京新宿東口駅前中央通りメガステージ店";
  const shortened = shortenStoreName(veryLongStore);
  assert.ok(shortened.includes("…"));
});

test("Rank styling helpers return expected colors and labels", () => {
  const context = createUIContext();
  const { getRankColor, getRankShortLabel, getRankLegendStyle } = context.ViewerUI;

  assert.equal(getRankColor("R1"), "#dc2626");
  assert.equal(getRankColor("R7"), "#3b82f6");
  assert.equal(getRankColor("P_A"), "#eab308");
  assert.equal(getRankColor("P_G"), "#c026d3");
  assert.equal(getRankColor("UNKNOWN"), "#999");

  assert.equal(getRankShortLabel("R1"), "★1");
  assert.equal(getRankShortLabel("R7"), "★7");
  assert.equal(getRankShortLabel("P_A"), "A");
  assert.equal(getRankShortLabel("P_G"), "G");

  const style = getRankLegendStyle("R7");
  assert.ok(style.includes("background: #3b82f6"));
});

test("buildRankCountBadgesHTML renders badges for candidates", () => {
  const context = createUIContext();
  const { buildRankCountBadgesHTML } = context.ViewerUI;

  const players = [
    { __rankKey: "R7" },
    { __rankKey: "R7" },
    { __rankKey: "P_A" }
  ];

  const html = buildRankCountBadgesHTML(players);
  assert.ok(html.includes("★7"));
  assert.ok(html.includes("2人"));
  assert.ok(html.includes("A=～99"));
  assert.ok(html.includes("1人"));
});

test("allowLog correctly filters noise logs while allowing essential messages", () => {
  const context = createUIContext();
  const { allowLog } = context.ViewerUI;

  assert.equal(allowLog("データ取得中: 50%"), false);
  assert.equal(allowLog("通信時間: 200ms"), true);
  assert.equal(allowLog("Timeout発生"), true);
  assert.equal(allowLog("候補生成: Base=10"), true);
  assert.equal(allowLog("更新監視を開始しました"), true);
  assert.equal(allowLog("[記録連携] 反映しました。対戦はまだ保存されていません。", "info"), true);
  assert.equal(allowLog("[記録連携] 反映をキャンセルしました。", "warn"), true);
  assert.equal(allowLog("別の警告", "warn"), false);
});

test("browser entry loads UI globals in correct order", () => {
  assert.match(
    indexSource,
    /<script src="0100_utils\.js\?cb=\d+"><\/script>\s*<script src="0200_domain\.js\?cb=\d+"><\/script>\s*<script src="0300_persistence\.js\?cb=\d+"><\/script>\s*<script src="0400_data\.js\?cb=\d+"><\/script>\s*<script src="0500_matching\.js\?cb=\d+"><\/script>\s*<script src="0600_ui\.js\?cb=\d+"><\/script>\s*<script src="0700_app\.js\?cb=\d+"><\/script>\s*<script src="0800_main\.js\?cb=\d+"><\/script>/
  );

  const context = createUIContext();
  assert.ok(context.ViewerUI);
  assert.equal(typeof context.ViewerUI.renderStars, "function");
  assert.equal(typeof context.ViewerUI.buildFilterGroupHTML, "function");
  assert.equal(typeof context.ViewerUI.renderSummary, "function");
  assert.equal(typeof context.ViewerUI.setThemeHeaderColor, "function");
});

test("setThemeHeaderColor updates root CSS property", () => {
  let setPropKey = null;
  let setPropVal = null;
  const context = createUIContext();
  context.document.documentElement = {
    style: {
      setProperty: (k, v) => {
        setPropKey = k;
        setPropVal = v;
      }
    }
  };

  context.ViewerUI.setThemeHeaderColor("area");
  assert.equal(setPropKey, "--theme-header-color");
  assert.equal(setPropVal, "#7c3fb3");

  context.ViewerUI.setThemeHeaderColor("matching");
  assert.equal(setPropVal, "#e91e63");
});

test("MATCHING and PREVIEW render no Phase cycle graph", () => {
  for (const mode of ["matching", "preview"]) {
    const context = createUIContext({ matchingContext: { mode }, matchingList: [], searchText: "" });
    const area = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
    context.document.getElementById = id => id === "matchingArea" || id === "area-summary-view-styles" ? area : null;
    context.document.documentElement = { style: { setProperty() {} } };
    context.ViewerUI.renderMatchingTable();
    assert.match(area.innerHTML, /matchingTableBody/);
    assert.doesNotMatch(area.innerHTML, /許容幅|信頼度|周期 /);
    assert.equal(area.innerHTML.includes('id="monitorCountdownHeader"'), mode === "preview");
  }
});

test("MONITOR header countdown uses the shared deadline and pauses or stops without labels", () => {
  const context = createUIContext({
    monitorRefreshAtMs: 20000, monitorIntervalMs: 10000
  });
  context.Date = class extends Date { static now() { return 15000; } };
  const header = { style: {} };
  context.document.getElementById = id => id === 'monitorCountdownHeader' ? header : null;
  context.ViewerUI.syncMonitorCountdown();
  assert.equal(header.style.animationName, 'monitor-countdown');
  assert.equal(header.style.animationDuration, '10000ms');
  assert.equal(header.style.animationDelay, '-5000ms');
  assert.equal(header.style.animationPlayState, 'running');
  context.document.hidden = true;
  context.ViewerUI.syncMonitorCountdown();
  assert.equal(header.style.animationPlayState, 'paused');
  assert.equal(header.style.animationDelay, '-5000ms');
  context.State.monitorRefreshAtMs = null;
  context.ViewerUI.syncMonitorCountdown();
  assert.equal(header.style.animationName, 'none');
  assert.match(uiSource, /to \{ background-size: 0% 100%; \}/);
  assert.match(uiSource, /#monitorCountdownHeader th\s*\{\s*background: transparent !important;\s*color: var\(--monitor-text-color\) !important;/);
  assert.match(uiSource, /\.summary-mode-btn-preview\.active\s*\{\s*background: var\(--monitor-band-color\);/);
});

test("AREA search skips Phase and chart aggregation while unfiltered view retains it", () => {
  const context = createUIContext({ searchText: "PLAYER" });
  const area = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  context.document.getElementById = id => id === "summaryArea" ? area
    : id === "area-summary-view-styles" ? {} : null;
  const player = { name: "PLAYER", area: "1" };
  let filterCalls = 0;
  let phaseCalls = 0;
  let players = [{ key: "R7", list: [player] }];
  context.filterSummaryBySearch = () => {
    filterCalls++;
    return players;
  };
  context.isCopiedPlayer = () => false;
  context.isMatchingCandidateByPhase = () => {
    phaseCalls++;
    return true;
  };
  context.getAreaDisplayName = key => `AREA_${key}`;
  context.buildSummaryPopulationText = total => `TOTAL_${total}`;

  context.ViewerUI.renderAreaSummary();
  assert.equal(filterCalls, 1);
  assert.equal(phaseCalls, 0);
  assert.match(area.innerHTML, /areaSummarySearchResultBody/);
  assert.doesNotMatch(area.innerHTML, /area-summary-list/);

  players = [];
  context.ViewerUI.renderAreaSummary();
  assert.equal(filterCalls, 2);
  assert.equal(phaseCalls, 0);
  assert.doesNotMatch(area.innerHTML, /areaSummarySearchResultBody|area-summary-list/);

  players = [{ key: "R7", list: [player] }];
  context.State.searchText = "";
  context.ViewerUI.renderAreaSummary();
  assert.equal(filterCalls, 3);
  assert.equal(phaseCalls, 1);
  assert.match(area.innerHTML, /TOTAL_1/);
  assert.match(area.innerHTML, /area-summary-list/);
});

test("AREA detail snapshots rank filters once for all players", () => {
  const players = Array.from({ length: 100 }, (_, i) => ({
    name: `PLAYER_${i}`, area: i < 80 ? "1" : "2",
    __rankKey: i % 2 ? "R6" : "R7", starCnt: i % 2 ? 6 : 7
  }));
  const context = createUIContext({ detailOriginal: players, searchText: "" });
  const area = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  context.document.getElementById = id => id === "detailArea" ? area
    : id === "area-summary-view-styles" ? {} : null;
  context.getAreaDisplayName = () => "AREA";
  context.setupAreaNavigation = () => {};
  let rubyReads = 0;
  let prideReads = 0;
  let predicates = 0;
  context.readSelectedStars = () => { rubyReads++; return [7]; };
  context.readSelectedPrides = () => { prideReads++; return []; };
  context.isPlayerIncludedInRankFilters = (player, filters) => {
    predicates++;
    return filters.selectedStars.includes(player.starCnt);
  };
  context.ViewerUI.renderAreaDetailTable(1);
  assert.equal(rubyReads, 1);
  assert.equal(prideReads, 1);
  assert.equal(predicates, 80);
  assert.match(area.innerHTML, /title="★7: 40人"/);
  assert.doesNotMatch(area.innerHTML, /title="★6:/);
});

test("Row highlighting shares its timestamp and skips Yellow checks for active Pink", () => {
  const context = createUIContext();
  const rows = ["pink", "yellow", "neither"].map(name => ({
    dataset: { name, shopname: "S", updated: "2026-10-29T10:00:00Z" },
    classes: new Set(["match-row-pink", "match-row-yellow"])
  }));
  for (const row of rows) {
    row.classList = {
      remove: (...names) => names.forEach(name => row.classes.delete(name)),
      add: name => row.classes.add(name)
    };
  }
  const pinkCalls = [];
  const yellowCalls = [];
  context.isMatchingCandidateByCopyPhase = (player, now) => {
    pinkCalls.push([player.name, now]);
    return player.name === "pink";
  };
  context.isMatchingCandidateByPhase = (player, now) => {
    yellowCalls.push([player.name, now]);
    return player.name === "yellow";
  };
  context.ViewerUI.highlightMatchingRows({ querySelectorAll: () => rows });
  assert.deepEqual(pinkCalls.map(c => c[0]), ["pink", "yellow", "neither"]);
  assert.deepEqual(yellowCalls.map(c => c[0]), ["yellow", "neither"]);
  assert.equal(new Set([...pinkCalls, ...yellowCalls].map(c => c[1])).size, 1);
  assert.equal(typeof pinkCalls[0][1], "number");
  assert.deepEqual(Array.from(rows[0].classes), ["match-row-pink"]);
  assert.deepEqual(Array.from(rows[1].classes), ["match-row-yellow"]);
  assert.equal(rows[2].classes.size, 0);
});
