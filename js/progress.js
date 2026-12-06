/**
 * CogniCare - progress.js   (Progress / "Kemajuan")
 * Reads GET /api/recommend (through getRecommendation() in firebase-config.js)
 * and draws:
 *   - today's suggestion (game + the reason "why" + a Play button)
 *   - one card for each game: trend, level, good sessions toward the next level
 * The server sends KEYS (nameKey, reasonKey, ...). t() turns them into BM or EN,
 * so the page is redrawn when the language changes.
 * Everything is a suggestion only; the short disclaimer is on the page.
 */
import { t, applyTranslations } from "./translations.js";
import { requireAuth } from "./auth.js";
import * as api from "./firebase-config.js";

// ---------- Page elements ----------
const $ = (id) => document.getElementById(id);
const el = {
  formMessage: $("form-message"),
  recGame: $("rec-game"),
  recReason: $("rec-reason"),
  recPlay: $("rec-play"),
  gamesList: $("games-list"),
};

const TREND_KEY = {
  improving: "statusImproving",
  steady: "statusSteady",
  declining: "statusDeclining",
  starting: "statusStarting",
};

let data = null; // last answer from the server

// ---------- Small helper to build elements safely (text only, no HTML) ----------
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError() {
  el.formMessage.className = "alert alert-error";
  el.formMessage.textContent = t("errGeneric");
  el.formMessage.hidden = false;
}

// ---------- Today's suggestion ----------
function renderRecommendation() {
  const rec = data.recommendation;
  el.recGame.textContent = `${t(rec.nameKey)} (${t(rec.categoryKey)})`;
  el.recReason.textContent = t(rec.reasonKey);
  el.recPlay.href = rec.page;
}

// ---------- One card for each game ----------
function levelBar(g) {
  const label = t("levelOf", { n: g.levelOrder, total: g.levelCount });
  const bar = make("div", "level-bar");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", label);
  for (let i = 1; i <= g.levelCount; i++) {
    bar.appendChild(make("span", i <= g.levelOrder ? "level-seg is-done" : "level-seg"));
  }
  return { label, bar };
}

function goodDots(g) {
  const label = t("progressGoodSessions", { n: g.goodStreak });
  const dots = make("div", "dots");
  dots.setAttribute("role", "img");
  dots.setAttribute("aria-label", label);
  for (let i = 0; i < 3; i++) {
    dots.appendChild(make("span", i < g.goodStreak ? "dot is-on" : "dot"));
  }
  return { label, dots };
}

function playedText(g) {
  if (g.daysSincePlayed === null) return t("progressNever");
  if (g.daysSincePlayed === 0) return t("progressPlayedToday");
  return t("progressPlayedDaysAgo", { n: g.daysSincePlayed });
}

function gameCard(g) {
  const card = make("article", "panel game-card");
  card.appendChild(make("h3", "game-card-title", t(g.nameKey)));
  card.appendChild(make("p", "game-card-cat", t(g.categoryKey)));

  // Trend: an arrow and words (never colour only)
  card.appendChild(make("span", `trend trend-${g.trend}`, t(TREND_KEY[g.trend])));

  // Level: text + 5-segment bar
  const lv = levelBar(g);
  card.appendChild(make("p", "", lv.label));
  card.appendChild(lv.bar);

  // Good sessions toward the next level (or "highest level reached")
  if (g.levelOrder >= g.levelCount) {
    card.appendChild(make("p", "", t("progressMaxLevel")));
  } else {
    const gd = goodDots(g);
    card.appendChild(gd.dots);
    card.appendChild(make("p", "note", gd.label));
  }

  // Numbers (only when the game has been played)
  if (g.sessionsCount === 0) {
    card.appendChild(make("p", "note", t("progressNever")));
  } else {
    card.appendChild(make("p", "note", t("progressSessions", { n: g.sessionsCount })));
    if (g.accuracyLast3 !== null) {
      card.appendChild(make("p", "note", t("accuracyPct", { n: g.accuracyLast3 })));
    }
    if (g.avgResponseMsLast3 !== null) {
      card.appendChild(make("p", "note", t("progressReaction", { n: (g.avgResponseMsLast3 / 1000).toFixed(1) })));
    }
    card.appendChild(make("p", "note", playedText(g)));
  }

  const play = make("a", "btn btn-secondary", t("recPlayNow"));
  play.href = g.page;
  card.appendChild(play);
  return card;
}

function renderGames() {
  el.gamesList.replaceChildren(...data.games.map(gameCard));
}

function render() {
  if (!data) return;
  renderRecommendation();
  renderGames();
}

// ---------- Start ----------
async function init() {
  await requireAuth(["elderly"]);
  applyTranslations();

  try {
    data = await api.getRecommendation();
    render();
  } catch {
    showError();
  }

  window.addEventListener("languagechange", () => {
    el.formMessage.hidden = true;
    render();
  });
}

init();