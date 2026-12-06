/**
 * CogniCare - settings.js   (new interface)
 * FR004 (update profile), FR007 (caregiver links an elderly user),
 * FR008 (language), FR009 (text size), FR010 (high contrast).
 *
 * Who sees what:
 *   elderly   : profile + language + text size + high contrast + bottom tab bar
 *   caregiver : profile + language + high contrast + link elderly users
 *   admin     : profile + language + high contrast
 */
import { t, setLanguage, getLanguage, roleLabel } from "./translations.js";
import { requireAuth, applyUserPreferences, applyDisplayPreferences } from "./auth.js";
import * as api from "./firebase-config.js";

// ---------- Small helpers ----------
const $ = (id) => document.getElementById(id);

/** Show a message in a box (class names come from css/app.css). */
function showMessage(box, text, type = "error") {
  box.className = `alert alert-${type}`;
  box.textContent = text;
  box.hidden = false;
}
function clearMessage(box) {
  box.hidden = true;
  box.textContent = "";
}
function setInvalid(input, invalid) {
  if (invalid) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}
function looksLikeEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

// ---------- Start ----------
async function init() {
  await requireAuth(["elderly", "caregiver", "admin"]);
  const profile = await api.getCurrentUserProfile();
  if (!profile) return;
  const userId = profile.userId ?? profile.id ?? profile.uid;

  const form = $("settings-form");
  const box = $("form-message");
  const contrastBox = $("contrast");

  const isElderly = profile.role === "elderly";
  const isCaregiver = profile.role === "caregiver";

  // ---- Fill the form with the saved profile ----
  $("name").value = profile.name || "";
  $("age").value = profile.age || "";
  $("email").value = profile.email || "";
  form.querySelector(`input[name="language"][value="${getLanguage()}"]`).checked = true;
  contrastBox.checked = Boolean(profile.highContrastMode);
  const savedFont = profile.fontSize || "large";
  const fontRadio = form.querySelector(`input[name="fontSize"][value="${savedFont}"]`);
  if (fontRadio) fontRadio.checked = true;

  // ---- Show only what this role may use ----
  $("font-section").hidden = !isElderly;    // FR009: elderly only
  $("link-section").hidden = !isCaregiver;  // FR007: caregiver only
  $("tabbar").hidden = !isElderly;          // the tab bar is for elderly users

  // Texts that depend on the language / state
  function refreshDynamicText() {
    $("role").value = roleLabel(profile.role);
    $("contrast-state").textContent = `${t("highContrastMode")}: ${contrastBox.checked ? t("on") : t("off")}`;
    const created = api.toDate(profile.createdAt);
    $("member-since").textContent = created
      ? created.toLocaleDateString(getLanguage() === "bm" ? "ms-MY" : "en-GB",
          { year: "numeric", month: "long", day: "numeric" })
      : "-";
  }
  refreshDynamicText();

  // ---- Live preview: the page changes AS the choice is made ----
  function selectedFont() {
    return form.querySelector('input[name="fontSize"]:checked')?.value || savedFont;
  }
  function previewDisplay() {
    applyDisplayPreferences(isElderly ? selectedFont() : profile.fontSize, contrastBox.checked);
    refreshDynamicText();
  }
  form.querySelectorAll('input[name="fontSize"]').forEach((r) => r.addEventListener("change", previewDisplay));
  contrastBox.addEventListener("change", previewDisplay);
  form.querySelectorAll('input[name="language"]').forEach((r) =>
    r.addEventListener("change", () => setLanguage(r.value)) // also redraws the texts
  );

  // ---- Save (FR004, FR008, FR009, FR010) ----
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearMessage(box);
    setInvalid($("name"), false);
    setInvalid($("age"), false);

    const name = $("name").value.trim();
    const age = Number($("age").value);

    if (!name) {
      setInvalid($("name"), true);
      showMessage(box, t("fieldRequired"));
      $("name").focus();
      return;
    }
    if (!Number.isInteger(age) || age < 1 || age > 120) {
      setInvalid($("age"), true);
      showMessage(box, t("ageRange"));
      $("age").focus();
      return;
    }

    const changes = {
      name,
      age,
      languagePreference: form.querySelector('input[name="language"]:checked').value,
      highContrastMode: contrastBox.checked,
    };
    if (isElderly) changes.fontSize = selectedFont();

    const saveBtn = $("save-btn");
    saveBtn.disabled = true;
    saveBtn.textContent = t("loading");
    try {
      await api.updateUserProfile(userId, changes);
      Object.assign(profile, changes);   // keep our copy up to date
      applyUserPreferences(profile);     // remember on this device too
      showMessage(box, t("profileUpdated"), "success");
      box.scrollIntoView({ block: "nearest" });
    } catch (err) {
      console.error("Could not save settings:", err);
      showMessage(box, t("errGeneric"));
    }
    saveBtn.disabled = false;
    saveBtn.textContent = t("save");
  });

  // ---- Log out ----
  document.querySelectorAll('[data-action="logout"]').forEach((btn) =>
    btn.addEventListener("click", async () => {
      try {
        await api.logoutUser();
      } finally {
        window.location.href = "welcome.html";
      }
    })
  );

  // ---- Caregiver: link / unlink elderly users (FR007) ----
  if (isCaregiver) initLinking(profile, userId);

  // Redraw things built by JavaScript when the language changes
  window.addEventListener("languagechange", () => {
    refreshDynamicText();
    if (isCaregiver) renderLinked(profile, userId);
  });
}

