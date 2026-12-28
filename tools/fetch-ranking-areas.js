"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const AREA_COUNT = 63;
const CONCURRENCY = 20;
const INTERVAL_MS = 30_000;
const DEADLINE_MS = 300_000;
const REQUEST_TIMEOUT_MS = 20_000;
const QUARTER_HOUR_MS = 15 * 60_000;
const JST_OFFSET_MS = 9 * 60 * 60_000;

function parseCalcDate(value) {
  const match = typeof value === "string" &&
    /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return NaN;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day || date.getUTCHours() !== hour ||
      date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) {
    return NaN;
  }
  return time - JST_OFFSET_MS;
}

function expectedGeneration(startedAt) {
  return Math.floor(startedAt / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
}

async function fetchArea(round, area, timeoutMs) {
  const url = `https://initiald.sega.jp/inidac/json/ranking/v1/roundPoint/rp_round-${round}_area-${area}.json?t=${Date.now()}`;
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function fetchRankingAreas(round, options = {}) {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error("latestRound must be a positive integer");
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const getArea = options.fetchArea ?? fetchArea;
  const log = options.log ?? console.log;
  const startedAt = now();
  const deadline = startedAt + DEADLINE_MS;
  const expected = expectedGeneration(startedAt);
  let attempt = 0;
  let lastFailures = [];

  while (now() < deadline) {
    const attemptStartedAt = now();
    const results = new Array(AREA_COUNT);
    let nextArea = 0;
    attempt++;

    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (nextArea < AREA_COUNT) {
        const area = nextArea++;
        const remainingMs = deadline - now();
        if (remainingMs <= 0) {
          results[area] = { area, error: "deadline exceeded" };
          continue;
        }
        try {
          const json = await getArea(round, area, Math.min(REQUEST_TIMEOUT_MS, remainingMs));
          const generatedAt = parseCalcDate(json?.calcDate);
          if (!Number.isFinite(generatedAt) || !Array.isArray(json?.records)) {
            throw new Error("invalid calcDate or records");
          }
          if (generatedAt < expected) {
            throw new Error(`old calcDate ${json.calcDate}`);
          }
          results[area] = { area, json };
        } catch (error) {
          results[area] = { area, error: error.message };
        }
      }
    }));

    lastFailures = results.filter(result => result.error);
    if (!lastFailures.length) {
      if (now() > deadline) {
        throw new Error("Latest ranking data arrived after the 5-minute deadline; existing published data was not changed.");
      }
      log(`All ${AREA_COUNT} areas are current (attempt ${attempt}).`);
      return results.map(result => result.json);
    }

    log(`Attempt ${attempt}: ${lastFailures.length} areas unavailable or outdated: ` +
      lastFailures.map(result => `${result.area} (${result.error})`).join(", "));
    const wait = Math.min(Math.max(0, attemptStartedAt + INTERVAL_MS - now()), deadline - now());
    if (wait > 0) await sleep(wait);
  }

  throw new Error(`Latest ranking data unavailable after ${attempt} attempts within 5 minutes; ` +
    `${lastFailures.length} areas failed. Existing published data was not changed.`);
}

async function main() {
  const round = Number(process.env.ROUND);
  const areas = await fetchRankingAreas(round);
  await fs.mkdir("tmp", { recursive: true });
  await Promise.all(areas.map((json, area) =>
    fs.writeFile(path.join("tmp", `area-${area}.json`), JSON.stringify(json))
  ));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { expectedGeneration, fetchRankingAreas, parseCalcDate };
