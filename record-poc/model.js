(function (root) {
  "use strict";
  const Catalog = typeof module !== "undefined" && module.exports ? require("./catalog.js") : root.RecordCatalog;
  const fields = [
    ["card", "カード"], ["myRank", "自分のランク"], ["myStars", "自分の星"],
    ["opponentRank", "相手のランク"], ["opponentStars", "相手の星"],
    ["opponent", "対戦相手"], ["homeArea", "所属店舗のエリア"],
    ["homeShop", "所属店舗"], ["behavior", "ブレフラ・譲り"],
    ["copiedRate", "勝率：転記"], ["nameNote", "CN追加メモ"], ["note", "追加メモ"],
    ["team", "チーム"], ["teamShop", "チーム所属店舗"],
    ["choice", "選択権あり"], ["random", "ランダム"], ["course", "コース"],
    ["night", "夜"], ["win", "勝敗"], ["car", "自分の車種"], ["opponentCar", "相手の車種"],
    ["battleArea", "対戦店舗のエリア"], ["battleShop", "対戦店舗"],
    ["normalizedName", "相手名：全角化"], ["date", "日付"], ["season", "シーズン"],
    ["round", "ラウンド"]
  ];
  const defaultSettings = {
    cards: [], courses: [], cars: [], teams: [], teamShops: [], seasons: [], rounds: [], shopAliases: {}, shopsByArea: {}
  };
  const recordSearchFields = ["opponent", "homeShop", "team", "nameNote", "note", "homeArea", "battleArea", "battleShop", "teamShop"];
  const searchSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "grapheme" }) : null;
  const normalizeSearchText = Catalog.normalizeSearchText;
  function searchText(value) {
    return String(value ?? "").normalize("NFKC").trim().toLowerCase();
  }
  const recordSearchParts = record => recordSearchFields.map(key => normalizeSearchText(record.values[key]));
  function recordSearchMatches(record, input) {
    const query = normalizeSearchText(input);
    return query ? searchMatchRanges(recordSearchParts(record), query) : {};
  }
  function searchMatchRanges(parts, query) {
    const text = parts.join("");
    const matches = {};
    let start = text.indexOf(query);
    if (start < 0) return null;
    while (start >= 0) {
      let offset = 0;
      for (let i = 0; i < parts.length; i++) {
        const from = Math.max(start, offset);
        const to = Math.min(start + query.length, offset + parts[i].length);
        if (from < to) (matches[recordSearchFields[i]] ||= []).push([from - offset, to - offset]);
        offset += parts[i].length;
      }
      start = text.indexOf(query, start + 1);
    }
    return matches;
  }
  function opponentNameFilter(name) {
    return name ? record => record.values.opponent === name : () => true;
  }
  function recordHistoryPage(records, input, requestedPage, opponent = "", card = "", date = "", opponentQuery = "") {
    const pageSize = 50;
    const query = normalizeSearchText(input);
    const searchRows = query || date ? records.filter(record => (!date || record.values.date === date) &&
      (!query || recordSearchParts(record).join("").includes(query))) : records;
    const opponentRows = opponent ? searchRows.filter(opponentNameFilter(opponent)) : searchRows;
    const nameQuery = normalizeSearchText(opponentQuery);
    const nameRows = nameQuery ? opponentRows.filter(record =>
      normalizeSearchText(record.values.opponent).includes(nameQuery)) : opponentRows;
    const matching = card ? nameRows.filter(record => record.values.card === card) : nameRows;
    const visible = opponent && !matching.length && !nameQuery ? searchRows : matching;
    if (visible !== matching) requestedPage = 0;
    const total = visible.length;
    const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
    const page = Math.min(Math.max(0, requestedPage), lastPage);
    const end = total - page * pageSize;
    const start = Math.max(0, end - pageSize);
    const rows = visible.slice(start, end).reverse();
    const matches = new Map(query ? rows.map(record => [record, searchMatchRanges(recordSearchParts(record), query)]) : []);
    return { rows, matches, searchRows, page, lastPage, total, firstShown: total ? total - end + 1 : 0, lastShown: total - start };
  }
  function searchHighlightParts(value, ranges) {
    if (!ranges?.length) return [{ text: value, matched: false }];
    const graphemes = searchSegmenter
      ? Array.from(searchSegmenter.segment(value), item => item.segment)
      : value.match(/[^\p{M}\uFF9E\uFF9F][\p{M}\uFF9E\uFF9F]*|[\p{M}\uFF9E\uFF9F]+/gu) || [];
    const result = [];
    let offset = 0;
    for (const text of graphemes) {
      const end = offset + normalizeSearchText(text).length;
      const matched = ranges.some(([from, to]) => from < end && to > offset);
      if (result.length && result[result.length - 1].matched === matched) result[result.length - 1].text += text;
      else result.push({ text, matched });
      offset = end;
    }
    return result;
  }
  const prefectures = [
    "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
    "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
    "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県",
    "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
    "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県",
    "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
    "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"
  ];
  function formatWinRate(records) {
    if (!records.length) return "";
    const wins = records.filter(record => record.values.win === "1").length;
    return winRateText(wins, records.length);
  }
  function winRateText(wins, total) {
    return `${Math.round(wins / total * 100)}%（${wins}/${total}）`;
  }
  function courseChoiceStats(records) {
    return { choices: records.filter(record => record.values.choice === "1").length, matches: records.length };
  }
  function formatCourseChoiceRate(records) {
    const { choices, matches } = courseChoiceStats(records);
    return matches ? `${choices} / ${matches}（${Math.round(choices / matches * 100)}%）` : "";
  }
  function formatCourseResult(records, courseMatch) {
    const choiceRate = formatCourseChoiceRate(records);
    const previous = courseMatch
      ? `${previousOutcome(courseMatch) === "1" ? "前回勝" : "前回負"} ${courseMatch.values.date}`
      : "過去記録なし";
    return choiceRate ? `コース選択率 ${choiceRate}　${previous}` : previous;
  }
  function playerSuggestions(records, query, aliases, excludeId) {
    const needle = normalizeSearchText(query);
    if (!needle) return [];
    const seen = new Set();
    const time = matchDateTimeLookup(aliases);
    return records.filter(record =>
      record.id !== excludeId && normalizeSearchText(record.values.opponent).includes(needle)
    ).reverse().sort((a, b) => time(b).localeCompare(time(a)) ||
      (b.updatedAt || "").localeCompare(a.updatedAt || "")).filter(record => {
      const key = JSON.stringify([normalizeName(record.values.opponent), shopKey(record.values.homeShop, aliases)]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(record => record.values);
  }
  function applyPlayerCandidate(values, candidate) {
    const retained = new Set(["date", "card", "myRank", "myStars", "season", "round", "win", "nameNote", "note",
      "battleArea", "battleShop", "normalizedName"]);
    return {
      ...values,
      ...Object.fromEntries(fields.filter(([key]) => !retained.has(key)).map(([key]) => [key, candidate[key]])),
      opponentRank: candidate.opponentRank || values.myRank,
      opponentStars: candidate.opponentStars || (candidate.opponentRank && candidate.opponentRank !== values.myRank ? "" : values.myStars),
      normalizedName: normalizeName(candidate.opponent),
      win: "",
      ...(candidate.battleArea || candidate.battleShop
        ? { battleArea: candidate.battleArea, battleShop: candidate.battleShop } : {})
    };
  }
  function teamSuggestions(records, configured, query, excludeId) {
    const needle = normalizeSearchText(query);
    if (!needle) return [];
    const seen = new Set();
    return [...records.filter(r => r.id !== excludeId).map(r => r.values.team), ...configured].filter(team => {
      const key = normalizeSearchText(team);
      if (!key || !key.includes(needle) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function newDraft() {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return {
      id: crypto.randomUUID(), status: "pending",
      values: Object.fromEntries(fields.map(([key]) => [key, key === "date" ? date : ""]))
    };
  }
  function hasMatchDraft(draft, paste = "", playerSearch = "") {
    const session = new Set(["date", "season", "round", "card", "myRank", "myStars", "normalizedName"]);
    return Boolean(paste || playerSearch || fields.some(([key]) =>
      !session.has(key) && draft.values[key] &&
      !(key === "opponentRank" && draft.values[key] === draft.values.myRank) &&
      !(key === "opponentStars" && !draft.values.opponent && draft.values[key] === draft.values.myStars)));
  }
  function withCourse(values, course) {
    return values.course === course ? values : { ...values, course, choice: "", night: "", random: "" };
  }
  function summarizeMatches(records, season, round) {
    const groups = new Map();
    for (const { values } of records) {
      if (values.season !== season || values.round !== round) continue;
      const card = values.card || "未入力";
      const date = values.date || "未入力";
      const key = JSON.stringify([card, date]);
      if (!groups.has(key)) groups.set(key, { card, date, wins: 0, total: 0, unknown: 0 });
      const group = groups.get(key);
      group.total++;
      if (values.win === "1") group.wins++;
      else if (values.win !== "0") group.unknown++;
    }
    return [...groups.values()].sort((a, b) => a.card.localeCompare(b.card, "ja") || a.date.localeCompare(b.date));
  }
  function cardNameComparator(cardOrder) {
    const order = new Map(cardOrder.map((name, index) => [name, index]));
    return (a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) ||
      a.localeCompare(b, "ja", { numeric: true });
  }
  function sortCardNames(names, cardOrder) {
    return [...names].sort(cardNameComparator(cardOrder));
  }
  function summarizePivot(records, cardOrder, courseDefinitions = []) {
    const seasons = new Map();
    const courseOrder = new Map(courseDefinitions.map((course, index) => [course.label, index]));
    const courseAttributes = new Map(courseDefinitions.map(course => [course.label, (course.courseAttribute || "").trim()]));
    const attributeOrder = new Map([...new Set(courseAttributes.values())].filter(Boolean).map((name, index) => [name, index]));
    const increment = (group, win) => {
      group.total++;
      if (win === "1") group.wins++;
      else if (win !== "0") group.unknown++;
    };
    const group = name => ({ name, wins: 0, total: 0, unknown: 0 });
    const get = (map, name, create) => {
      if (!map.has(name)) map.set(name, create(name));
      return map.get(name);
    };
    const rankCard = name => ({ ...group(name), ranks: new Map() });
    const incrementRank = (card, values, stars, at) => {
      const key = JSON.stringify([values.myRank, stars]);
      const rank = get(card.ranks, key, () => ({
        ...group(values.myRank), stars, latestAt: ""
      }));
      increment(rank, values.win);
      if (at > rank.latestAt) rank.latestAt = at;
    };
    for (const record of records) {
      const { values } = record;
      const season = get(seasons, values.season, name => ({ ...group(name), rounds: new Map() }));
      const round = get(season.rounds, values.round, name => ({
        ...group(name), cards: new Map(), days: new Map(), courseGroups: new Map()
      }));
      const card = get(round.cards, values.card, rankCard);
      const day = get(round.days, values.date, name => ({ ...group(name), cards: new Map() }));
      const dayCard = get(day.cards, values.card, rankCard);
      const courseGroup = get(round.courseGroups, courseAttributes.get(values.course) || "", name => ({
        ...group(name), courses: new Map()
      }));
      const course = get(courseGroup.courses, values.course, name => ({ ...group(name), cards: new Map() }));
      const courseCard = get(course.cards, values.card, rankCard);
      for (const item of [season, round, card, day, dayCard, courseGroup, course, courseCard]) increment(item, values.win);
      const stars = Catalog.normalizeStars(values.myStars);
      const at = matchDateTime(record);
      incrementRank(card, values, stars, at);
      incrementRank(dayCard, values, stars, at);
      incrementRank(courseCard, values, stars, at);
    }
    const byName = (a, b) => a.name.localeCompare(b.name, "ja", { numeric: true });
    const compareCardNames = cardNameComparator(cardOrder);
    const byCard = (a, b) => compareCardNames(a.name, b.name);
    const byOrder = order => (a, b) =>
      (order.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.name) ?? Number.MAX_SAFE_INTEGER) || byName(a, b);
    const cards = map => [...map.values()].sort(byCard).map(card => ({
      ...card, ranks: [...card.ranks.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt))
    }));
    const roundNumber = name => {
      const normalized = name.normalize("NFKC").trim();
      if (normalized === "オープン") return 1.5;
      const ordinal = /^(\d+)(?:st|nd|rd|th)$/i.exec(normalized);
      return ordinal ? Number(ordinal[1]) : Infinity;
    };
    const byRound = (a, b) => roundNumber(a.name) - roundNumber(b.name) || byName(a, b);
    return [...seasons.values()].sort(byName).map(season => ({
      ...season,
      rounds: [...season.rounds.values()].sort(byRound).map(round => ({
        ...round,
        cards: cards(round.cards),
        courseGroups: [...round.courseGroups.values()].sort(byOrder(attributeOrder)).map(courseGroup => ({
          ...courseGroup,
          courses: [...courseGroup.courses.values()].sort(byOrder(courseOrder)).map(course => ({
            ...course, cards: cards(course.cards)
          }))
        })),
        days: [...round.days.values()].sort(byName).map(day => ({
          ...day, cards: cards(day.cards)
        }))
      }))
    }));
  }
  function summarizeTeams(records, aliases = {}) {
    const teams = new Map();
    const time = matchDateTimeLookup(aliases);
    for (const record of [...records].sort((a, b) => time(b).localeCompare(time(a)))) {
      const { values } = record;
      if (!values.team.trim()) continue;
      const key = JSON.stringify([values.team, values.teamShop]);
      if (!teams.has(key)) teams.set(key, {
        team: values.team, teamShop: values.teamShop, wins: 0, total: 0, unknown: 0,
        latestAt: time(record), members: new Map()
      });
      const team = teams.get(key);
      team.total++;
      if (values.win === "1") team.wins++;
      else if (values.win !== "0") team.unknown++;
      if (!values.opponent.trim()) continue;
      const identity = JSON.stringify(opponentIdentity(values, aliases));
      if (!team.members.has(identity)) team.members.set(identity, {
        opponent: values.opponent, homeShop: values.homeShop,
        rank: values.opponentRank, stars: values.opponentStars,
        latestAt: time(record), wins: 0, total: 0, unknown: 0
      });
      const member = team.members.get(identity);
      member.total++;
      if (values.win === "1") member.wins++;
      else if (values.win !== "0") member.unknown++;
    }
    return [...teams.values()].map(team => ({ ...team, members: [...team.members.values()] }));
  }
  function opponentIdentity(values, aliases) {
    return [normalizeName(values.opponent.trim()), shopKey(values.homeShop, aliases)];
  }
  function hasCurrentOpponentTime(record, aliases = {}) {
    return record.opponentConfirmedAt !== undefined &&
      (record.opponentTimeMode === "input" || record.opponentConfirmedIdentity === undefined ||
        JSON.stringify(record.opponentConfirmedIdentity) === JSON.stringify(opponentIdentity(record.values, aliases)));
  }
  function captureOpponentTime(draft, values, aliases, now = new Date()) {
    const identity = opponentIdentity(values, aliases);
    if (!identity[0]) throw new Error("対戦時刻を記録するには相手名が必要です。");
    if (draft.opponentConfirmedAt && (draft.opponentTimeMode === "input" ||
        JSON.stringify(draft.opponentConfirmedIdentity) === JSON.stringify(identity))) {
      return { ...draft, values };
    }
    if (Number.isNaN(now.getTime())) throw new Error("端末の日時が不正です。");
    const pad = value => String(value).padStart(2, "0");
    const offset = -now.getTimezoneOffset();
    const at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
      `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` +
      `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
    return { ...draft, values, opponentConfirmedAt: at, opponentConfirmedIdentity: identity };
  }
  function startOpponentTime(draft, values, aliases, now = new Date()) {
    if (!values.opponent.trim()) return { ...draft, values };
    const next = captureOpponentTime(draft, values, aliases, now);
    return { ...next, opponentTimeMode: "input" };
  }
  function validateOpponentTime(record) {
    if (record.opponentTimeMode !== undefined && (record.opponentTimeMode !== "input" || !record.opponentConfirmedAt)) {
      throw new Error("対戦時刻の取得方法が不正です。");
    }
    if (record.opponentConfirmedAt !== undefined) {
      const at = record.opponentConfirmedAt;
      const match = typeof at === "string" &&
        /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-](\d{2}):(\d{2}))$/.exec(at);
      if (!match || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59 ||
          Number(match[6] || 0) > 14 || Number(match[7] || 0) > 59 ||
          (Number(match[6]) === 14 && Number(match[7]) !== 0) || Number.isNaN(Date.parse(at))) {
        throw new Error("対戦時刻の形式が不正です。");
      }
      normalizeCsvDate(match[1], "対戦時刻");
    }
    if (record.opponentConfirmedIdentity !== undefined &&
        (!record.opponentConfirmedAt || !Array.isArray(record.opponentConfirmedIdentity) ||
          record.opponentConfirmedIdentity.length !== 2 ||
          record.opponentConfirmedIdentity.some(value => typeof value !== "string"))) {
      throw new Error("対戦時刻の相手情報が不正です。");
    }
  }
  function validatePhaseEvidence(evidence) {
    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
        Object.keys(evidence).some(key => !["requestId", "name", "shop", "evaluatedAt", "lastUpdateAt"].includes(key)) ||
        typeof evidence.requestId !== "string" || !evidence.requestId ||
        typeof evidence.name !== "string" || !evidence.name.trim() ||
        typeof evidence.shop !== "string" || !evidence.shop.trim() ||
        !Number.isSafeInteger(evidence.evaluatedAt) || evidence.evaluatedAt <= 0 ||
        !Number.isSafeInteger(evidence.lastUpdateAt) || evidence.lastUpdateAt <= 0 ||
        evidence.lastUpdateAt > evidence.evaluatedAt) {
      throw new Error("Phase学習の評価情報が不正です。");
    }
  }
  function attachPhaseEvidence(draft, evidence, aliases = {}) {
    const next = { ...draft };
    delete next.phaseEvidence;
    if (evidence === null || evidence === undefined) return next;
    validatePhaseEvidence(evidence);
    if (normalizeName(evidence.name.trim()) !== normalizeName(draft.values.opponent.trim()) ||
        shopKey(evidence.shop, aliases) !== shopKey(draft.values.homeShop, aliases)) {
      throw new Error("Phase学習の評価情報と入力した相手・所属店が一致しません。");
    }
    next.phaseEvidence = { requestId: evidence.requestId, name: evidence.name, shop: evidence.shop,
      evaluatedAt: evidence.evaluatedAt, lastUpdateAt: evidence.lastUpdateAt };
    return next;
  }
  function matchDateTimeLookup(aliases) {
    const times = new Map();
    return record => {
      if (!times.has(record)) times.set(record, matchDateTime(record, aliases));
      return times.get(record);
    };
  }
  function matchDateTime(record, aliases = {}) {
    validateOpponentTime(record);
    if (!record.values.date) return "";
    const date = normalizeCsvDate(record.values.date, "対戦");
    return hasCurrentOpponentTime(record, aliases) && record.opponentConfirmedAt.slice(0, 10) === date
      ? `${date} ${record.opponentConfirmedAt.slice(11, 19)}` : date;
  }
  function undoDraftApplication(current, before, after, editedFields = []) {
    if (current.id !== before.id || current.id !== after.id) throw new Error("Undo対象の下書きが変わっています。");
    const draft = structuredClone(current);
    const edited = new Set(editedFields);
    const identityUnchanged = ["opponent", "homeShop", "date"].every(key =>
      !edited.has(key) && current.values[key] === after.values[key]);
    let restored = 0;
    for (const [key] of fields) {
      if (edited.has(key) || (key === "normalizedName" &&
          (edited.has("opponent") || current.values.opponent !== after.values.opponent))) continue;
      if (before.values[key] !== after.values[key] && current.values[key] === after.values[key]) {
        draft.values[key] = before.values[key];
        restored++;
      }
    }
    if (identityUnchanged) {
      for (const key of ["status", "opponentConfirmedAt", "opponentConfirmedIdentity", "opponentTimeMode", "phaseEvidence"]) {
        if (JSON.stringify(before[key]) === JSON.stringify(after[key]) ||
            JSON.stringify(current[key]) !== JSON.stringify(after[key])) continue;
        if (before[key] === undefined) delete draft[key];
        else draft[key] = structuredClone(before[key]);
      }
    }
    return { draft, restored };
  }
  function viewerRankKey(rank, stars) {
    const value = Catalog.normalizeStars(stars || "");
    if (rank === "PRIDE") {
      if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
      const points = Number(value);
      if (!Number.isFinite(points) || points < 1) return null;
      if (points <= 99) return "P_A";
      if (points >= 100 && points <= 499) return "P_B";
      if (points >= 500 && points <= 999) return "P_C";
      if (points >= 1000 && points <= 4999) return "P_D";
      if (points >= 5000 && points <= 9999) return "P_E";
      if (points >= 10000 && points <= 49999) return "P_F";
      if (points < 50000) return null;
      return "P_G";
    }
    if (rank !== "ルビー") return null;
    return /^★{1,8}$/.test(value) ? `R${value.length}` : null;
  }
  function viewerDayKey(at) {
    return new Date(at + (9 - 4) * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  function viewerSnapshotDetails(records, values, aliases = {}, now = Date.now()) {
    if (!Number.isFinite(now)) throw new Error("Viewer連携の日時が不正です。");
    const day = viewerDayKey(now);
    const offset = 5 * 60 * 60 * 1000;
    let validUntil = (Math.floor((now + offset) / 86400000) + 1) * 86400000 - offset;
    const matches = [];
    const areaMatches = [];
    const timed = [];
    const yellow = [];
    for (const record of records) {
      const v = record.values;
      const name = v.opponent.trim();
      const placeholder = record.id.startsWith("excel-datano:") &&
        name === `相手不明 (Data_No. ${record.id.slice("excel-datano:".length)})`;
      if (!v.date || ((!name || placeholder) && !v.battleArea.trim())) continue;
      const date = normalizeCsvDate(v.date, "対戦");
      const exactTime = hasCurrentOpponentTime(record, aliases) &&
        record.opponentConfirmedAt.slice(0, 10) === date;
      const at = exactTime ? Date.parse(record.opponentConfirmedAt) : Date.parse(`${date}T00:00:00+09:00`);
      if (!Number.isFinite(at)) throw new Error("Viewer連携の対戦日時が不正です。");
      if (at > now) validUntil = Math.min(validUntil, at);
      if (v.battleArea.trim() && at <= now && viewerDayKey(at) === day) {
        areaMatches.push({ area: v.battleArea, at });
      }
      if (!name || placeholder) continue;
      if (exactTime && at <= now && v.homeShop.trim()) {
        const identity = JSON.stringify(opponentIdentity(v, aliases));
        timed.push({ identity, at });
        const evidence = record.phaseEvidence;
        if (evidence &&
            normalizeName(evidence.name.trim()) === normalizeName(name) &&
            shopKey(evidence.shop, aliases) === shopKey(v.homeShop, aliases) &&
            evidence.evaluatedAt < at + 1000 && evidence.lastUpdateAt < at &&
            at - evidence.lastUpdateAt <= 2700000) {
          yellow.push({ requestId: evidence.requestId, at, anchor: evidence.lastUpdateAt });
        }
      }
      if (at > now || viewerDayKey(at) !== day) continue;
      const rankKey = viewerRankKey(v.opponentRank, v.opponentStars);
      matches.push({
        name,
        shop: shopKey(v.homeShop, aliases),
        rank: v.opponentRank,
        rankKey,
        pridePoint: v.opponentRank === "PRIDE" && rankKey ? v.opponentStars : "",
        area: v.battleArea,
        at
      });
    }
    const counts = new Map();
    for (const sample of yellow) counts.set(sample.requestId, (counts.get(sample.requestId) || 0) + 1);
    const uniqueYellow = yellow.filter(sample => counts.get(sample.requestId) === 1)
      .sort((a, b) => a.at - b.at || a.requestId.localeCompare(b.requestId))
      .slice(-50).map(({ at, anchor }) => ({ at, anchor }));
    const histories = new Map();
    for (const item of timed) {
      if (!histories.has(item.identity)) histories.set(item.identity, []);
      histories.get(item.identity).push(item.at);
    }
    const pink = [];
    for (const history of histories.values()) {
      history.sort((a, b) => a - b);
      for (let i = 1; i < history.length; i++) {
        const at = history[i], anchor = history[i - 1];
        if ((i > 1 && history[i - 2] === anchor) || history[i + 1] === at ||
            at - anchor < 345000 || at - anchor > 2700000 ||
            viewerDayKey(at) !== viewerDayKey(anchor)) continue;
        pink.push({ at, anchor });
      }
    }
    pink.sort((a, b) => a.at - b.at || a.anchor - b.anchor);
    const payload = {
      day,
      myRankKey: values.myRank === "ルビー" ? viewerRankKey(values.myRank, values.myStars) : null,
      matches,
      areaMatches,
      phaseLearning: { yellow: uniqueYellow, pink: pink.slice(-50) }
    };
    return { payload, validUntil };
  }
  function viewerSnapshot(records, values, aliases = {}, now = Date.now()) {
    return viewerSnapshotDetails(records, values, aliases, now).payload;
  }
  function normalizeName(value) {
    return value.normalize("NFKC").replace(/[!-~]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
      .replace(/ /g, "\u3000");
  }
  function shopKey(shop, aliases) {
    let key = shop.trim();
    const seen = new Set();
    while (Object.hasOwn(aliases, key)) {
      if (seen.has(key)) throw new Error("店舗別名に循環があります。");
      seen.add(key);
      key = aliases[key].trim();
    }
    return key;
  }
  function parsePaste(text) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    while (lines.length && !lines[0].trim()) lines.shift();
    if (lines.length !== 1) throw new Error("PoCでは1人分（1行）ずつ貼り付けてください。");
    const cells = lines[0].split("\t");
    if (cells.length !== 4 || !cells[1].trim()) {
      throw new Error("Viewerの4列（星・名前・エリア・所属店）を貼り付けてください。");
    }
    return Object.fromEntries(["opponentStars", "opponent", "homeArea", "homeShop"].map((key, i) => [key, cells[i]]));
  }
  function applyPaste(values, text) {
    const pasted = parsePaste(text);
    return {
      ...values, ...pasted,
      ...(/^\d+(?:\.\d+)?$/.test(pasted.opponentStars) ? { opponentRank: "PRIDE" } : {}),
      normalizedName: normalizeName(pasted.opponent),
      battleArea: values.battleArea || pasted.homeArea
    };
  }
  function applyUnknownPlayer(values, name) {
    const retained = new Set(["date", "card", "myRank", "myStars", "season", "round"]);
    return {
      ...Object.fromEntries(fields.map(([key]) => [key, retained.has(key) ? values[key] : ""])),
      opponentRank: values.myRank,
      opponentStars: values.myStars,
      opponent: name.trim(),
      normalizedName: normalizeName(name.trim())
    };
  }
  function syncDefaultOpponentRank(values, previousRank, previousStars) {
    if (values.opponent || (values.opponentRank && values.opponentRank !== previousRank)) return values;
    return { ...values, opponentRank: values.myRank,
      ...(!values.opponentStars || values.opponentStars === previousStars ? { opponentStars: values.myStars } : {}) };
  }
  function rankStarsError(rank, value) {
    const stars = Catalog.normalizeStars(value);
    if (!stars) return "";
    if (rank === "PRIDE") {
      return /^\d+(?:\.\d+)?$/.test(stars) && Number(stars) >= 1 && Number(stars) <= Number.MAX_SAFE_INTEGER
        ? "" : "PRIDEは1以上の数値を入力してください。";
    }
    return /^★{1,8}$/.test(stars) ? "" : "星数は★1～8個を入力してください。";
  }
  function adjustRankStars(values, key, direction) {
    if (!["myStars", "opponentStars"].includes(key) || ![-1, 1].includes(direction)) {
      throw new Error("星数の操作が不正です。");
    }
    const rankKey = key === "myStars" ? "myRank" : "opponentRank";
    const rank = values[rankKey];
    let stars = Catalog.normalizeStars(values[key]);
    if (!stars && rank === "PRIDE") {
      return direction < 0 ? { ...values, [rankKey]: "ルビー", [key]: "★★★★★★★★" }
        : { ...values, [key]: "1" };
    }
    if (!stars && key === "opponentStars") stars = Catalog.normalizeStars(values.myStars);
    if (!stars) return direction > 0 ? { ...values, [key]: "★" } : values;
    const error = rankStarsError(rank, stars);
    if (error) throw new Error(error);
    if (rank === "PRIDE") {
      const next = Math.max(1, Number(stars) + direction);
      if (next > Number.MAX_SAFE_INTEGER) throw new Error("PRIDEの数値が大きすぎるため増やせません。");
      return { ...values, [key]: String(next) };
    }
    return { ...values, [key]: "★".repeat(Math.min(8, Math.max(1, stars.length + direction))) };
  }
  function applyPasteWithHistory(values, text, records, aliases, excludeId) {
    const pasted = applyPaste(applyUnknownPlayer(values, ""), text);
    const candidates = playerSuggestions(records, pasted.opponent, aliases, excludeId).filter(candidate =>
      normalizeName(candidate.opponent) === normalizeName(pasted.opponent) &&
      pasted.homeShop.trim() && shopKey(candidate.homeShop, aliases) === shopKey(pasted.homeShop, aliases));
    if (candidates.length !== 1) return { values: { ...pasted, win: "" }, matched: false };
    return {
      values: { ...applyPlayerCandidate(pasted, candidates[0]), ...parsePaste(text),
        ...(/^\d+(?:\.\d+)?$/.test(pasted.opponentStars) ? { opponentRank: "PRIDE" } : {}),
        normalizedName: normalizeName(pasted.opponent) },
      matched: true
    };
  }
  function validateSettings(settings) {
    if (!settings || typeof settings !== "object") throw new Error("設定が不正です。");
    if (settings.theme !== undefined && !["light", "dark"].includes(settings.theme)) throw new Error("画面配色が不正です。");
    if (settings.catalog !== undefined) Catalog.validate(settings.catalog);
    // Preserve which invalid list is reported first.
    for (const key of ["cards", "teamShops", "seasons", "courses", "cars", "teams", "rounds"]) {
      if (["teamShops", "seasons"].includes(key) && settings[key] === undefined) continue;
      if (!Array.isArray(settings[key]) || settings[key].some(v => typeof v !== "string")) {
        throw new Error(`${key} は文字列の配列にしてください。`);
      }
    }
    const aliases = settings.shopAliases;
    if (!aliases || Array.isArray(aliases) || typeof aliases !== "object" ||
        Object.values(aliases).some(v => typeof v !== "string" || !v.trim())) {
      throw new Error("shopAliases は旧店舗名と正式店舗名の対応表にしてください。");
    }
    for (const key of Object.keys(aliases)) shopKey(key, aliases);
    if (settings.shopsByArea !== undefined && (!settings.shopsByArea ||
        typeof settings.shopsByArea !== "object" || Array.isArray(settings.shopsByArea) ||
        Object.entries(settings.shopsByArea).some(([area, shops]) => !area.trim() ||
          !Array.isArray(shops) || shops.some(shop => typeof shop !== "string" || !shop.trim())))) {
      throw new Error("shopsByArea はエリア名と店舗名配列の対応表にしてください。");
    }
  }
  function validateDraft(draft) {
    if (!draft || typeof draft.id !== "string" || !draft.id ||
        !["pending", "confirmed"].includes(draft.status) || !draft.values ||
        fields.some(([key]) => typeof draft.values[key] !== "string")) {
      throw new Error("対戦データの形式が不正です。");
    }
    if (draft.temporaryNo !== undefined) parseTemporaryNo(draft.temporaryNo);
    validateOpponentTime(draft);
    if (draft.phaseEvidence !== undefined) validatePhaseEvidence(draft.phaseEvidence);
  }
  function validateRecord(record) {
    validateDraft(record);
    if (record.temporaryNoPending !== undefined &&
        (record.temporaryNoPending !== true || record.temporaryNo !== undefined || record.id.startsWith("excel-datano:"))) {
      throw new Error("仮No.の採番待ち情報が不正です。");
    }
    if (record.id.startsWith("excel-datano:") && (!record.values.opponent.trim() || !record.values.date)) {
      throw new Error("正式記録には名前・日付が必要です。");
    }
    if (record.values.date) normalizeCsvDate(record.values.date, "対戦");
    if (record.temporaryNo !== undefined) parseTemporaryNo(record.temporaryNo);
    if (record.excelHistory !== undefined) {
      const history = record.excelHistory;
      if (!record.id.startsWith("excel-datano:") || !history || typeof history !== "object" || Array.isArray(history) ||
          !Number.isSafeInteger(history.sourceRow) || history.sourceRow < 10 ||
          (history.snapshotId !== undefined && (typeof history.snapshotId !== "string" || !history.snapshotId))) {
        throw new Error("Excel過去実績の基準行が不正です。");
      }
      for (const [total, wins] of [["matches", "wins"], ["courseMatches", "courseWins"]]) {
        if (!(history[total] === null && history[wins] === null) &&
            (!Number.isSafeInteger(history[total]) || !Number.isSafeInteger(history[wins]) ||
             history[total] < 0 || history[wins] < 0 || history[wins] > history[total])) {
          throw new Error("Excel過去実績の勝数・戦数が不正です。");
        }
      }
    }
  }
  function parseTemporaryNo(value) {
    const match = typeof value === "string" && /^(\d{8}-[\s\S]+-)(\d{3})$/.exec(value);
    if (!match || match[2] === "000") throw new Error("仮No.の形式が不正です。");
    const date = match[1].slice(0, 8);
    normalizeCsvDate(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, "仮No.");
    return { prefix: match[1], sequence: Number(match[2]) };
  }
  function temporaryNoIndex(records) {
    const numbers = new Map();
    records.forEach((record, index) => {
      if (record.temporaryNo === undefined) return;
      parseTemporaryNo(record.temporaryNo);
      if (numbers.has(record.temporaryNo)) throw new Error(`仮No. ${record.temporaryNo} が重複しています。`);
      numbers.set(record.temporaryNo, index);
    });
    return numbers;
  }
  function mergeTemporaryCounters(records, ...sources) {
    const result = {};
    for (const source of sources) {
      if (source === undefined) continue;
      if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("仮No.の採番情報が不正です。");
      for (const [prefix, sequence] of Object.entries(source)) {
        parseTemporaryNo(`${prefix}001`);
        if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999) throw new Error("仮No.の採番情報が不正です。");
        result[prefix] = Math.max(result[prefix] || 0, sequence);
      }
    }
    for (const record of records) {
      if (record.temporaryNo === undefined) continue;
      const { prefix, sequence } = parseTemporaryNo(record.temporaryNo);
      result[prefix] = Math.max(result[prefix] || 0, sequence);
    }
    return result;
  }
  function nextTemporaryNo(records, counters, values) {
    temporaryNoIndex(records);
    const date = normalizeCsvDate(values.date, "対戦");
    if (typeof values.card !== "string") throw new Error("カードの形式が不正です。");
    const card = values.card.trim() ? values.card : "不明";
    const prefix = `${date.replace(/-/g, "")}-${card}-`;
    const next = mergeTemporaryCounters(records, counters);
    const sequence = (next[prefix] || 0) + 1;
    if (sequence > 999) throw new Error("この日付・カードの仮No.は999件に達しました。");
    next[prefix] = sequence;
    return { temporaryNo: `${prefix}${String(sequence).padStart(3, "0")}`, counters: next };
  }
  function withoutCardNumbers(data) {
    const catalog = Catalog.withoutCardNumbers(data.settings?.catalog);
    let ownCard = data.settingsDraft?.ownCard;
    if (ownCard) {
      let parsed;
      try { parsed = JSON.parse(ownCard); }
      catch { throw new Error("旧カード編集下書きのJSONが不正なため、カード番号を除去できません。"); }
      if (parsed && typeof parsed === "object" && Object.hasOwn(parsed, "number")) {
        delete parsed.number;
        ownCard = JSON.stringify(parsed);
      }
    }
    if (catalog === data.settings?.catalog && ownCard === data.settingsDraft?.ownCard) return data;
    const next = { ...data, settings: { ...data.settings, catalog } };
    if (ownCard !== data.settingsDraft?.ownCard) next.settingsDraft = { ...data.settingsDraft, ownCard };
    return next;
  }
  function validateBackup(data) {
    if (!data || data.schema !== 1 || !Array.isArray(data.records)) throw new Error("対応していないバックアップです。");
    validateDraft(data.draft);
    validateSettings(data.settings);
    if (data.settingsDraft !== undefined && (data.settingsDraft === null ||
        typeof data.settingsDraft !== "object" || Array.isArray(data.settingsDraft) ||
        Object.entries(data.settingsDraft).some(([key, value]) =>
          !["cards", "courses", "cars", "teams", "teamShops", "seasons", "rounds", "aliases", "shopsByArea", "cardProfiles", "ownCard", "ownTeam"].includes(key) || typeof value !== "string"))) {
      throw new Error("設定の下書きが不正です。");
    }
    const ids = new Set();
    for (const record of data.records) {
      validateRecord(record);
      if (ids.has(record.id)) throw new Error("対戦IDが重複しています。");
      ids.add(record.id);
    }
    temporaryNoIndex(data.records);
    mergeTemporaryCounters(data.records, data.temporaryNoCounters);
    return withoutCardNumbers(data);
  }
  function findHistory(records, values, aliases, excludeId) {
    if (!values.opponent.trim() || !values.homeShop.trim()) return [];
    const name = normalizeName(values.opponent);
    const shop = shopKey(values.homeShop, aliases);
    return records.filter(r => r.id !== excludeId && normalizeName(r.values.opponent) === name &&
      shopKey(r.values.homeShop, aliases) === shop).reverse().sort((a, b) =>
      b.values.date.localeCompare(a.values.date) || (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  }
  function savedOpponentStats(records, values, aliases, history = findHistory(records, values, aliases)) {
    const total = { wins: 0, matches: 0, unknown: 0 };
    const courses = new Map();
    const courseLastWins = new Map();
    const courseLastWinTimes = new Map();
    let latestMatch = null;
    let latestAt = "";
    let choices = 0;
    for (const record of history) {
      const { course, win } = record.values;
      if (record.values.choice === "1") choices++;
      const at = matchDateTime(record, aliases);
      if (at > latestAt) {
        latestAt = at;
        latestMatch = record;
      }
      const previousWin = courseLastWins.get(course);
      if (win === "1" && (!previousWin || at > courseLastWinTimes.get(course))) {
        courseLastWins.set(course, record);
        courseLastWinTimes.set(course, at);
      }
      if (!courses.has(course)) courses.set(course, { wins: 0, matches: 0, unknown: 0 });
      for (const stats of [total, courses.get(course)]) {
        stats.matches++;
        if (win === "1") stats.wins++;
        else if (win !== "0") stats.unknown++;
      }
    }
    return { total, courses, latestMatch, courseLastWins, choice: { choices, matches: history.length } };
  }
  function excelHistoryStats(records, values, aliases, excludeId, matches = findHistory(records, values, aliases, excludeId)) {
    const official = matches.filter(record => record.id.startsWith("excel-datano:"));
    const local = matches.filter(record => !record.id.startsWith("excel-datano:"));
    const localStats = { matches: local.length, wins: local.filter(record => record.values.win === "1").length,
      unknown: local.filter(record => !["0", "1"].includes(record.values.win)).length };
    if (!values.opponent.trim() || !values.homeShop.trim()) return { reason: "相手名と所属店を選択してください", local: localStats };
    if (!official.length) return { reason: "Excel基準の履歴なし", local: localStats };
    if (official.some(record => record.values.homeShop.trim() !== values.homeShop.trim())) {
      return { reason: "店舗別名の照合はExcelと異なるため確認が必要です", local: localStats };
    }
    if (official.some(record => !record.excelHistory)) {
      return { reason: "Excel基準値を含む04マスターが必要です", local: localStats };
    }
    if (!official[0].excelHistory.snapshotId ||
        official.some(record => record.excelHistory.snapshotId !== official[0].excelHistory.snapshotId) ||
        new Set(official.map(record => record.excelHistory.sourceRow)).size !== official.length) {
      return { reason: "異なるExcel基準の履歴が混在しているため確認が必要です", local: localStats };
    }
    const latest = rows => rows.reduce((a, b) => !a || b.excelHistory.sourceRow > a.excelHistory.sourceRow ? b : a, null);
    const count = (record, total, wins) => {
      if (!record || record.excelHistory[total] === null || !["0", "1"].includes(record.values.win)) return null;
      return { matches: record.excelHistory[total] + 1,
        wins: record.excelHistory[wins] + (record.values.win === "1" ? 1 : 0), id: record.id };
    };
    const total = count(latest(official), "matches", "wins");
    const course = values.course ? count(latest(official.filter(record => record.values.course === values.course)),
      "courseMatches", "courseWins") : null;
    return { total, course, reason: total ? "" : "Excel基準値が空欄または勝敗不明です", local: localStats };
  }
  function missingExcelBaselines(records) {
    return records.filter(record => !record.excelHistory || record.excelHistory.matches === null).length;
  }
  function winRateColor(wins, matches) {
    if (!Number.isSafeInteger(wins) || !Number.isSafeInteger(matches) || matches <= 0 || wins < 0 || wins > matches) return null;
    const stops = [[0.4, [255, 255, 0]], [0.6, [51, 153, 255]], [0.9, [216, 131, 255]]];
    const rate = wins / matches;
    const upper = stops.findIndex(([position]) => rate <= position);
    let rgb;
    if (upper <= 0) rgb = stops[upper === -1 ? stops.length - 1 : 0][1];
    else {
      const [x0, a] = stops[upper - 1], [x1, b] = stops[upper];
      const ratio = (rate - x0) / (x1 - x0);
      rgb = a.map((value, i) => Math.round(value + (b[i] - value) * ratio));
    }
    const linear = rgb.map(value => {
      const component = value / 255;
      return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    return { background: `rgb(${rgb.join(", ")})`, foreground: luminance > 0.179 ? "#000000" : "#ffffff" };
  }
  function opponentWinRates(records, aliases, visible = records) {
    const keyOf = ({ values }) => JSON.stringify([normalizeName(values.opponent), shopKey(values.homeShop, aliases)]);
    const groups = new Map(), rates = new Map(), rowKeys = new Map();
    for (const record of visible) {
      if (!record.values.opponent.trim() || !record.values.homeShop.trim()) continue;
      const key = keyOf(record);
      if (!groups.has(key)) groups.set(key, { wins: 0, total: 0 });
      rowKeys.set(record, key);
    }
    if (!groups.size) return rates;
    for (const record of records) {
      const group = groups.get(rowKeys.get(record) ?? keyOf(record));
      if (!group) continue;
      group.total++;
      if (record.values.win === "1") group.wins++;
    }
    for (const [record, key] of rowKeys) {
      const { wins, total } = groups.get(key);
      if (total) rates.set(record, winRateText(wins, total));
    }
    return rates;
  }
  function upsert(records, record) {
    validateRecord(record);
    const result = [...records.filter(r => r.id !== record.id), record];
    temporaryNoIndex(result);
    return result;
  }
  function editAppRecord(records, id, values, updatedAt) {
    const index = records.findIndex(record => record.id === id);
    if (index < 0) throw new Error("修正対象の記録が見つかりません。");
    const original = records[index];
    if (original.id.startsWith("excel-datano:")) throw new Error("Excel由来の正式記録は修正できません。");
    const nextValues = { ...original.values, ...values };
    if (nextValues.opponent !== original.values.opponent) {
      nextValues.normalizedName = normalizeName(nextValues.opponent);
    }
    const edited = { ...original, values: nextValues, updatedAt };
    validateRecord(edited);
    const result = records.slice();
    result[index] = edited;
    return result;
  }
  function previousCourseMatch(records, values, aliases, excludeId, matches) {
    if (!values.course.trim()) return undefined;
    return (matches ?? findHistory(records, values, aliases, excludeId))
      .find(record => searchText(record.values.course) === searchText(values.course));
  }
  function previousOutcome(record) {
    return record ? (record.values.win === "1" ? "1" : "0") : undefined;
  }
  function mergeHistory(records, data) {
    if (!data || data.schema !== 1 || !Array.isArray(data.records)) throw new Error("過去記録JSONの形式が不正です。");
    const ids = new Set(records.map(record => record.id));
    const added = [];
    for (const record of data.records) {
      validateRecord(record);
      if (!ids.has(record.id)) {
        added.push(record);
        ids.add(record.id);
      }
    }
    const result = [...records, ...added];
    temporaryNoIndex(result);
    return result;
  }
  function replaceHistory(records, data) {
    if (!data || data.schema !== 1 || data.masterType !== "OPPONENT_Master" ||
        !Array.isArray(data.records)) throw new Error("対戦履歴マスターの形式が不正です。");
    temporaryNoIndex(records);
    const incoming = structuredClone(data.records);
    const ids = new Set();
    const sourceRows = new Set();
    const snapshotId = crypto.randomUUID();
    for (const record of incoming) {
      validateRecord(record);
      if (!/^excel-datano:\d+$/.test(record.id)) throw new Error("対戦履歴マスターには正式なData_No.が必要です。");
      if (ids.has(record.id)) throw new Error("対戦履歴マスターのData_No.が重複しています。");
      ids.add(record.id);
      if (record.excelHistory) {
        if (sourceRows.has(record.excelHistory.sourceRow)) throw new Error("Excel過去実績の基準行が重複しています。");
        sourceRows.add(record.excelHistory.sourceRow);
        record.excelHistory.snapshotId = snapshotId;
      }
    }
    const numbers = temporaryNoIndex(incoming);
    const local = records.filter(record => !record.id.startsWith("excel-datano:"));
    const kept = local.filter(record => !record.temporaryNo || !numbers.has(record.temporaryNo));
    const previous = new Map(records.filter(record => record.id.startsWith("excel-datano:"))
      .map(record => [record.id, record]));
    const localByNumber = new Map(local.filter(record => record.temporaryNo)
      .map(record => [record.temporaryNo, record]));
    for (const record of incoming) {
      const old = [previous.get(record.id), localByNumber.get(record.temporaryNo)].find(candidate =>
        candidate?.phaseEvidence && record.opponentConfirmedAt && candidate.opponentConfirmedAt &&
          Date.parse(record.opponentConfirmedAt) === Date.parse(candidate.opponentConfirmedAt) &&
          record.values.date === candidate.values.date &&
          normalizeName(record.values.opponent.trim()) === normalizeName(candidate.values.opponent.trim()) &&
          record.values.homeShop.trim() === candidate.values.homeShop.trim());
      if (old) {
        record.phaseEvidence = structuredClone(old.phaseEvidence);
      }
    }
    const result = [...incoming, ...kept];
    temporaryNoIndex(result);
    const historyValues = history => history && [history.sourceRow, history.matches, history.wins, history.courseMatches, history.courseWins];
    const changed = (a, b) => JSON.stringify(a.values) !== JSON.stringify(b.values) ||
      a.temporaryNo !== b.temporaryNo || a.opponentConfirmedAt !== b.opponentConfirmedAt ||
      JSON.stringify(historyValues(a.excelHistory)) !== JSON.stringify(historyValues(b.excelHistory));
    return {
      records: result,
      added: incoming.filter(record => !previous.has(record.id)).length,
      updated: incoming.filter(record => previous.has(record.id) && changed(previous.get(record.id), record)).length,
      removed: [...previous.keys()].filter(id => !ids.has(id)).length,
      finalized: local.length - kept.length,
      retained: kept.length
    };
  }
  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = [];
    let row = [], cell = "", quoted = false, afterQuote = false;
    for (let i = 0; i < text.length; i++) {
      const character = text[i];
      if (quoted) {
        if (character === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else { quoted = false; afterQuote = true; }
        } else if (character === "\r" && text[i + 1] === "\n") { cell += "\n"; i++; }
        else cell += character;
      } else if (afterQuote) {
        if (character === ",") { row.push(cell); cell = ""; afterQuote = false; }
        else if (character === "\r" || character === "\n") {
          row.push(cell);
          if (row.some(value => value !== "")) rows.push(row);
          row = [];
          cell = "";
          afterQuote = false;
          if (character === "\r" && text[i + 1] === "\n") i++;
        } else throw new Error("CSVの閉じ引用符の後に不正な文字があります。");
      } else if (character === '"' && !cell) quoted = true;
      else if (character === '"') throw new Error("CSVの引用符の位置が不正です。");
      else if (character === ",") { row.push(cell); cell = ""; }
      else if (character === "\r" || character === "\n") {
        row.push(cell);
        if (row.some(value => value !== "")) rows.push(row);
        row = [];
        cell = "";
        if (character === "\r" && text[i + 1] === "\n") i++;
      } else cell += character;
    }
    if (quoted) throw new Error("CSVの引用符が閉じられていません。");
    if (cell || row.length) {
      row.push(cell);
      if (row.some(value => value !== "")) rows.push(row);
    }
    return rows;
  }
  function normalizeCsvDate(value, rowNumber) {
    const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
    if (!match) throw new Error(`${rowNumber}行目：日付はYYYY-MM-DDまたはYYYY/MM/DDで指定してください。`);
    const date = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error(`${rowNumber}行目：実在する日付を指定してください。`);
    }
    return date;
  }
  const importCsvHeader = ["format_version", "record_id", "status", ...fields.map(([key]) => key)];
  const temporaryNoColumn = "temporary_no";
  const opponentTimeColumn = "opponent_confirmed_at";
  const temporaryNoPendingColumn = "temporary_no_pending";
  function mergeImportCsv(records, text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error("CSVにヘッダー行がありません。");
    const header = rows[0];
    if (new Set(header).size !== header.length ||
        importCsvHeader.some(key => !header.includes(key)) ||
        header.some(key => ![...importCsvHeader, temporaryNoColumn, opponentTimeColumn, temporaryNoPendingColumn].includes(key))) {
      throw new Error("集計後CSV v1のヘッダーが不正です。指定テンプレートを使用してください。");
    }
    const indexes = Object.fromEntries([...importCsvHeader, temporaryNoColumn, opponentTimeColumn, temporaryNoPendingColumn].map(key => [key, header.indexOf(key)]));
    const result = [...records];
    const byId = new Map(result.map((record, index) => [record.id, index]));
    const byTemporaryNo = temporaryNoIndex(result);
    let legacyGroups = null;
    const legacyKey = values => values.date
      ? JSON.stringify([values.date, searchText(values.opponent)]) : null;
    function indexLegacy(record, index) {
      if (!legacyGroups || !record.values.date || !record.values.opponent) return;
      const key = legacyKey(record.values);
      if (!legacyGroups.has(key)) legacyGroups.set(key, new Set());
      legacyGroups.get(key).add(index);
    }
    function replaceResult(index, record) {
      if (legacyGroups) {
        const previous = result[index];
        const oldKey = previous.values.opponent ? legacyKey(previous.values) : null;
        const newKey = record.values.opponent ? legacyKey(record.values) : null;
        if (oldKey !== newKey) {
          const group = legacyGroups.get(oldKey);
          if (group) {
            group.delete(index);
            if (!group.size) legacyGroups.delete(oldKey);
          }
          indexLegacy(record, index);
        }
      }
      result[index] = record;
    }
    const seen = new Set();
    const seenTemporaryNos = new Set();
    let added = 0, updated = 0;
    let skipped = 0;
    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i];
      const rowNumber = i + 1;
      if (cells.length !== header.length) throw new Error(`${rowNumber}行目：列数がヘッダーと一致しません。`);
      if (cells[indexes.format_version] !== "1") throw new Error(`${rowNumber}行目：未対応のCSV形式バージョンです。`);
      const id = decodeImportCsvValue(cells[indexes.record_id]);
      if (!id.trim()) throw new Error(`${rowNumber}行目：record_idは必須です。`);
      if (seen.has(id)) throw new Error(`${rowNumber}行目：record_id「${id}」がCSV内で重複しています。`);
      seen.add(id);
      const status = decodeImportCsvValue(cells[indexes.status]);
      if (!["pending", "confirmed"].includes(status)) throw new Error(`${rowNumber}行目：statusはpendingまたはconfirmedにしてください。`);
      const values = Object.fromEntries(fields.map(([key]) => [key, cells[indexes[key]]]));
      for (const key of ["choice", "random", "night", "win"]) {
        if (values[key] && !["1", "0"].includes(values[key])) {
          throw new Error(`${rowNumber}行目：${key}は1、0、空欄のいずれかにしてください。`);
        }
      }
      for (const key of Object.keys(values)) values[key] = decodeImportCsvValue(values[key]);
      if (values.date) values.date = normalizeCsvDate(values.date, rowNumber);
      if (!values.normalizedName) values.normalizedName = normalizeName(values.opponent);
      const now = new Date().toISOString();
      const record = { id, status, values, createdAt: now, updatedAt: now };
      if (indexes[opponentTimeColumn] >= 0) {
        const at = decodeImportCsvValue(cells[indexes[opponentTimeColumn]]);
        if (at) record.opponentConfirmedAt = at;
      }
      if (indexes[temporaryNoColumn] >= 0) {
        const temporaryNo = decodeImportCsvValue(cells[indexes[temporaryNoColumn]]);
        if (temporaryNo) record.temporaryNo = temporaryNo;
      }
      if (indexes[temporaryNoPendingColumn] >= 0) {
        const pending = decodeImportCsvValue(cells[indexes[temporaryNoPendingColumn]]);
        if (pending && pending !== "1") throw new Error(`${rowNumber}行目：仮No.採番待ちの値が不正です。`);
        if (pending) record.temporaryNoPending = true;
      }
      validateRecord(record);
      if (record.temporaryNo && seenTemporaryNos.has(record.temporaryNo)) {
        throw new Error(`${rowNumber}行目：仮No. ${record.temporaryNo} がCSV内で重複しています。`);
      }
      if (record.temporaryNo) seenTemporaryNos.add(record.temporaryNo);
      if (record.temporaryNo && byTemporaryNo.has(record.temporaryNo) &&
          byId.get(id) !== byTemporaryNo.get(record.temporaryNo)) {
        throw new Error(`${rowNumber}行目：仮No. ${record.temporaryNo} は別のrecord_idに使用されています。照合方法を確認してください。`);
      }
      if (byId.has(id)) {
        const index = byId.get(id);
        const current = result[index];
        if (normalizeName(current.values.opponent) !== normalizeName(record.values.opponent) ||
            current.values.date !== record.values.date) {
          throw new Error(`${rowNumber}行目：record_id「${id}」が既存記録と異なる対戦を指しています。`);
        }
        const merged = mergeMissingValues(current, record);
        if (merged.record.temporaryNo) byTemporaryNo.set(merged.record.temporaryNo, index);
        if (merged.changed) {
          replaceResult(index, merged.record);
          updated++;
        } else skipped++;
        continue;
      }
      if (!legacyGroups) {
        legacyGroups = new Map();
        result.forEach(indexLegacy);
      }
      const matches = [...(legacyGroups.get(legacyKey(record.values)) || [])]
        .map(index => ({ current: result[index], index }))
        .filter(({ current }) => !(current.id.startsWith("excel-datano:") && record.id.startsWith("excel-datano:")) &&
          sameLegacyMatch(current, record));
      if (matches.some(({ current }) => current.temporaryNo || record.temporaryNo)) {
        throw new Error(`${rowNumber}行目：仮No.付き記録と一致する可能性がありますが、正式Data_No.との照合方法は未確定です。`);
      }
      if (matches.length > 1) {
        throw new Error(`${rowNumber}行目：同じ日付・相手・対戦内容の既存記録が複数あり、自動照合できません。record_idを確認してください。`);
      }
      if (matches.length === 1) {
        const { current, index } = matches[0];
        const merged = mergeMissingValues(current, record);
        if (merged.record.temporaryNo) byTemporaryNo.set(merged.record.temporaryNo, index);
        if (merged.changed) {
          replaceResult(index, merged.record);
          updated++;
        } else skipped++;
        continue;
      }
      byId.set(id, result.length);
      if (record.temporaryNo) byTemporaryNo.set(record.temporaryNo, result.length);
      indexLegacy(record, result.length);
      result.push(record);
      added++;
    }
    return { records: result, added, updated, skipped };
  }
  function sameLegacyMatch(current, incoming) {
    const first = current.values, second = incoming.values;
    if (!first.date || first.date !== second.date || !first.opponent ||
        searchText(first.opponent) !== searchText(second.opponent)) return false;
    if (current.opponentConfirmedAt && incoming.opponentConfirmedAt &&
        Date.parse(current.opponentConfirmedAt) !== Date.parse(incoming.opponentConfirmedAt)) return false;
    return ["homeShop", "course", "car", "opponentCar"].every(key =>
      !first[key] || !second[key] || searchText(first[key]) === searchText(second[key]));
  }
  function mergeMissingValues(current, incoming) {
    const merged = structuredClone(current);
    let changed = false;
    if (incoming.temporaryNo && merged.temporaryNo && incoming.temporaryNo !== merged.temporaryNo) {
      throw new Error("同じ対戦の仮No.が一致しません。");
    }
    if (incoming.temporaryNo && !merged.temporaryNo) {
      merged.temporaryNo = incoming.temporaryNo;
      delete merged.temporaryNoPending;
      changed = true;
    }
    if (incoming.temporaryNoPending && !merged.temporaryNo && !merged.temporaryNoPending) {
      merged.temporaryNoPending = true;
      changed = true;
    }
    if (incoming.opponentConfirmedAt && !merged.opponentConfirmedAt) {
      merged.opponentConfirmedAt = incoming.opponentConfirmedAt;
      changed = true;
    }
    for (const [key] of fields) {
      if (!merged.values[key] && incoming.values[key]) {
        merged.values[key] = incoming.values[key];
        changed = true;
      }
    }
    if (merged.status === "pending" && incoming.status === "confirmed" &&
        merged.values.homeShop.trim() && ["1", "0"].includes(merged.values.win)) {
      merged.status = "confirmed";
      changed = true;
    }
    if (changed) merged.updatedAt = new Date().toISOString();
    return { record: merged, changed };
  }
  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function toCardSlotsCsv(card) {
    const rows = [1, 2, 3].map(slot => card.activeSlots.find(item => item.slot === slot)?.label || "未登録");
    return "\ufeff" + rows.map(csvCell).join("\r\n") + "\r\n";
  }
  function toCsv(records) {
    const rows = [
      ["対戦ID", "状態", ...fields.map(([, label]) => label), "作成日時", "更新日時"],
      ...records.map(r => [r.id, r.status, ...fields.map(([key]) => r.values[key]), r.createdAt, r.updatedAt])
    ];
    return "\ufeff" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }
  function toImportCsv(records) {
    temporaryNoIndex(records);
    for (const record of records) validateRecord(record);
    const includePending = records.some(record => record.temporaryNoPending);
    const rows = [[...importCsvHeader, temporaryNoColumn, opponentTimeColumn, ...(includePending ? [temporaryNoPendingColumn] : [])],
      ...records.map(record => ["1", record.id, record.status,
        ...fields.map(([key]) => normalizeImportValue(key, record.values[key])), record.temporaryNo || "", record.opponentConfirmedAt || "",
        ...(includePending ? [record.temporaryNoPending ? "1" : ""] : [])])];
    return "\ufeff" + rows.map(row => row.map(importCsvCell).join(",")).join("\r\n") + "\r\n";
  }
  function toExcelCsv(records) {
    temporaryNoIndex(records);
    const rows = [[
      "カード：入力", "ランク-自分：入力", "星-自分：入力", "ランク：相手", "星：相手",
      "対戦相手", "都道府県：所属店舗", "所属店", "ブレフラ・譲り", "CN追加メモ",
      "追加メモ", "チーム", "チーム所属", "選択権あり=1", "ランダム", "コース", "夜",
      "勝=1", "車種", "車種：相手", "都道府県：対戦店舗", "対戦店舗", "対戦相手：全角化",
      "仮No.", "日付：入力"
    ], ...records.map((record, index) => {
      validateRecord(record);
      const v = record.values;
      const flag = (key, mark) => {
        const value = v[key];
        if (!["", "0", "1", mark].includes(value)) throw new Error(`${index + 2}行目：${key}の値が不正です。`);
        return value === "1" || value === mark ? mark : "";
      };
      return [
        v.card, v.myRank, v.myStars, v.opponentRank, v.opponentStars, v.opponent, v.homeArea,
        v.homeShop, v.behavior, v.nameNote, v.note, v.team, v.teamShop, flag("choice", "1"),
        flag("random", "R"), v.course, flag("night", "夜"), flag("win", "1"), v.car,
        v.opponentCar, v.battleArea, v.battleShop, normalizeName(v.opponent),
        record.temporaryNo || "", matchDateTime(record).replace(/-/g, "/")
      ];
    })];
    // Column I contains numeric behavior codes, including negative integers.
    return "\ufeff" + rows.map(row => row.map((value, column) =>
      column === 8 && /^-\d+$/.test(value) ? `"${value}"` : csvCell(value)
    ).join(",")).join("\r\n") + "\r\n";
  }
  function normalizeImportValue(key, value) {
    if ((key === "random" && value === "R") || (key === "night" && value === "夜")) return "1";
    return value;
  }
  function importCsvCell(value) {
    let text = String(value ?? "");
    const leading = /^\s*/.exec(text)[0];
    const remainder = text.slice(leading.length);
    if (/^[=+\-@]/.test(remainder)) text = `${leading}'${remainder}`;
    else if (/^'[=+\-@]/.test(remainder)) text = `${leading}'${remainder}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function decodeImportCsvValue(value) {
    if (/^\s*''(?=[=+\-@])/.test(value)) return value.replace(/^(\s*)''/, "$1'");
    if (/^\s*'(?=[=+\-@])/.test(value)) return value.replace(/^(\s*)'/, "$1");
    return value;
  }
  const api = { fields, defaultSettings, prefectures, normalizeSearchText, recordSearchMatches, recordHistoryPage, opponentNameFilter, searchHighlightParts, formatWinRate, opponentWinRates, savedOpponentStats, excelHistoryStats, missingExcelBaselines, winRateColor, courseChoiceStats, formatCourseChoiceRate, formatCourseResult, playerSuggestions, applyPlayerCandidate, applyUnknownPlayer, syncDefaultOpponentRank, rankStarsError, adjustRankStars, teamSuggestions, newDraft, hasMatchDraft, withCourse, summarizeMatches, summarizePivot, summarizeTeams, sortCardNames, startOpponentTime, captureOpponentTime, hasCurrentOpponentTime, matchDateTime, undoDraftApplication, attachPhaseEvidence, viewerRankKey, viewerSnapshot, viewerSnapshotDetails, normalizeName, shopKey, parsePaste, applyPaste, applyPasteWithHistory, mergeTemporaryCounters, nextTemporaryNo,
    validateSettings, validateDraft, validateRecord, validateBackup, withoutCardNumbers, findHistory, previousCourseMatch, previousOutcome, upsert, editAppRecord, mergeHistory, replaceHistory, toCsv, toImportCsv, toExcelCsv, toCardSlotsCsv, mergeImportCsv };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RecordModel = api;
})(globalThis);
