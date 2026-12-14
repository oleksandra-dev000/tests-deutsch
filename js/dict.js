// =========================================================
// dict.js — офлайн-словник: переклад німецького слова за натисканням
// =========================================================
// Дані: data/dict.json (створюється з data/dict-source.txt командою node build-dict.js).
// Словник містить основні форми слів. Інші форми (множина, відмінки, дієвідміни,
// дієприкметники) і складні слова (Fahrplan + Geschwindigkeit) розпізнаються тут.

/** Створює індекс «форма → записи» з даних dict.json */
export function buildIndex(data) {
  const map = new Map();
  for (const [de, ru, forms] of data.entries || []) {
    const entry = { de, ru };
    for (const f of forms) {
      const list = map.get(f);
      if (!list) map.set(f, [entry]);
      else if (!list.some((e) => e.de === de)) list.push(entry);
    }
  }
  return map;
}

/** Нормалізує слово для пошуку: малі літери, без крапок і дефісів на краях */
export function normalizeWord(word) {
  return String(word || "").normalize("NFC").toLocaleLowerCase("de")
    .replace(/^[-.]+|[-.]+$/g, "");
}

// Закінчення, які пробуємо відкинути (довші — першими)
const ENDINGS = ["sten", "ster", "stem", "ste", "est", "ern", "en", "em", "er", "es", "et", "st", "n", "e", "s", "t"];

/** Можливі основні форми для словоформи (без складних слів) */
function candidates(w, depth = 0) {
  const out = [w];
  for (const end of ENDINGS) {
    if (w.endsWith(end) && w.length - end.length >= 3) {
      const stem = w.slice(0, -end.length);
      out.push(stem, stem + "en", stem + "n", stem + "e");
      if (depth < 1) out.push(...candidates(stem, depth + 1));
    }
  }
  // Дієприкметник: (префікс)ge…t / ge…en → (префікс)…en   (angezeigt → anzeigen)
  for (let i = w.indexOf("ge"); i >= 0 && i <= 8; i = w.indexOf("ge", i + 1)) {
    const pre = w.slice(0, i);
    const rest = w.slice(i + 2);
    if (rest.length < 3) continue;
    for (const end of ["et", "t", "en", "n", "ene", "enen", "ener", "enes", "te", "ten", "tes", "ter", "tem"]) {
      if (rest.endsWith(end)) {
        const stem = rest.slice(0, -end.length);
        out.push(pre + stem + "en", pre + stem + "n");
      }
    }
  }
  // Інфінітив із «zu»: auszulegen → auslegen
  const zu = w.match(/^([a-zäöü]{2,8})zu([a-zäöüß]{3,})$/);
  if (zu) out.push(zu[1] + zu[2]);
  return out;
}

/** Пошук без розбиття на частини: точна форма або відома словоформа */
function lookupSimple(index, w) {
  for (const c of candidates(w)) {
    const found = index.get(c);
    if (found) return found;
  }
  return null;
}

/**
 * Шукає переклад слова.
 * Повертає { word, entries: [{de, ru}], parts: [{text, entries}] | null } або null.
 *  - entries — переклад самого слова (якщо знайдено),
 *  - parts — переклад частин складного слова (якщо цілого слова немає).
 */
export function lookup(index, word) {
  const w = normalizeWord(word);
  if (!w) return null;

  const direct = lookupSimple(index, w);
  if (direct) return { word, entries: direct, parts: null };

  // Слово з дефісом: ETCS-Fahrterlaubnis → ETCS + Fahrterlaubnis
  if (w.includes("-")) {
    const parts = w.split("-").filter(Boolean).map((p) => ({ text: p, entries: lookupSimple(index, p) || splitCompound(index, p) }));
    if (parts.some((p) => p.entries)) return { word, entries: null, parts };
  }

  // Складне слово: Fahrplangeschwindigkeit → Fahrplan + Geschwindigkeit
  const split = splitParts(index, w);
  if (split) return { word, entries: null, parts: split };
  return null;
}

/** Переклад складного слова за останньою частиною (для частин зі словами через дефіс) */
function splitCompound(index, w) {
  const parts = splitParts(index, w);
  return parts ? parts[parts.length - 1].entries : null;
}

/** Розбиває складне слово на дві частини, які є в словнику */
function splitParts(index, w, depth = 0) {
  for (let i = 3; i <= w.length - 4; i++) {
    const right = w.slice(i);
    const rightEntries = lookupSimple(index, right);
    if (!rightEntries) continue;
    const left = w.slice(0, i);
    // Сполучні елементи: Fahrzeug-s-gerät, Schranke-n-baum
    for (const l of [left, left.replace(/s$/, ""), left.replace(/n$/, ""), left.replace(/en$/, ""), left.replace(/es$/, "")]) {
      if (l.length < 2) continue;
      const leftEntries = lookupSimple(index, l);
      if (leftEntries) return [{ text: left, entries: leftEntries }, { text: right, entries: rightEntries }];
      if (depth < 1) {
        const leftParts = splitParts(index, l, depth + 1);
        if (leftParts) return [...leftParts, { text: right, entries: rightEntries }];
      }
    }
  }
  return null;
}
