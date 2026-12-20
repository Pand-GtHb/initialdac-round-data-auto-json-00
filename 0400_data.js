(function (root, factory) {
  if (typeof define === "function" && define.amd) {
    define([], factory);
  } else if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ViewerData = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const PRODUCTION_BASE_URL =
    "https://pand-gthb.github.io/initialdac-round-data-auto-json-00";

  function getDefaultBaseUrl() {
    if (typeof globalThis !== "undefined" && globalThis.VIEWER_BASE_URL != null) {
      return String(globalThis.VIEWER_BASE_URL);
    }
    if (
      typeof location !== "undefined" &&
      (location.hostname === "localhost" || location.hostname === "127.0.0.1")
    ) {
      return "";
    }
    return PRODUCTION_BASE_URL;
  }

  const DEFAULT_TIMEOUTS = Object.freeze({
    "latest_update.json": 8000,
    "ranking_data.json": 60000,
    default: 10000
  });

  const MAX_RETRY = 3;
  const RANKING_DICTIONARY_FIELDS = ["shopname", "mytitleId", "prideId", "onlineBattleRankId"];
  let nextRequestId = 0;
  const inFlightRequests = new Map();

  function decodeRankingData(json) {
    const invalid = () => { throw new Error("ranking_data.json の形式または records が不正です"); };
    if (!json || json.formatVersion !== 1 || !Array.isArray(json.fields) ||
        json.fields.some(field => typeof field !== "string" || !field || field === "area") ||
        new Set(json.fields).size !== json.fields.length ||
        !json.dictionaries || typeof json.dictionaries !== "object" || Array.isArray(json.dictionaries) ||
        Object.keys(json.dictionaries).length !== RANKING_DICTIONARY_FIELDS.length ||
        RANKING_DICTIONARY_FIELDS.some(field =>
          !Object.hasOwn(json.dictionaries, field) || !Array.isArray(json.dictionaries[field])) ||
        !Array.isArray(json.areas)) {
      invalid();
    }

    const dictionaryFields = new Set(RANKING_DICTIONARY_FIELDS);
    const dictionariesByIndex = json.fields.map(field =>
      dictionaryFields.has(field) ? json.dictionaries[field] : null
    );
    const seenAreas = new Set();
    const decoded = [];
    for (const group of json.areas) {
      if (!group || !Number.isInteger(group.area) || group.area < 0 || group.area > 62 ||
          seenAreas.has(group.area) || !Array.isArray(group.records)) {
        invalid();
      }
      seenAreas.add(group.area);
      for (const row of group.records) {
        if (!Array.isArray(row) || (row.length !== json.fields.length && row.length !== json.fields.length + 1)) {
          invalid();
        }
        let missing = null;
        if (row.length > json.fields.length) {
          const missingIndexes = row[json.fields.length];
          if (!Array.isArray(missingIndexes) || !missingIndexes.length) invalid();
          missing = new Set();
          for (const index of missingIndexes) {
            if (!Number.isInteger(index) || index < 0 || index >= json.fields.length ||
                missing.has(index) || row[index] !== null) invalid();
            missing.add(index);
          }
        }
        const record = {};
        for (let index = 0; index < json.fields.length; index++) {
          if (missing?.has(index)) continue;
          const field = json.fields[index];
          let value = row[index];
          const dictionary = dictionariesByIndex[index];
          if (dictionary !== null) {
            if (!Number.isSafeInteger(value) || value < 0 || value >= dictionary.length) invalid();
            value = dictionary[value];
          }
          if (field === "__proto__") {
            Object.defineProperty(record, field, {
              value, writable: true, enumerable: true, configurable: true
            });
          } else {
            record[field] = value;
          }
        }
        record.area = group.area;
        decoded.push(record);
      }
    }
    return decoded;
  }

  function getTimeoutForPath(path, customTimeouts = {}) {
    if (Number.isFinite(customTimeouts[path])) {
      return customTimeouts[path];
    }
    if (Number.isFinite(DEFAULT_TIMEOUTS[path])) {
      return DEFAULT_TIMEOUTS[path];
    }
    return customTimeouts.default ?? DEFAULT_TIMEOUTS.default;
  }

  function resolveLogger(options = {}) {
    const logInfo =
      options.onLog ??
      (typeof globalThis !== "undefined" && typeof globalThis.log === "function"
        ? globalThis.log
        : null);

    const logWarn =
      options.onWarn ??
      (typeof globalThis !== "undefined" && typeof globalThis.logWarn === "function"
        ? globalThis.logWarn
        : null);

    return {
      info: typeof logInfo === "function" ? logInfo : () => {},
      warn: typeof logWarn === "function" ? logWarn : () => {},
      diagnostic: typeof options.onDiagnostic === "function" ? options.onDiagnostic : () => {}
    };
  }

  async function fetchJSON(path, options = {}) {
    const {
      cache = "no-store",
      baseUrl = (options.baseUrl ?? getDefaultBaseUrl()),
      fetchImpl = (options.fetchImpl ?? (typeof fetch === "function" ? fetch : null)),
      timeouts = {},
      maxRetry = MAX_RETRY,
      now = () => Date.now(),
      perfNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()),
      delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    } = options;

    if (!fetchImpl) {
      throw new Error("fetch implementation is not available");
    }

    const logger = resolveLogger(options);
    const requestId = options.requestId ?? ++nextRequestId;
    const timeoutMs = getTimeoutForPath(path, timeouts);
    let lastError = null;

    const basePrefix = baseUrl ? `${baseUrl}/` : "";

    for (let attempt = 1; attempt <= maxRetry; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      const startedAt = perfNow();
      let headersAt = null;
      let status = null;

      try {
        const url = `${basePrefix}${path}?t=${now()}`;
        const res = await fetchImpl(url, {
          cache,
          headers: {
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache"
          },
          signal: controller.signal
        });
        headersAt = perfNow();
        status = res.status ?? null;

        if (!res.ok) {
          throw new Error("HTTP " + res.status);
        }

        const json = await res.json();
        clearTimeout(timeoutTimer);
        const elapsed = Math.round(perfNow() - startedAt);

        if (path !== "latest_update.json" || elapsed >= 1000) {
          logger.info(`${path} 通信時間:${elapsed}ms`);
        }
        logger.diagnostic({
          requestId, path, purpose: options.purpose ?? "unspecified",
          expectedGeneration: options.expectedGeneration ?? "",
          attempt, timeoutMs, result: "success", status,
          elapsedMs: elapsed, headersMs: Math.round(headersAt - startedAt),
          bodyMs: Math.round(perfNow() - headersAt), timedOut,
          generatedAt: json?.generatedAt ?? "", latestUpdateAt: json?.lastUpdated ?? json?.latestUpdateAt ?? ""
        });

        return json;
      } catch (e) {
        clearTimeout(timeoutTimer);
        lastError = e;

        if (timedOut) {
          logger.warn(`${path} Timeout (${timeoutMs}ms)`);
        }
        logger.diagnostic({
          requestId, path, purpose: options.purpose ?? "unspecified",
          expectedGeneration: options.expectedGeneration ?? "",
          attempt, timeoutMs, result: "error", status,
          elapsedMs: Math.round(perfNow() - startedAt),
          headersMs: headersAt === null ? null : Math.round(headersAt - startedAt),
          bodyMs: headersAt === null ? null : Math.round(perfNow() - headersAt),
          timedOut, errorName: e.name, errorMessage: e.message
        });

        if (attempt < maxRetry) {
          await delay(attempt * 1000);
        }
      }
    }

    throw lastError;
  }

  function fetchSharedJSON(path, options) {
    // Reload's post-body manifest must start a new request, not join an older watcher.
    if (options.fresh === true) return fetchJSON(path, options);
    const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
    const key = JSON.stringify([
      options.baseUrl ?? getDefaultBaseUrl(), path, options.cache ?? "no-store",
      getTimeoutForPath(path, options.timeouts), options.maxRetry ?? MAX_RETRY
    ]);
    let requests = inFlightRequests.get(fetchImpl);
    if (!requests) {
      requests = new Map();
      inFlightRequests.set(fetchImpl, requests);
    }
    const existing = requests.get(key);
    if (existing) {
      resolveLogger(options).diagnostic({
        requestId: existing.requestId, path, result: "shared",
        purpose: options.purpose ?? "unspecified",
        expectedGeneration: options.expectedGeneration ?? ""
      });
      return existing.promise;
    }
    // Only in-flight work is shared; every caller still verifies the returned generation.
    const requestId = ++nextRequestId;
    const promise = fetchJSON(path, { ...options, requestId }).finally(() => {
      requests.delete(key);
      if (requests.size === 0) inFlightRequests.delete(fetchImpl);
    });
    requests.set(key, { requestId, promise });
    return promise;
  }

  async function fetchAreaListJson(options = {}) {
    return fetchJSON("areaList.json", options);
  }

  async function fetchLatestRoundJson(options = {}) {
    return fetchJSON("latest_round.json", options);
  }

  async function fetchLatestUpdateJson(options = {}) {
    return fetchSharedJSON("latest_update.json", options);
  }

  async function fetchHistoricalMatchupDistributionJson(options = {}) {
    return fetchJSON("historical_matchup_distribution.json", options);
  }

  async function fetchScoringConfigJson(options = {}) {
    return fetchJSON("scoring_config.json", options);
  }

  async function fetchUpdateWatchConfigJson(options = {}) {
    return fetchJSON("update_watch_config.json", options);
  }

  async function fetchRoundDataJson(options = {}) {
    return fetchSharedJSON("ranking_data.json", options);
  }

  return {
    PRODUCTION_BASE_URL,
    DEFAULT_TIMEOUTS,
    MAX_RETRY,
    getDefaultBaseUrl,
    getTimeoutForPath,
    decodeRankingData,
    fetchJSON,
    fetchAreaListJson,
    fetchLatestRoundJson,
    fetchLatestUpdateJson,
    fetchHistoricalMatchupDistributionJson,
    fetchScoringConfigJson,
    fetchUpdateWatchConfigJson,
    fetchRoundDataJson
  };
});