// ---------- Caregiver linking ----------
function initLinking(profile, userId) {
  const linkForm = $("link-form");
  const linkBox = $("link-message");
  const emailInput = $("elderly-email");

  renderLinked(profile, userId);

  linkForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearMessage(linkBox);
    const email = emailInput.value.trim();

    if (!looksLikeEmail(email)) {
      setInvalid(emailInput, true);
      showMessage(linkBox, t("errInvalidEmail"));
      emailInput.focus();
      return;
    }
    setInvalid(emailInput, false);

    const btn = $("link-btn");
    btn.disabled = true;
    try {
      const elderly = await api.linkElderlyUser(userId, email);
      profile.linkedUsers = Array.from(new Set([...(profile.linkedUsers || []), elderly.userId]));
      emailInput.value = "";
      showMessage(linkBox, t("linkSuccess", { name: elderly.name }), "success");
      await renderLinked(profile, userId);
    } catch (err) {
      console.error("Link failed:", err);
      const notFound = String(err.message).startsWith("No elderly user");
      showMessage(linkBox, t(notFound ? "linkNotFound" : "errGeneric"));
    }
    btn.disabled = false;
  });
}

/** Draw the list of linked elderly users (name, email, Unlink button). */
async function renderLinked(profile, userId) {
  const list = $("linked-list");
  let users = [];
  try {
    users = await api.getLinkedUsers(userId);
  } catch (err) {
    console.error("Could not load linked users:", err);
    list.replaceChildren(Object.assign(document.createElement("li"), { textContent: t("errGeneric") }));
    return;
  }

  if (!users.length) {
    list.replaceChildren(Object.assign(document.createElement("li"), {
      className: "note",
      textContent: t("noLinkedUsers"),
    }));
    return;
  }

  list.replaceChildren(...users.map((user) => {
    const li = document.createElement("li");
    li.className = "panel stack";

    const who = document.createElement("p");
    const strong = document.createElement("strong");
    strong.textContent = user.name;
    who.append(strong, document.createElement("br"), document.createTextNode(user.email));

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.textContent = t("unlink");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await api.unlinkElderlyUser(userId, user.userId);
        profile.linkedUsers = (profile.linkedUsers || []).filter((id) => id !== user.userId);
        await renderLinked(profile, userId);
      } catch (err) {
        console.error("Unlink failed:", err);
        showMessage($("link-message"), t("errGeneric"));
        btn.disabled = false;
      }
    });

    li.append(who, btn);
    return li;
  }));
}

init().catch((err) => {
  console.error("Settings failed:", err);
  const box = document.getElementById("form-message");
  box.className = "alert alert-error";
  box.textContent = "Settings error: " + (err?.message || err);
  box.hidden = false;
});