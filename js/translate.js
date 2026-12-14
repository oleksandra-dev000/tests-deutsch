// =========================================================
// translate.js — переклад німецького слова за натисканням + «Мій словник»
// =========================================================
// Як це працює:
//  • Натискання на будь-яке німецьке слово в тексті → знизу з'являється віконце з перекладом.
//  • Кнопки-варіанти відповіді (тест, поєднання) при натисканні відповідають, тому для них
//    є «режим перекладу» (кнопка 🔤 над вправою): поки він увімкнений, натискання
//    показує переклад, а не відповідає.
//  • ⭐ — додати слово в «Мій словник» (це звичайна картка слова з темою «Мій словник»,
//    тож для неї працюють усі режими слів, повторення, прогрес, експорт/імпорт).
//  • «Виправити переклад» / «Додати переклад» — власні переклади зберігаються
//    в localStorage (storage.getUserDict) і потрапляють у повну резервну копію.

import { buildIndex, lookup, normalizeWord } from "./dict.js";
import * as storage from "./storage.js";
import { escapeHtml, toast } from "./ui.js";

/** Тема, у якій зберігаються слова «Мого словника» */
export const MY_DICT_TOPIC = "Мій словник";

let baseData = null;     // вміст data/dict.json
let index = null;        // форма слова → записи
let loading = null;      // проміс завантаження (щоб не вантажити двічі)
let indexUserJson = "";  // власні переклади, з якими збудовано індекс

// ---------------------------------------------------------
// Власні переклади (зберігає storage.js)
// ---------------------------------------------------------

/** Додає / змінює один власний переклад */
function saveUserEntry(de, ru, forms) {
  const dict = storage.getUserDict();
  const old = dict[de];
  dict[de] = { de, ru, forms: [...new Set([...(old ? old.forms : []), ...forms])] };
  storage.setUserDict(dict);
}

// ---------------------------------------------------------
// Словник
// ---------------------------------------------------------

/** Завантажує словник (один раз) і будує індекс з урахуванням власних перекладів */
async function ensureIndex() {
  const user = storage.getUserDict();
  const userJson = JSON.stringify(user);
  if (index && userJson === indexUserJson) return index; // нічого не змінилося
  if (!baseData) {
    loading = loading || fetch("./data/dict.json").then((r) => {
      if (!r.ok) throw new Error("Не вдалося завантажити словник");
      return r.json();
    });
    baseData = await loading;
  }
  // Копія записів + власні переклади поверх
  const entries = baseData.entries.map(([de, ru, forms]) => [de, ru, [...forms]]);
  const byDe = new Map(entries.map((e) => [e[0], e]));
  for (const u of Object.values(user)) {
    const e = byDe.get(u.de);
    if (e) {
      e[1] = u.ru;
      e[2].push(...u.forms);
    } else {
      entries.push([u.de, u.ru, u.forms]);
    }
  }
  index = buildIndex({ entries });
  indexUserJson = userJson;
  // Позначаємо власні переклади, щоб показати це у віконці
  const own = new Set(Object.keys(user));
  for (const list of index.values()) for (const e of list) e.own = own.has(e.de);
  return index;
}

/** Основна форма без артикля, малими літерами (ключ для пошуку) */
function baseKey(de) {
  return normalizeWord(String(de).replace(/^(der|die|das)\s+/i, ""));
}

// ---------------------------------------------------------
// Слово під пальцем
// ---------------------------------------------------------

const WORD_CHAR = /[A-Za-zÄÖÜäöüß­-]/;

/**
 * Знаходить слово в точці (x, y). Повертає { word, sentence } або null.
 * sentence — речення, у якому стоїть слово (для прикладу в «Моєму словнику»).
 */
function wordAt(x, y) {
  let node = null;
  let offset = 0;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) { node = range.startContainer; offset = range.startOffset; }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;

  const text = node.data;
  let start = offset;
  let end = offset;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR.test(text[end])) end++;
  if (end <= start) return null;

  // Переконуємося, що натиснули саме на слово, а не поруч із ним
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const hit = [...range.getClientRects()].some((r) =>
    x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3);
  if (!hit) return null;

  const word = text.slice(start, end).replace(/­/g, "").replace(/^-+|-+$/g, "");
  if (!/[A-Za-zÄÖÜäöüß]{2,}/.test(word)) return null;

  // Речення навколо слова
  const block = node.parentElement && node.parentElement.closest("p, li, div, button, td, dd");
  const blockText = (block ? block.innerText : text).replace(/­/g, "");
  const sentence = blockText
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[-–•\s]+/, "").trim())
    .find((s) => s.includes(word));

  return { word, sentence: sentence && sentence.length <= 220 ? sentence : "" };
}

