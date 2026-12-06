/**
 * CogniCare - server/services/recommendService.js
 * Rule-based recommender (an expert system, not machine learning).
 * It reads a user's past sessions and returns:
 *   - one suggestion for today (a game + a reason KEY, translated in the browser)
 *   - a summary of each game (level, progress to the next level, trend)
 * Everything is a suggestion only, never medical advice.
 *
 * Rules, in order (the first one that applies wins):
 *   R1  no sessions yet        -> the category chosen at sign-up (or Card Pairs)
 *   R2  last session < 50%     -> a different game (the least played one)
 *   R3  a game is 2 of 3 good  -> that game ("one more good session to level up")
 *   R4  3+ days without play   -> the most played game ("start gently")
 *   R5  otherwise              -> the game played least in the last 10 sessions
 *
 * Levels use the same rule as the games: up after 3 sessions >= 80% at the
 * same level, down when the last session is < 50%.
 */
import { query, queryOne } from "../db.js";

// ---------- Settings ----------
export const GAMES = [
  { game: "Card Pairs",      category: "memory",    levels: 5, page: "pairs.html", nameKey: "gameCardPairs", categoryKey: "catMemory" },
  { game: "Find the Target", category: "attention", levels: 5, page: "find.html",  nameKey: "gameFindTarget", categoryKey: "catAttention" },
  { game: "Quick Tap",       category: "speed",     levels: 5, page: "tap.html",   nameKey: "gameQuickTap",   categoryKey: "catSpeed" },
];

const GOOD = 80;          // % accuracy that counts as a good session
const BAD = 50;           // % accuracy that counts as a hard session
const NEEDED = 3;         // good sessions in a row to go up
const TREND_DELTA = 5;    // % points that count as better / worse
const DAYS_AWAY = 3;      // days without play before a gentle restart
const RECENT = 10;        // how many recent sessions are used for balance

// ---------- Small helpers ----------
const avg = (nums) => (nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : null);
const round = (n) => (n === null ? null : Math.round(n));

function daysSince(date) {
  if (!date) return null;
  const ms = Date.now() - new Date(date).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}

/** Level to play next. sessions = newest first (level_order + accuracy). */
function decideLevel(sessions, maxLevel) {
  if (sessions.length === 0) return 1;
  const current = sessions[0].level;
  if (sessions[0].accuracy < BAD) return Math.max(1, current - 1);

  const atLevel = sessions.filter((s) => s.level === current).slice(0, NEEDED);
  const threeGood = atLevel.length === NEEDED && atLevel.every((s) => s.accuracy >= GOOD);
  return threeGood ? Math.min(maxLevel, current + 1) : current;
}

/** How many good sessions (0..3) are already done at the level being played. */
function goodStreak(sessions, level) {
  // "level" is the level to be played next. If it just changed, the count starts again at 0.
  if (sessions.length === 0 || sessions[0].level !== level) return 0;
  let n = 0;
  for (const s of sessions) {
    if (s.level !== level || s.accuracy < GOOD) break;
    n++;
    if (n === NEEDED) break;
  }
  return n;
}

/** "starting" | "improving" | "steady" | "declining" */
function trendOf(sessions) {
  if (sessions.length < NEEDED) return "starting";
  const recent = avg(sessions.slice(0, 3).map((s) => s.accuracy));
  const before = sessions.slice(3, 6).map((s) => s.accuracy);
  if (before.length === 0) return "steady";
  const diff = recent - avg(before);
  if (diff >= TREND_DELTA) return "improving";
  if (diff <= -TREND_DELTA) return "declining";
  return "steady";
}

