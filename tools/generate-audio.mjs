// tools/generate-audio.mjs
// Menjana mp3 (suara Osman) untuk setiap ayat dalam translations.js,
// serta klip nombor dan serpihan untuk ayat yang ada {pemboleh ubah}.
// Cara guna (dari folder cognicare):  node tools/generate-audio.mjs
// Boleh dijalankan berulang kali: fail yang sudah ada dilangkau.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import path from "node:path";

const VOICES = {
  bm: "ms-MY-OsmanNeural",
  en: "en-US-GuyNeural", // suara Inggeris sementara, boleh ditukar nanti
};
const RATE = "-10%";
const CONCURRENCY = 3;
const SKIP_KEYS = /nback|match3|voice(Cmd|Command)|fontSize|role/i;
const SPOKEN_PERCENT = { bm: "peratus", en: "percent" };
const SPOKEN_POINT = { bm: "perpuluhan", en: "point" };
const SKIP_SLOTS = new Set(["name"]); // nama pengguna: tidak dibaca

// MESTI sama dengan normalise()/splitSentences() dalam js/voice.js
function normalise(s) {
  return s.replace(/\s+/g, " ").trim();
}
function splitSentences(s) {
  return normalise(s)
    .split(/(?<=[.!?])\s+/)
    .map(normalise)
    .filter(Boolean);
}
const fileFor = (lang, text) =>
  createHash("sha1").update(lang + "|" + text).digest("hex").slice(0, 12) + ".mp3";

function synth(voice, text, out) {
  return new Promise((resolve, reject) => {
    const p = spawn("edge-tts", [
      "--voice", voice, `--rate=${RATE}`, "--text", text, "--write-media", out,
    ]);
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error(err || "exit " + c))));
    p.on("error", reject);
  });
}

// Pecahkan ayat berpemboleh ubah kepada bahagian: teks tetap dan slot
function toTemplate(lang, sentence) {
  const parts = [];
  const re = /\{(\w+)\}/g;
  let last = 0, m;
  while ((m = re.exec(sentence))) {
    if (m.index > last) parts.push({ orig: sentence.slice(last, m.index) });
    parts.push({ slot: m[1] });
    last = m.index + m[0].length;
  }
  if (last < sentence.length) parts.push({ orig: sentence.slice(last) });

  for (const p of parts) {
    if (p.slot) continue;
    // apa yang sebenarnya disebut untuk teks tetap ini
    const spoken = p.orig
      .replace(/%/g, " " + SPOKEN_PERCENT[lang] + " ")
      .replace(/^[\s:,;]+|[\s:,;]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    p.spoken = /\p{L}/u.test(spoken) ? spoken : "";
  }
  return parts;
}

async function main() {
  const mod = await import(pathToFileURL(path.resolve("js/translations.js")).href);
  const all = mod.translations;

  const manifest = { bm: {}, en: {}, templates: { bm: [], en: [] }, num: { bm: {}, en: {} } };
  const jobs = [];            // { lang, text, out }
  const seenFiles = new Set();
  const addJob = (lang, text) => {
    const file = fileFor(lang, text);
    const out = path.join("audio", lang, file);
    if (!seenFiles.has(out)) {
      seenFiles.add(out);
      jobs.push({ lang, text, out });
    }
    return file;
  };

  for (const lang of ["bm", "en"]) {
    mkdirSync(path.join("audio", lang), { recursive: true });
    const seenTemplates = new Set();

    // 1) Ayat biasa dan templat
    for (const [key, value] of Object.entries(all[lang] || {})) {
      if (typeof value !== "string" || SKIP_KEYS.test(key)) continue;
      for (const sentence of splitSentences(value)) {
        if (sentence.length < 3) continue;
        if (/\{\w+\}/.test(sentence)) {
          if (seenTemplates.has(sentence)) continue;
          seenTemplates.add(sentence);
          const parts = toTemplate(lang, sentence).map((p) => {
            if (p.slot) return { slot: p.slot, skip: SKIP_SLOTS.has(p.slot) };
            return { orig: p.orig, file: p.spoken ? addJob(lang, p.spoken) : null };
          });
          manifest.templates[lang].push({ sentence, parts });
        } else if (!manifest[lang][sentence]) {
          manifest[lang][sentence] = addJob(lang, sentence);
        }
      }
    }

    // 2) Klip nombor 0..100 dan "titik perpuluhan"
    for (let n = 0; n <= 100; n++) {
      manifest.num[lang][String(n)] = addJob(lang, String(n));
    }
    manifest.num[lang]["point"] = addJob(lang, SPOKEN_POINT[lang]);
  }

  const todo = jobs.filter((j) => !existsSync(j.out));
  console.log(`Jumlah fail: ${jobs.length}, perlu dijana: ${todo.length}`);

  const failedFiles = new Set();
  let done = 0, failed = 0;
  async function worker() {
    while (todo.length) {
      const j = todo.shift();
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          await synth(VOICES[j.lang], j.text, j.out);
          ok = true;
        } catch (e) {
          if (attempt === 1) {
            console.error("GAGAL:", j.text, "-", String(e.message).slice(0, 100));
          }
        }
      }
      if (ok) {
        done++;
        if (done % 20 === 0) console.log(`  ${done} siap...`);
      } else {
        failed++;
        failedFiles.add(j.out);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  // Buang entri yang failnya gagal dijana
  for (const lang of ["bm", "en"]) {
    for (const [s, f] of Object.entries(manifest[lang])) {
      if (failedFiles.has(path.join("audio", lang, f))) delete manifest[lang][s];
    }
    for (const t of manifest.templates[lang]) {
      for (const p of t.parts) {
        if (p.file && failedFiles.has(path.join("audio", lang, p.file))) p.file = null;
      }
    }
  }

  writeFileSync("audio/manifest.json", JSON.stringify(manifest, null, 1));
  console.log(`Siap. Dijana: ${done}, gagal: ${failed}.`);
  console.log(
    `Ayat biasa: bm ${Object.keys(manifest.bm).length}, en ${Object.keys(manifest.en).length}. ` +
    `Templat: bm ${manifest.templates.bm.length}, en ${manifest.templates.en.length}.`
  );
}
main();