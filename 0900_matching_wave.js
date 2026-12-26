(function () {
  "use strict";

  const app = window.ViewerApp;
  const state = app.State;
  const frame = document.getElementById("waveFrame");
  const panel = document.getElementById("wavePanel");
  const status = document.getElementById("waveBridgeStatus");
  const intervalMs = 10000;
  let visible = false, intersecting = false, running = false, resizeObserver = null;
  let evaluation = null, evaluatedInputs = null, lastEvaluation = 0, lastSearch = null;
  let appliedEvaluation = null, appliedRevision = null, targets = new Map(), serial = 0;

  function identity(player) {
    const name = typeof player?.name === "string" ? player.name.normalize("NFKC").trim() : "";
    const shop = typeof player?.shopname === "string" ? player.shopname.normalize("NFKC").trim() : "";
    return name && shop ? JSON.stringify([name, shop]) : null;
  }

  function inputs() {
    return {
      records: state.all, filtered: state.filtered, candidates: state.recordCandidates,
      overrides: state.recordOverrideKeys, generated: state.generatedAt,
      phase: JSON.stringify([state.phaseAdjust, state.manualPhase, state.scoringConfig?.phase, state.pinkTargets]),
      rank: state.myRankKey, config: state.scoringConfig
    };
  }

  function sameInputs(a, b) {
    return !!a && Object.keys(b).every(key => a[key] === b[key]);
  }

  function evaluate() {
    if (!state.generatedAt || !Array.isArray(state.all) || !state.scoringConfig) {
      throw new Error("Viewerのデータまたは設定の読み込みを待っています。");
    }
    const now = Date.now();
    evaluation = app.evaluateWaveMatchingCandidates(now);
    evaluatedInputs = inputs();
    lastEvaluation = now;
  }

  function phaseDataset(population) {
    const generated = app.parseDateJST(state.generatedAt)?.getTime();
    if (!Number.isFinite(generated)) throw new Error("データ生成時刻が不正です。");
    const records = population.map(player => {
      const update = app.parseDateJST(player?.updateDate)?.getTime();
      if (!Number.isFinite(update) || (!player.__recordOnly &&
          (update < generated - 120 * 60 * 1000 || update > generated))) return player;
      const timing = app.getCandidateTimingLog(player, Date.now());
      return { ...player, wavePhase: { anchorAtMs: timing.phaseAnchorAtMs, cycleSec: timing.cycleSec,
        anchorType: timing.phaseAnchorType, pink: app.isCopiedPlayer(player) } };
    });
    return { generatedAt: state.generatedAt, records };
  }

  function candidateLists(population) {
    const counts = new Map();
    for (const player of population) {
      const key = identity(player);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const nextTargets = new Map();
    const score = window.ViewerMatching.getCandidateSelectionScore;
    const describe = (player, value, index) => {
      const key = identity(player), token = String(++serial);
      const unique = !!key && counts.get(key) === 1;
      if (unique) nextTargets.set(token, player);
      return { token, identity: key, unique, name: player.name, shop: player.shopname,
        area: app.getAreaDisplayName(player.__recordOnly ? player.__homeArea ?? "" : player.area),
        pink: app.isCopiedPlayer(player), starCnt: player.starCnt, pridePoint: player.pridePoint,
        onlineBattleRankId: player.onlineBattleRankId, rank: index + 1,
        value: Number.isFinite(value) ? value : null };
    };
    const scored = evaluation.matchingScoredAll.map(player => ({ player, value: score(player) }));
    const byScore = scored
      .filter(item => Number.isFinite(item.value) && item.value > 0)
      .sort((a, b) => b.value - a.value).slice(0, 10)
      .map(({ player, value }, index) => describe(player, value, index));
    const predicted = evaluation.matchingList.map((player, index) => describe(player, score(player), index));
    const query = window.ViewerUtils.normalize(state.searchText || "");
    const search = [];
    if (query) {
      const scoresByIdentity = new Map();
      for (const { player, value } of scored) {
        const key = identity(player);
        if (!key || counts.get(key) !== 1) continue;
        scoresByIdentity.set(key, scoresByIdentity.has(key) ? null : value);
      }
      population.forEach((player, sourceIndex) => {
        if (window.ViewerUtils.normalize(player.name || "").includes(query)) {
          const value = scoresByIdentity.get(identity(player)) ?? NaN;
          search.push({ ...describe(player, value, search.length), sourceIndex });
        }
      });
    }
    targets = nextTargets;
    return { byScore, predicted, search };
  }

  function sync() {
    if (!visible || !intersecting || document.hidden) return;
    const graph = frame.contentWindow;
    if (typeof graph?.acceptViewerSnapshot !== "function") return;
    graph.setWavePhaseInfo?.(app.getManualPhaseInfo());
    if (!running || !evaluation) return;
    const search = state.searchText || "";
    if (evaluation !== appliedEvaluation || graph.waveRevision !== appliedRevision || search !== lastSearch) {
      const context = evaluation.matchingContext;
      const population = app.recordPopulation();
      const scores = { generatedAt: state.generatedAt, evaluatedAt: context.clickedAtMs,
        evaluationTimeMs: context.evaluationTimeMs, ...candidateLists(population) };
      const dataset = evaluation !== appliedEvaluation || graph.waveRevision !== appliedRevision ? phaseDataset(population) : null;
      if (graph.acceptViewerSnapshot({ dataset, scores, message: "" })) {
        appliedEvaluation = evaluation;
        appliedRevision = graph.waveRevision;
        lastSearch = search;
      }
    }
    status.hidden = true;
  }

  function tick() {
    if (!running) return;
    try {
      if (!evaluation || Date.now() - lastEvaluation >= intervalMs || !sameInputs(evaluatedInputs, inputs())) {
        evaluate();
      }
      sync();
    } catch (error) {
      running = false;
      evaluation = null;
      targets.clear();
      status.hidden = false;
      status.textContent = `MATCHING WAVEを停止しました：${error.message}`;
      console.error("MATCHING WAVE評価エラー", error);
      frame.contentWindow?.waveEvaluationFailed?.(status.textContent);
    }
  }

  window.getMatchingWaveLogContext = () => {
    const graph = frame.contentWindow;
    if (!running || !visible || !intersecting || document.hidden || !evaluation ||
        evaluation !== appliedEvaluation || graph?.waveRevision !== appliedRevision ||
        !sameInputs(evaluatedInputs, inputs()) || lastSearch !== (state.searchText || "") ||
        Date.now() - lastEvaluation > 25000 || Date.now() < lastEvaluation - 5000) return null;
    const displayMode = graph.getWaveSelectionMode?.();
    if (displayMode !== "byScore" && displayMode !== "predicted") return null;
    return { evaluation, displayMode };
  };

  window.matchingWaveSelect = (token, isSearch = false) => {
    const player = targets.get(token);
    const logContext = window.getMatchingWaveLogContext();
    if (!player || !logContext) {
      throw new Error("候補が更新されたか停止しています。最新の候補を選んでください。");
    }
    if (!app.sendWaveCandidate(player, isSearch, logContext)) throw new Error("Recorderに接続されていません。Viewerのログを確認してください。");
  };

  function updateVisibility() {
    const graph = frame.contentWindow;
    if (typeof graph?.setWaveVisible === "function") {
      graph.setWaveVisible(visible && intersecting && !document.hidden);
      if (visible && intersecting && !document.hidden) tick();
    }
  }

  window.setMatchingWaveDisplay = mode => {
    visible = mode === "wave";
    panel.hidden = !visible;
    document.body.classList.toggle("wave-active", visible);
    if (visible && !frame.hasAttribute("src")) frame.src = "./matching-wave.html?source=viewer&v=MW006";
    updateVisibility();
  };
  window.setMatchingWaveTheme = theme => {
    if (theme !== "light" && theme !== "dark") throw new Error("MWのテーマが不正です。");
    document.documentElement.dataset.waveTheme = theme;
    frame.contentWindow?.setWaveTheme?.(theme);
  };
  window.matchingWaveStart = () => {
    if (!visible || !intersecting || document.hidden) throw new Error("MWが表示されていません。");
    evaluate();
    running = true;
    status.hidden = true;
    sync();
  };
  window.matchingWaveStop = () => {
    running = false;
    evaluation = null;
    targets.clear();
  };
  window.matchingWaveChangePhase = (color, value, commit) => {
    const info = app.changeManualPhase(color, value, commit);
    appliedEvaluation = null;
    if (running) tick();
    return info;
  };
  window.matchingWaveResetPhase = color => {
    const info = app.resetManualPhase(color);
    appliedEvaluation = null;
    if (running) tick();
    return info;
  };
  window.matchingWavePhaseInfo = () => app.getManualPhaseInfo();

  frame.addEventListener("load", () => {
    running = false;
    evaluation = null;
    targets.clear();
    if (resizeObserver) resizeObserver.disconnect();
    appliedEvaluation = null;
    appliedRevision = null;
    lastSearch = null;
    const body = frame.contentDocument.body;
    resizeObserver = new ResizeObserver(() => {
      frame.style.height = `${Math.ceil(body.getBoundingClientRect().height) + 2}px`;
    });
    resizeObserver.observe(body);
    window.setMatchingWaveTheme(window.recordTheme || "light");
    frame.contentWindow?.setWavePhaseInfo?.(app.getManualPhaseInfo());
    updateVisibility();
  });
  new IntersectionObserver(entries => {
    intersecting = entries[0].isIntersecting;
    updateVisibility();
  }).observe(frame);
  document.addEventListener("visibilitychange", updateVisibility);
  document.addEventListener("change", event => {
    if (!panel.contains(event.target) && running) {
      evaluatedInputs = null;
      targets.clear();
    }
  }, true);
  setInterval(tick, 1000);
})();
