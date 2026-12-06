/**
 * ============================================================
 * CogniCare - server/routes/me.js
 * ------------------------------------------------------------
 * "ME" ROUTES: things the logged-in user does to their OWN account.
 *
 *   GET   /api/me           the current user (includes disclaimerAcceptedAt, focusArea)
 *   PATCH /api/me           change own profile / display settings
 *                           body (any of): { name, age, languagePreference,
 *                                            fontSize, highContrastMode }
 *   PUT   /api/me/consent   accept the disclaimer (mandatory for new users)
 *   PUT   /api/me/focus     choose the starting category
 *                           body: { "focusArea": "memory" | "attention" | "speed" | null }
 *
 * The user is ALWAYS the one in the token (req.user). The browser
 * cannot say "change user 7", so nobody can change someone else.
 *
 * Answers:  { user } or { ok: true }
 * Errors :  { error, key }   (same shape as sessions.js)
 * ============================================================
 */

import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { acceptDisclaimer, setFocusArea } from "../services/userService.js";
import { execute, friendlyDbError } from "../db.js";

const router = Router();

const VALID_LANGS = ["bm", "en"];
const VALID_FONT_SIZES = ["small", "medium", "large", "extra-large"];

function fail(res, status, error, key = "errGeneric") {
  return res.status(status).json({ error, key });
}

/** Turn an error from the service layer into an HTTP answer. */
function sendError(res, err) {
  if (err.status === 400) return fail(res, 400, err.message);
  const { status, message } = friendlyDbError(err);
  return fail(res, status, message);
}

// ------------------------------------------------------------
// GET /api/me
// ------------------------------------------------------------
router.get("/", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ------------------------------------------------------------
// PATCH /api/me   - change own profile and display settings
// Only these fields are allowed; anything else is ignored.
// ------------------------------------------------------------
router.patch("/", requireAuth, async (req, res) => {
  const body = req.body ?? {};
  const columns = [];   // e.g. "name = ?"
  const values = [];    // the matching values, in the same order

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length === 0 || name.length > 100) {
      return fail(res, 400, "Name must be 1 to 100 characters.");
    }
    columns.push("name = ?");
    values.push(name);
  }

  if (body.age !== undefined) {
    const age = Number(body.age);
    if (!Number.isInteger(age) || age < 1 || age > 120) {
      return fail(res, 400, "Age must be a whole number from 1 to 120.");
    }
    columns.push("age = ?");
    values.push(age);
  }

  if (body.languagePreference !== undefined) {
    if (!VALID_LANGS.includes(body.languagePreference)) {
      return fail(res, 400, "Invalid language.");
    }
    columns.push("language_pref = ?");
    values.push(body.languagePreference);
  }

  if (body.fontSize !== undefined) {
    if (!VALID_FONT_SIZES.includes(body.fontSize)) {
      return fail(res, 400, "Invalid font size.");
    }
    columns.push("font_size = ?");
    values.push(body.fontSize);
  }

  if (body.highContrastMode !== undefined) {
    columns.push("high_contrast = ?");
    values.push(body.highContrastMode ? 1 : 0);
  }

  if (columns.length === 0) {
    return fail(res, 400, "Nothing to update.");
  }

  try {
    await execute(
      `UPDATE users SET ${columns.join(", ")} WHERE user_id = ?`,
      [...values, req.user.userId]
    );
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// PUT /api/me/consent
// ------------------------------------------------------------
router.put("/consent", requireAuth, async (req, res) => {
  try {
    res.json({ user: await acceptDisclaimer(req.user.userId) });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// PUT /api/me/focus
// ------------------------------------------------------------
router.put("/focus", requireAuth, async (req, res) => {
  const body = req.body ?? {};
  // The field must be present. null is allowed ("not sure").
  if (!Object.prototype.hasOwnProperty.call(body, "focusArea")) {
    return fail(res, 400, "focusArea is required (use null if the user is not sure).");
  }
  try {
    res.json({ user: await setFocusArea(req.user.userId, body.focusArea) });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;