// ---------------------------------------------------------
// Режим перекладу для кнопок-відповідей
// ---------------------------------------------------------

let translateMode = false;

/** Кнопка «🔤» для верхньої панелі вправи */
export function translateToggleHtml() {
  return `<button class="icon-btn translate-toggle ${translateMode ? "is-on" : ""}" type="button" id="ex-translate"
    aria-pressed="${translateMode}" aria-label="Режим перекладу" title="Режим перекладу: натискання на варіанти показує переклад">🔤</button>`;
}

/** Підключає кнопку режиму перекладу (викликати після малювання вправи) */
export function wireTranslateToggle(root) {
  const btn = root.querySelector("#ex-translate");
  if (!btn) return;
  btn.addEventListener("click", () => {
    translateMode = !translateMode;
    btn.classList.toggle("is-on", translateMode);
    btn.setAttribute("aria-pressed", String(translateMode));
    document.body.classList.toggle("translate-mode", translateMode);
    toast(translateMode
      ? "Режим перекладу: натискайте на слова у варіантах. Щоб відповідати — натисніть 🔤 ще раз."
      : "Режим перекладу вимкнено — можна відповідати");
  });
}

// ---------------------------------------------------------
// Натискання на слово
// ---------------------------------------------------------

/** Запускає переклад за натисканням (один раз, з app.js) */
export function initTranslate() {
  document.addEventListener("click", onDocumentClick, true); // true = раніше за обробники кнопок
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePopup(); });
}

function onDocumentClick(e) {
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (target.closest(".dict-pop")) return;          // клік у самому віконці

  const answerButton = target.closest("#screen-exercise .option, #screen-exercise .match-item, #screen-exercise .chip, #screen-exercise .gap-slot");
  const blockAnswer = translateMode && answerButton;
  // Інші кнопки, поля, посилання — працюють як завжди
  if (!blockAnswer && target.closest("button, a, input, textarea, select, label, summary, .bottom-nav, .app-header")) {
    closePopup();
    return;
  }
  // Користувач виділяв текст — не заважаємо
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;

  const hit = wordAt(e.clientX, e.clientY);
  if (blockAnswer) {
    // У режимі перекладу кнопка-відповідь не натискається
    e.preventDefault();
    e.stopPropagation();
  }
  if (!hit) { closePopup(); return; }
  showPopup(hit.word, hit.sentence);
}

// ---------------------------------------------------------
// Віконце з перекладом
// ---------------------------------------------------------

function closePopup() {
  document.querySelector(".dict-pop")?.remove();
}

/** Знаходить слово в «Моєму словнику» */
async function findMyWord(de) {
  const key = baseKey(de);
  return (await storage.getAllQuestions())
    .find((q) => q.type === "vocab" && q.topic === MY_DICT_TOPIC && baseKey(q.de) === key) || null;
}

/** Показує віконце для слова */
export async function showPopup(word, sentence = "") {
  closePopup();
  const pop = document.createElement("div");
  pop.className = "dict-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", `Переклад слова ${word}`);
  pop.innerHTML = `<div class="dict-head"><strong lang="de">${escapeHtml(word)}</strong>
    <button class="icon-btn" type="button" data-dict="close" aria-label="Закрити">✕</button></div>
    <div class="dict-body muted">Шукаю…</div>`;
  document.body.appendChild(pop);
  pop.querySelector('[data-dict="close"]').addEventListener("click", closePopup);

  let result = null;
  try {
    result = lookup(await ensureIndex(), word);
  } catch (err) {
    pop.querySelector(".dict-body").textContent = "Словник недоступний: " + err.message;
    return;
  }
  await drawPopup(pop, word, sentence, result);
}

