/**
 * ============================================================
 * CogniCare - server/routes/recommend.js
 * ------------------------------------------------------------
 * RECOMMENDATION ROUTE: today's suggestion + a summary of each game
 * for the logged-in user. Rule-based (see services/recommendService.js).
 *
 *   GET /api/recommend
 *
 * The user is ALWAYS the one in the token (req.user), so nobody can
 * ask for another person's data.
 *
 * Answer :  { recommendation, games, totals, focusArea, disclaimerKey }
 * Errors :  { error, key }   (same shape as sessions.js)
 *
 * Everything is a SUGGESTION only. The browser translates the "...Key"
 * values (nameKey, reasonKey, disclaimerKey) so BM and EN both work.
 * ============================================================
 */

import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { getRecommendation } from "../services/recommendService.js";
import { friendlyDbError } from "../db.js";

const router = Router();

function fail(res, status, error, key = "errGeneric") {
  return res.status(status).json({ error, key });
}

// ------------------------------------------------------------
// GET /api/recommend
// ------------------------------------------------------------
router.get("/", requireAuth, async (req, res) => {
  try {
    res.json(await getRecommendation(req.user.userId));
  } catch (err) {
    const { status, message } = friendlyDbError(err);
    fail(res, status, message);
  }
});

export default router;