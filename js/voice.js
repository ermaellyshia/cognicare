/**
 * CogniCare - voice.js
 * Adds a "Listen" button that reads the current screen aloud
 * (browser speech: Web Speech API, no audio files needed).
 *
 * What it reads:
 *   intro  : game title, the visible step, then "Please press the <button> button."
 *   play   : the prompt, the status line, and the visible action button
 *   result : the result lines and "Please press the <button> button."
 *   other  : the page heading and the first intro line
 *
 * Needs on the page: nothing. It adds its own button.
 * Language follows the app language (ms-MY / en-US).
 */
import { t, getSpeechLocale } from "./translations.js";

const synth = window.speechSynthesis;

if (synth) {
  start();
}

function start() {
  const $ = (id) => document.getElementById(id);

  // ---------- Reading the screen ----------
  const isShown = (el) => !!el && !el.closest("[hidden]");
  const textOf = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
  const pressPhrase = (btn) =>
    btn && isShown(btn) && textOf(btn) ? t("voicePress", { button: textOf(btn) }) : "";

  function collectText() {
    const parts = [];
    const intro = $("intro");
    const play = $("play");
    const result = $("result");

    if (isShown(intro)) {
      parts.push(textOf(intro.querySelector("h1")));
      intro.querySelectorAll("[data-step]").forEach((el) => {
        if (!isShown(el)) return;
        parts.push(el.id === "example" ? textOf(el.querySelector("p")) : textOf(el));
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
    return parts.filter(Boolean).join(" ");
  }

  // ---------- Speaking ----------
  function pickVoice(locale) {
    const voices = synth.getVoices();
    const lang = locale.toLowerCase();
    const short = lang.slice(0, 2);
    return (
      voices.find((v) => v.lang.toLowerCase().replace("_", "-") === lang) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(short)) ||
      null
    );
  }

  function speak(text) {
    synth.cancel();
    if (!text) return;
    const locale = getSpeechLocale();
    const voice = pickVoice(locale);
    // Read sentence by sentence (long texts can be cut off in some browsers)
    const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
    sentences.forEach((sentence, i) => {
      const utter = new SpeechSynthesisUtterance(sentence.trim());
      utter.lang = locale;
      if (voice) utter.voice = voice;
      utter.rate = 0.85;                     // a little slower for easy listening
      if (i === sentences.length - 1) utter.onend = refreshButton;
      utter.onerror = refreshButton;
      synth.speak(utter);
    });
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
    const speaking = synth.speaking || synth.pending;
    const label = speaking ? t("voiceStop") : t("voiceListen");
    button.textContent = `${speaking ? "\u23F9" : "\uD83D\uDD0A"} ${label}`;
    button.setAttribute("aria-label", label);
  }

  button.addEventListener("click", () => {
    if (synth.speaking || synth.pending) {
      synth.cancel();
      refreshButton();
    } else {
      speak(collectText());
    }
  });

  // Stop talking and re-label when the language changes or the page closes
  window.addEventListener("languagechange", () => {
    synth.cancel();
    refreshButton();
  });
  window.addEventListener("pagehide", () => synth.cancel());
  synth.addEventListener?.("voiceschanged", refreshButton);

  refreshButton();
}