/** Малює вміст віконця (переклад + кнопки) */
async function drawPopup(pop, word, sentence, result) {
  // Що зберігати в «Мій словник» і що пропонувати виправити
  let de = word;
  let ru = "";
  if (result && result.entries) {
    de = result.entries[0].de;
    ru = result.entries[0].ru;
  } else if (result && result.parts) {
    ru = result.parts.map((p) => (p.entries ? shortRu(p.entries[0].ru) : "?")).join(" + ");
  }
  const mine = await findMyWord(de);

  let html = "";
  if (result && result.entries) {
    html = result.entries.map((e) => `
      <div class="dict-entry"><span lang="de" class="dict-de">${escapeHtml(e.de)}</span>
        <span lang="ru">${escapeHtml(e.ru)}</span>${e.own ? ` <span class="muted small">(ваш переклад)</span>` : ""}</div>`).join("");
  } else if (result && result.parts) {
    html = `<div class="muted small">Складне слово — переклад частин:</div>` + result.parts.map((p) => `
      <div class="dict-entry"><span lang="de" class="dict-de">${escapeHtml(p.entries ? p.entries[0].de : p.text)}</span>
        <span lang="ru">${p.entries ? escapeHtml(p.entries[0].ru) : "—"}</span></div>`).join("");
  } else {
    html = `<div class="muted">Цього слова ще немає в словнику. Можна додати свій переклад.</div>`;
  }

  // Перемальовуємо: прибираємо старі кнопки й форму (якщо віконце вже було намальоване)
  pop.querySelectorAll(".dict-actions, .dict-edit").forEach((el) => el.remove());
  pop.querySelector(".dict-body").outerHTML = `
    <div class="dict-body">${html}</div>
    <div class="dict-actions">
      <button class="btn btn-small ${mine ? "" : "btn-primary"}" type="button" data-dict="star" ${ru ? "" : "disabled"}>
        ${mine ? "★ У моєму словнику" : "⭐ До мого словника"}</button>
      <button class="btn btn-small" type="button" data-dict="edit">${result && result.entries ? "✏️ Виправити переклад" : "➕ Додати переклад"}</button>
    </div>
    <form class="dict-edit" hidden>
      <div class="field"><label for="dict-de">Слово (основна форма, для іменників — з артиклем)</label>
        <input type="text" id="dict-de" lang="de" value="${escapeHtml(de)}" autocomplete="off" spellcheck="false"></div>
      <div class="field"><label for="dict-ru">Переклад російською</label>
        <input type="text" id="dict-ru" lang="ru" value="${escapeHtml(ru.includes("?") ? "" : ru)}" autocomplete="off"></div>
      <button class="btn btn-primary btn-small" type="submit">Зберегти переклад</button>
    </form>`;

  // ⭐ додати / прибрати зі словника
  pop.querySelector('[data-dict="star"]').addEventListener("click", async () => {
    if (mine) {
      await storage.deleteQuestion(mine.id);
      toast(`«${mine.de}» прибрано з мого словника`);
    } else {
      await addToMyDict(de, ru, sentence);
      toast(`⭐ «${de}» додано до мого словника`);
    }
    await drawPopup(pop, word, sentence, result);
    document.dispatchEvent(new CustomEvent("mydict-changed"));
  });

  // ✏️ виправити / додати переклад
  const form = pop.querySelector(".dict-edit");
  pop.querySelector('[data-dict="edit"]').addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector("#dict-ru").focus();
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const newDe = form.querySelector("#dict-de").value.trim().replace(/\s+/g, " ");
    const newRu = form.querySelector("#dict-ru").value.trim();
    if (!newDe || !newRu) { toast("Заповніть слово і переклад"); return; }
    saveUserEntry(newDe, newRu, [normalizeWord(word), baseKey(newDe)]);
    // Якщо слово вже в моєму словнику — оновлюємо і там
    const myOld = mine || await findMyWord(newDe);
    if (myOld) await storage.saveQuestion({ ...myOld, de: newDe, ru: splitRu(newRu), ...articlePart(newDe) });
    toast("Переклад збережено");
    const fresh = lookup(await ensureIndex(), word);
    await drawPopup(pop, word, sentence, fresh);
    document.dispatchEvent(new CustomEvent("mydict-changed"));
  });
}

/** Перша частина перекладу (до «;» чи «,») — для складних слів */
function shortRu(ru) {
  return String(ru).split(/[;,(]/)[0].trim();
}

/** Переклад рядком → масив перекладів (по «;») */
function splitRu(ru) {
  return String(ru).split(/\s*;\s*/).filter(Boolean);
}

/** { article } для іменника з артиклем */
function articlePart(de) {
  const first = String(de).split(" ")[0].toLowerCase();
  return ["der", "die", "das"].includes(first) && de.includes(" ") ? { article: first } : {};
}

/** Створює картку слова в «Моєму словнику» */
async function addToMyDict(de, ru, sentence) {
  const q = {
    type: "vocab",
    topic: MY_DICT_TOPIC,
    de,
    ...articlePart(de),
    ru: splitRu(ru),
  };
  if (sentence) q.example = sentence;
  await storage.saveQuestion(q);
}