// ---------- Main function ----------
export async function getRecommendation(userId) {
  const names = GAMES.map((g) => g.game);
  const marks = names.map(() => "?").join(", ");

  // Newest first. session_id grows with time, so it is a safe order.
  const rows = await query(
    `SELECT session_id, game_type, level_order, accuracy_pct, avg_response_ms, played_at
       FROM v_session_details
      WHERE user_id = ? AND game_type IN (${marks})
      ORDER BY session_id DESC
      LIMIT 300`,
    [userId, ...names]
  );

  const user = await queryOne("SELECT focus_area FROM users WHERE user_id = ?", [userId]);
  const focusArea = user?.focus_area ?? null;

  // Only sessions that have an accuracy can be judged
  const all = rows
    .filter((r) => r.accuracy_pct !== null && r.accuracy_pct !== undefined)
    .map((r) => ({
      game: r.game_type,
      level: Number(r.level_order),
      accuracy: Number(r.accuracy_pct),
      responseMs: r.avg_response_ms === null ? null : Number(r.avg_response_ms),
      playedAt: r.played_at,
    }));

  // ----- Summary for each game -----
  const games = GAMES.map((g) => {
    const mine = all.filter((s) => s.game === g.game); // newest first
    const last3 = mine.slice(0, 3);
    const resp = last3.map((s) => s.responseMs).filter((x) => x !== null);
    return {
      game: g.game,
      page: g.page,
      nameKey: g.nameKey,
      category: g.category,
      categoryKey: g.categoryKey,
      sessionsCount: mine.length,
      levelOrder: decideLevel(mine, g.levels),
      levelCount: g.levels,
      goodStreak: goodStreak(mine, decideLevel(mine, g.levels)),
      trend: trendOf(mine),
      accuracyLast3: round(avg(last3.map((s) => s.accuracy))),
      avgResponseMsLast3: round(avg(resp)),
      daysSincePlayed: daysSince(mine[0]?.playedAt),
    };
  });

  const pickGame = (name) => games.find((g) => g.game === name);
  const result = (g, rule, reasonKey) => ({
    game: g.game, page: g.page, nameKey: g.nameKey, categoryKey: g.categoryKey, rule, reasonKey,
  });

  const totalSessions = all.length;
  const daysSinceLast = daysSince(all[0]?.playedAt);
  let recommendation;

  // R1: new user, nothing to judge yet
  if (totalSessions === 0) {
    const chosen = GAMES.find((g) => g.category === focusArea);
    recommendation = chosen
      ? result(pickGame(chosen.game), "R1", "recReasonFocus")
      : result(pickGame("Card Pairs"), "R1", "recReasonStart");
  }
  // R2: the last session was hard -> suggest a different game, the least played
  else if (all[0].accuracy < BAD) {
    const others = games
      .filter((g) => g.game !== all[0].game)
      .sort((a, b) => a.sessionsCount - b.sessionsCount);
    recommendation = result(others[0], "R2", "recReasonEasier");
  }
  // R3: one more good session to level up
  else {
    const near = games.find((g) => g.goodStreak === NEEDED - 1 && g.levelOrder < g.levelCount);
    if (near) {
      recommendation = result(near, "R3", "recReasonNearLevelUp");
    }
    // R4: a few days away -> gentle restart with the favourite game
    else if (daysSinceLast !== null && daysSinceLast >= DAYS_AWAY) {
      const favourite = [...games].sort((a, b) => b.sessionsCount - a.sessionsCount)[0];
      recommendation = result(favourite, "R4", "recReasonComeback");
    }
    // R5: balance - the game played least among the recent sessions
    else {
      const recent = all.slice(0, RECENT);
      const count = (name) => recent.filter((s) => s.game === name).length;
      const least = [...games].sort((a, b) => {
        const diff = count(a.game) - count(b.game);
        if (diff !== 0) return diff;
        // tie: the one played longest ago comes first
        return (b.daysSincePlayed ?? 9999) - (a.daysSincePlayed ?? 9999);
      })[0];
      recommendation = result(least, "R5", "recReasonBalance");
    }
  }

  return {
    recommendation,
    games,
    totals: { sessions: totalSessions, daysSinceLast },
    focusArea,
    disclaimerKey: "disclaimerShort",
  };
}