/**
 * CogniCare - voice.js
 * Adds a "Listen" button that reads the current screen aloud.
 *
 * Voice source, per sentence (audio/manifest.json, made by
 * tools/generate-audio.mjs):
 *   1. an exact recording of the sentence
 *   2. a template match, e.g. "Accuracy: {n}%" -> recording of "Accuracy"
 *      + number clips + "percent"
 *   3. otherwise the browser's own speech (Web Speech API) as a fallback
 *
 * What it reads:
 *   intro  : game title, the visible step, then "Please press the <button> button."
 *   play   : the prompt, the status line, and the visible action button
 *   result : the result lines and "Please press the <button> button."
 *   other  : the page heading and the first intro line
 *
 * Needs on the page: nothing. It adds its own button.
 * Language follows the app language.
 */
import { t, getLanguage, getSpeechLocale } from "./translations.js";

const synth = window.speechSynthesis;
const canPlayAudio = typeof Audio !== "undefined";

if (synth || canPlayAudio) {
  start();
}

// Must match normalise()/splitSentences() in tools/generate-audio.mjs
const normalise = (s) => (s || "").replace(/\s+/g, " ").trim();
const splitSentences = (s) =>
  normalise(s)
    .split(/(?<=[.!?])\s+/)
    .map(normalise)
    .filter(Boolean);

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function start() {
  const $ = (id) => document.getElementById(id);

  // ---------- Recordings (manifest) ----------
  let manifest = null;
  const compiled = {}; // lang -> [{ re, parts, weight }]

  async function loadManifest() {
    if (manifest) return manifest;
    try {
      const res = await fetch("audio/manifest.json");
      manifest = res.ok ? await res.json() : {};
    } catch {
      manifest = {};
    }
    return manifest;
  }
  const langKey = () => (getLanguage() === "en" ? "en" : "bm");

  function templatesFor(lang) {
    if (compiled[lang]) return compiled[lang];
    const list = (manifest?.templates?.[lang] || []).map((tpl) => {
      const source = tpl.parts
        .map((p) =>
          p.slot ? "(.+?)" : escapeRegex(p.orig).replace(/\s+/g, "\\s+")
        )
        .join("");
      const weight = tpl.parts.reduce((n, p) => n + (p.orig ? p.orig.length : 0), 0);
      return { re: new RegExp("^" + source + "$"), parts: tpl.parts, weight };
    });
    list.sort((a, b) => b.weight - a.weight); // the most specific template first
    compiled[lang] = list;
    return list;
  }

  // Number -> list of clips ("12" -> twelve, "2.4" -> two, point, four)
  function numberClips(value, lang) {
    const nums = manifest?.num?.[lang] || {};
    const m = /^(\d+)(?:[.,](\d+))?$/.exec(value);
    if (!m) return null;
    const out = [];
    if (!nums[m[1]]) return null;          // above 100: let the browser read it
    out.push({ file: nums[m[1]] });
    if (m[2]) {
      if (!nums.point) return null;
      out.push({ file: nums.point });
      for (const d of m[2]) {
        if (!nums[d]) return null;
        out.push({ file: nums[d] });
      }
    }
    return out;
  }

  // One sentence -> list of clips: { file } (recording) or { text } (browser voice)
  function clipsFor(sentence, lang) {
    const exact = manifest?.[lang]?.[sentence];
    if (exact) return [{ file: exact }];

    for (const tpl of templatesFor(lang)) {
      const m = tpl.re.exec(sentence);
      if (!m) continue;
      const clips = [];
      let slotIndex = 1;
      for (const p of tpl.parts) {
        if (p.slot) {
          const value = normalise(m[slotIndex++]);
          if (p.skip) continue;                       // e.g. the user's name
          const nums = numberClips(value, lang);
          if (nums) clips.push(...nums);
          else if (manifest?.[lang]?.[value]) clips.push({ file: manifest[lang][value] });
          else clips.push({ text: value });
        } else if (p.file) {
          clips.push({ file: p.file });
        }
      }
      return clips;
    }
    return [{ text: sentence }];
  }

  // ---------- Reading the screen ----------
  const isShown = (el) => !!el && !el.closest("[hidden]");
  const textOf = (el) => normalise(el?.textContent);
  const pressPhrase = (btn) =>
    btn && isShown(btn) && textOf(btn) ? t("voicePress", { button: textOf(btn) }) : "";

  // Returns a list of text parts (each part is split into sentences later)
  function collectParts() {
    const parts = [];
    const intro = $("intro");
    const play = $("play");
    const result = $("result");

    if (isShown(intro)) {
      parts.push(textOf(intro.querySelector("h1")));
        intro.querySelectorAll("[data-step]").forEach((el) => {
        if (!isShown(el)) return;
        if (el.id === "example") {
          parts.push(textOf(el.querySelector("p")));
          return;
        }
        // Read each heading / paragraph / list item as its own part,
        // so every sentence matches its recording
        const blocks = [...el.querySelectorAll("h1,h2,h3,h4,p,li")].filter(
          (b) => !b.querySelector("h1,h2,h3,h4,p,li") && isShown(b)
        );
        if (blocks.length) blocks.forEach((b) => parts.push(textOf(b)));
        else parts.push(textOf(el));
      });
      parts.push(pressPhrase($("next-btn")) || pressPhrase($("start-btn")));
    } else if (isShown(play)) {
      parts.push(textOf($("prompt")));
      parts.push(textOf($("status")));
      parts.push(pressPhrase(play.querySelector("button.btn")));
    } else if (isShown(result)) {
      parts.push(textOf(result.querySelector("h1")));
      result.querySelectorAll("li").forEach((li) => parts.push(textOf(li)));
      parts.push(textOf($("res-level")));
      parts.push(pressPhrase($("again-btn")));
    } else {
      parts.push(textOf(document.querySelector("main h1")));
      parts.push(textOf(document.querySelector("main .hero p")));
    }
    return parts.filter(Boolean);
  }

  // ---------- Speaking ----------
  let token = 0;          // changes on every stop/start, to cancel a running read
  let current = null;     // the Audio element playing now
  let busy = false;

  function pickVoice(locale) {
    if (!synth) return null;
    const voices = synth.getVoices();
    const lang = locale.toLowerCase();
    const short = lang.slice(0, 2);
    return (
      voices.find((v) => v.lang.toLowerCase().replace("_", "-") === lang) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(short)) ||
      null
    );
  }

  function playFile(src, myToken) {
    return new Promise((resolve, reject) => {
      const audio = new Audio(src);
      current = audio;
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("audio error"));
      audio.play().catch(reject);
    }).finally(() => {
      if (current && myToken === token) current = null;
    });
  }

  function speakWithBrowser(text, myToken) {
    return new Promise((resolve) => {
      if (!synth || myToken !== token) return resolve();
      const locale = getSpeechLocale();
      const voice = pickVoice(locale);
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = locale;
      if (voice) utter.voice = voice;
      utter.rate = 0.85;
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      synth.speak(utter);
    });
  }

  async function speakAll(parts) {
    stop();
    const myToken = ++token;
    await loadManifest();
    const lang = langKey();
    const sentences = parts.flatMap(splitSentences);
    if (!sentences.length) return;

    busy = true;
    refreshButton();
    for (const sentence of sentences) {
      for (const clip of clipsFor(sentence, lang)) {
        if (myToken !== token) return;
        if (clip.file) {
          try {
            await playFile(`audio/${lang}/${clip.file}`, myToken);
            continue;
          } catch {
            // recording missing or blocked: fall back to browser speech
          }
        }
        if (myToken !== token) return;
        await speakWithBrowser(clip.text || sentence, myToken);
      }
    }
    if (myToken === token) {
      busy = false;
      refreshButton();
    }
  }

  function stop() {
    token++;
    if (current) {
      current.pause();
      current = null;
    }
    if (synth) synth.cancel();
    busy = false;
    refreshButton();
  }

  // ---------- The button ----------
  const style = document.createElement("style");
  style.textContent = `
    .voice-btn {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 50;
      min-height: 56px;
      padding: 12px 22px;
      font: inherit;
      font-weight: 700;
      font-size: 1.1rem;
      color: #fff;
      background: #0b3d6b;
      border: 3px solid #fff;
      border-radius: 999px;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
      cursor: pointer;
    }
    .voice-btn:focus-visible { outline: 4px solid #000; outline-offset: 3px; }
  `;
  document.head.appendChild(style);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "voice-btn";
  document.body.appendChild(button);

  function refreshButton() {
    const label = busy ? t("voiceStop") : t("voiceListen");
    button.textContent = `${busy ? "\u23F9" : "\uD83D\uDD0A"} ${label}`;
    button.setAttribute("aria-label", label);
  }

  button.addEventListener("click", () => {
    if (busy) stop();
    else speakAll(collectParts());
  });

  // Stop talking and re-label when the language changes or the page closes
  window.addEventListener("languagechange", stop);
  window.addEventListener("pagehide", stop);
  synth?.addEventListener?.("voiceschanged", refreshButton);

  refreshButton();
}