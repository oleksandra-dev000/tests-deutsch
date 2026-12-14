// =========================================================
// exercises.js — сесія навчання і всі типи вправ
//
// Як це влаштовано:
//  • «Сесія» — це список «завдань» (items), які показуються по черзі.
//  • Кожне завдання = { q: запитання, kind: вид вправи }.
//    Для звичайних запитань kind = q.type ("mc", "tf", "open", "gap", "match").
//    Для слів (vocab) kind = "vocab-card" | "vocab-choice" | "vocab-write"
//                           | "vocab-article" | "vocab-context".
//  • Для кожного kind є функція-«рендерер» (див. RENDERERS внизу), яка малює вправу
//    і, коли відповідь дано, викликає done({ result, ... }).
//  • Після відповіді: зберігаємо прогрес, показуємо ✅/🟡/❌ і кнопку «Далі».
// =========================================================

import * as storage from "./storage.js";
import { check, splitArticle, normalize } from "./checker.js";
import { applyResult } from "./srs.js";
import { escapeHtml, toast, TYPE_NAMES, imageHtml, wireImageZoom, needsCheckHtml, ruText, parseDefgap, defgapText } from "./ui.js";
import { translateToggleHtml, wireTranslateToggle } from "./translate.js";

// Поточна сесія (або null)
let S = null;

// Назви режимів для історії та заголовків
export const MODE_NAMES = {
  test: "Тест", match: "Поєднання", write: "Письмово", vocab: "Слова",
  mixed: "Змішаний", mistakes: "Лише помилки", review: "Повторення", retry: "Повтор помилок",
  exam: "Іспит", custom: "Вибрані запитання", card: "Розгорнуті", mydict: "Мій словник", defgap: "Визначення",
};

// Режими для слів
export const VOCAB_MODES = {
  "vocab-card": "Картка",
  "vocab-choice": "DE → RU, вибір",
  "vocab-write": "RU → DE, письмово",
  "vocab-article": "Артикль",
  "vocab-context": "Слово в контексті",
};

const ARTICLES = ["der", "die", "das"];
const MATCH_PER_ROUND = 6; // скільки пар на одному екрані

// ---------------------------------------------------------
// Допоміжні функції
// ---------------------------------------------------------

/** Перемішує масив (повертає новий) */
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Артикль слова: з поля article або з початку "die Behörde" */
function articleOf(q) {
  const a = (q.article || "").toLowerCase().trim();
  if (ARTICLES.includes(a)) return a;
  const fromWord = splitArticle(normalize(q.de || "")).article;
  return fromWord || "";
}

/** Слово без артикля: "die Bescheinigung" → "Bescheinigung" */
function wordWithoutArticle(q) {
  const de = String(q.de || "").trim();
  const parts = de.split(/\s+/);
  if (parts.length > 1 && ARTICLES.includes(parts[0].toLowerCase())) return parts.slice(1).join(" ");
  return de;
}

/** Шукає слово в реченні-прикладі. Повертає { before, word, after } або null */
function findInExample(q) {
  const word = wordWithoutArticle(q);
  if (!q.example || !word) return null;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(escaped, "i").exec(q.example);
  if (!m) return null;
  return {
    before: q.example.slice(0, m.index),
    word: m[0],
    after: q.example.slice(m.index + m[0].length),
  };
}

/** Які режими слів можливі для цього слова */
function vocabKindsFor(q, allVocabCount) {
  const kinds = ["vocab-card", "vocab-write"];
  if (allVocabCount >= 3) kinds.push("vocab-choice");  // потрібні інші слова як неправильні варіанти
  if (articleOf(q) && wordWithoutArticle(q) !== q.de) kinds.push("vocab-article");
  if (findInExample(q)) kinds.push("vocab-context");
  return kinds;
}

/** Які типи запитань входять у режим */
const MODE_TYPES = {
  test: ["mc", "tf"],
  match: ["match"],
  write: ["open", "gap"],
  vocab: ["vocab"],
  card: ["card"],
  defgap: ["defgap"],
  mixed: ["mc", "tf", "match", "open", "gap", "vocab", "card", "defgap"],
};

/**
 * Готує список завдань для сесії.
 *  questions — запитання, з яких вибирати
 *  allQuestions — усі запитання (для неправильних варіантів у словах)
 *  mode — "test" | "match" | ... ; vocabMode — конкретний режим слів або "mixed"
 *  limit — скільки максимум (0 = усі)
 */
export function buildItems({
  questions, allQuestions, mode, vocabMode = "mixed", limit = 20, shuffleOrder = true,
  excludeKinds = [],   // які види вправ для слів не використовувати (напр. картку в іспиті)
}) {
  const types = MODE_TYPES[mode] || MODE_TYPES.mixed;
  const allVocabCount = (allQuestions || questions).filter((q) => q.type === "vocab").length;

  let list = questions.filter((q) => types.includes(q.type));
  if (shuffleOrder) list = shuffle(list);
  if (limit > 0) list = list.slice(0, limit);

  return list.map((q) => {
    if (q.type !== "vocab") return { q, kind: q.type };
    let possible = vocabKindsFor(q, allVocabCount).filter((k) => !excludeKinds.includes(k));
    if (!possible.length) possible = ["vocab-write"];
    let kind;
    if (vocabMode !== "mixed" && possible.includes(vocabMode)) kind = vocabMode;
    else if (vocabMode !== "mixed") kind = possible.includes("vocab-choice") ? "vocab-choice" : "vocab-card"; // запасний варіант
    else kind = possible[Math.floor(Math.random() * possible.length)];
    return { q, kind };
  });
}

/** Скільки в режимі слів можна потренувати певний вид вправ */
export function countVocabKind(questions, kind) {
  const vocab = questions.filter((q) => q.type === "vocab");
  return vocab.filter((q) => vocabKindsFor(q, vocab.length).includes(kind)).length;
}

// ---------------------------------------------------------
// Збереження прогресу
// ---------------------------------------------------------

/** Записує відповідь у прогрес. Повертає стан ДО відповіді (щоб можна було «перезарахувати»). */
async function recordProgress(q, result, answer) {
  const before = (await storage.getProgress(q.id)) || storage.emptyProgress(q.id);
  await storage.saveProgress(applyResult(before, result, answer));
  return before;
}

// ---------------------------------------------------------
// Сесія
// ---------------------------------------------------------

/**
 * Починає сесію.
 *  items — список завдань (див. buildItems)
 *  allQuestions — усі запитання (для варіантів у словах)
 *  mode — назва режиму (для історії)
 *  onExit — що зробити після завершення (напр. повернутись на головний екран)
 *  examMinutes — якщо задано: режим «Іспит» (таймер, без підказок до кінця)
 *  requeueWrong — показати неправильно відповідені ще раз наприкінці цієї ж сесії
 */
export function startSession({ items, allQuestions, mode, onExit, examMinutes = 0, requeueWrong = false }) {
  if (!items.length) {
    toast("Немає запитань для цього режиму");
    return false;
  }
  stopTimer();
  S = {
    items: [...items],
    allQuestions: allQuestions || items.map((it) => it.q),
    mode,
    onExit,
    index: 0,
    results: [],   // { item, result, userAnswer, correctText }
    saved: false,  // чи вже записали сесію в історію
    requeueWrong,
    exam: examMinutes > 0,
    startedAt: Date.now(),
    endsAt: examMinutes > 0 ? Date.now() + examMinutes * 60 * 1000 : 0,
    timeUp: false,
  };
  root().classList.toggle("exam-mode", S.exam);
  if (S.exam) startTimer();
  renderCurrent();
  return true;
}

// ---------- Таймер іспиту ----------
let timerId = null;

function startTimer() {
  timerId = setInterval(() => {
    if (!S || !S.exam) { stopTimer(); return; }
    const left = S.endsAt - Date.now();
    const el = document.getElementById("ex-timer");
    if (el) {
      el.textContent = formatTime(left);
      el.classList.toggle("timer-low", left < 60 * 1000);
    }
    if (left <= 0) {
      stopTimer();
      S.timeUp = true;
      toast("⏰ Час вийшов!");
      renderSummary();
    }
  }, 1000);
}

function stopTimer() {
  if (timerId) clearInterval(timerId);
  timerId = null;
}

/** 125000 мс → "2:05" */
function formatTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function root() {
  return document.getElementById("exercise-content");
}

/** Малює поточне завдання */
function renderCurrent() {
  const item = S.items[S.index];
  const total = S.items.length;
  const label = item.kind.startsWith("vocab-") ? `Слово · ${VOCAB_MODES[item.kind]}` : TYPE_NAMES[item.kind];

  root().innerHTML = `
    <div class="ex-top">
      <button class="icon-btn" type="button" id="ex-exit" aria-label="Вийти з сесії" title="Вийти">✕</button>
      <div class="ex-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${S.index}">
        <div class="ex-progress-fill" style="width:${(S.index / total) * 100}%"></div>
      </div>
      <span class="ex-count">${S.index + 1} / ${total}</span>
      ${translateToggleHtml()}
      ${S.exam ? `<span class="ex-timer" id="ex-timer" aria-label="Залишилось часу">⏱ ${formatTime(S.endsAt - Date.now())}</span>` : ""}
    </div>
    <div class="card ex-card">
      <div class="ex-label">${escapeHtml(label)}${item.q.topic ? " · " + escapeHtml(item.q.topic) : ""}</div>
      <div id="ex-body"></div>
      ${item.kind.startsWith("vocab-") ? "" : imageHtml(item.q)}
    </div>
    <div id="ex-feedback"></div>
    <button class="btn btn-primary btn-block btn-big" type="button" id="ex-next" hidden>Далі →</button>
  `;

  document.getElementById("ex-exit").addEventListener("click", exitSession);
  document.getElementById("ex-next").addEventListener("click", nextItem);
  wireTranslateToggle(root());

  const body = document.getElementById("ex-body");
  const renderer = RENDERERS[item.kind];
  if (!renderer) {
    body.innerHTML = `<p>Невідомий тип вправи: ${escapeHtml(item.kind)}</p>`;
    document.getElementById("ex-next").hidden = false;
    return;
  }
  renderer(body, item, (res) => onAnswered(item, res));
  // Картинку ставимо одразу під текстом запитання.
  // (У «Поєднанні» вміст перемальовується між раундами, тому там вона лишається внизу картки.)
  const img = root().querySelector(".ex-card > img.q-image");
  const promptEl = body.querySelector(".ex-prompt");
  if (img && promptEl && item.kind !== "match") promptEl.after(img);
  wireImageZoom(root());
}

/**
 * Викликається, коли відповідь дано.
 * res = { result, userAnswer, correctText, detailHtml?, canOverride?, autoNext? }
 */
async function onAnswered(item, res) {
  if (!S || S.timeUp) return;     // час іспиту вже вийшов
  const entry = { item, ...res };
  const index = S.index;
  S.results[index] = entry;

  // Повторення: неправильну відповідь показати ще раз у кінці сесії (один раз)
  if (S.requeueWrong && res.result === "wrong" && !item.requeued) {
    S.items.push({ q: item.q, kind: item.kind, requeued: true });
  }

  // В іспиті — одразу далі, без підказок (прогрес збережеться у фоні).
  // Розгорнуту відповідь («pending») оцінюємо самі в кінці іспиту — тоді й збережемо.
  if (S.exam) {
    if (res.result !== "pending") recordProgress(item.q, res.result, res.userAnswer).catch((err) => console.error(err));
    nextItem();
    return;
  }

  try {
    entry.progressBefore = await recordProgress(item.q, res.result, res.userAnswer);
  } catch (err) {
    console.error(err);
    toast("Не вдалося зберегти прогрес: " + err.message);
  }

  // Картка з самооцінкою — одразу далі, без зайвого екрана
  if (res.autoNext) {
    nextItem();
    return;
  }
  showFeedback(entry);
}

/** Показує ✅ / 🟡 / ❌ і пояснення */
function showFeedback(entry) {
  const box = document.getElementById("ex-feedback");
  const { result } = entry;
  const titles = {
    correct: "✅ Правильно!",
    almost: "🟡 Майже! Зараховано",
    wrong: "❌ Неправильно",
  };
  const cls = { correct: "fb-correct", almost: "fb-almost", wrong: "fb-wrong" }[result];

  let html = `<div class="feedback ${cls}" role="status">
    <div class="fb-title">${titles[result]}</div>`;
  if (entry.detailHtml) html += `<div class="fb-detail">${entry.detailHtml}</div>`;
  else if (result !== "correct" && entry.correctText) {
    html += `<div class="fb-detail">Правильна відповідь: <strong>${escapeHtml(entry.correctText)}</strong></div>`;
  }
  if (entry.item.q.explanation) {
    html += `<div class="fb-explanation">💡 ${escapeHtml(entry.item.q.explanation)}</div>`;
  }
  html += needsCheckHtml(entry.item.q);
  if (entry.item.q.source) {
    html += `<div class="fb-source">📖 Джерело: ${escapeHtml(entry.item.q.source)}</div>`;
  }
  if (result === "wrong" && entry.canOverride) {
    html += `<button class="btn btn-small" type="button" id="ex-override">Зарахувати мою відповідь</button>`;
  }
  html += `</div>`;
  box.innerHTML = html;

  const overrideBtn = document.getElementById("ex-override");
  if (overrideBtn) overrideBtn.addEventListener("click", () => overrideAnswer(entry));

  const next = document.getElementById("ex-next");
  next.hidden = false;
  if (S.index === S.items.length - 1) next.textContent = "Завершити →";
  // фокус на «Далі» — тоді Enter на комп'ютері відразу переходить далі
  next.focus({ preventScroll: true });
  next.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** «Моя відповідь правильна»: зарахувати відповідь і, за бажанням, додати її до прийнятних */
async function overrideAnswer(entry) {
  entry.result = "correct";
  entry.detailHtml = `Відповідь «${escapeHtml(entry.userAnswer)}» зараховано як правильну.`;
  entry.canOverride = false;
  try {
    const before = entry.progressBefore || storage.emptyProgress(entry.item.q.id);
    await storage.saveProgress(applyResult(before, "correct", entry.userAnswer));
  } catch (err) {
    console.error(err);
  }
  showFeedback(entry);

  // Пропонуємо запам'ятати цей варіант відповіді
  const q = entry.item.q;
  const answer = String(entry.userAnswer || "").trim();
  if (!answer) return;
  const field = ["open", "gap"].includes(entry.item.kind) ? "answers"
    : entry.item.kind === "vocab-write" ? "alt" : null;
  if (!field) return;
  if (confirm(`Додати «${answer}» до прийнятних відповідей цього запитання?`)) {
    const fresh = (await storage.getQuestion(q.id)) || q;
    const list = Array.isArray(fresh[field]) ? fresh[field] : [];
    if (!list.includes(answer)) {
      const saved = await storage.saveQuestion({ ...fresh, [field]: [...list, answer] });
      entry.item.q = saved;
      toast("Варіант відповіді додано");
    }
  }
}

function nextItem() {
  S.index++;
  if (S.index >= S.items.length) renderSummary();
  else renderCurrent();
  window.scrollTo(0, 0);
}

/** Записує сесію в історію (один раз). Розгорнуті відповіді, які ще не оцінені, не рахуються. */
async function saveSessionHistory() {
  if (S.saved) return;
  const answered = S.results.filter((r) => r && r.result !== "pending");
  if (!answered.length) return;
  S.saved = true;
  const correct = answered.filter((r) => r.result === "correct").length;
  const almost = answered.filter((r) => r.result === "almost").length;
  try {
    await storage.addSession({
      mode: S.mode,
      total: answered.length,
      correct,
      almost,
      wrong: answered.length - correct - almost,
      percent: Math.round(((correct + almost) / answered.length) * 100),
    });
  } catch (err) {
    console.error(err);
  }
}

function exitSession() {
  const answered = S.results.filter(Boolean).length;
  const msg = answered
    ? `Вийти з сесії? Уже дані відповіді (${answered}) збережено.`
    : "Вийти з сесії?";
  if (!confirm(msg)) return;
  stopTimer();
  saveSessionHistory();
  const onExit = S.onExit;
  S = null;
  if (onExit) onExit();
}

/** Кінець сесії: результат, самоперевірка розгорнутих відповідей (в іспиті) і список помилок */
function renderSummary() {
  stopTimer();
  const answered = S.results.filter(Boolean);
  const pending = answered.filter((r) => r.result === "pending");
  const graded = answered.filter((r) => r.result !== "pending");
  // в історію записуємо, коли все оцінено (або при виході з підсумку)
  if (!pending.length) saveSessionHistory();

  const good = graded.filter((r) => r.result !== "wrong").length;
  const almost = graded.filter((r) => r.result === "almost").length;
  const wrong = graded.filter((r) => r.result === "wrong");

  // В іспиті рахуємо від УСІХ запитань: без відповіді = не зараховано
  const unanswered = S.exam ? S.items.length - answered.length : 0;
  const total = S.exam ? S.items.length : graded.length;
  const percent = total ? Math.round((good / total) * 100) : 0;
  const emoji = percent >= 90 ? "🎉" : percent >= 70 ? "👍" : "💪";
  const usedMs = (S.finishedAt || (S.finishedAt = Date.now())) - S.startedAt;

  root().innerHTML = `
    <div class="card summary">
      ${S.exam ? `<h2>${S.timeUp ? "⏰ Час вийшов" : "Іспит завершено"}</h2>` : ""}
      <div class="summary-big">${pending.length ? "📝" : emoji} ${percent}%</div>
      <p>Правильно: <strong>${good}</strong> з ${total}${almost ? ` (з них «майже»/«частково»: ${almost})` : ""}</p>
      ${pending.length ? `<p class="small"><strong>Ще треба оцінити: ${pending.length}</strong> — див. нижче</p>` : ""}
      ${unanswered ? `<p class="small">Без відповіді: ${unanswered}</p>` : ""}
      ${S.exam ? `<p class="small muted">Витрачено часу: ${formatTime(usedMs)}</p>` : ""}
    </div>
    ${pending.length ? `
      <div class="card">
        <h2>Самоперевірка (${pending.length})</h2>
        <p class="muted small">Порівняйте свою відповідь з еталонною і чесно оцініть себе.</p>
        <ul class="mistake-list">
          ${pending.map((r) => `
            <li data-pending="${S.results.indexOf(r)}">
              <div lang="de"><strong>${escapeHtml(itemPrompt(r.item))}</strong></div>
              <div class="small muted">Ваша відповідь:</div>
              <div class="answer-box" lang="de">${r.userAnswer ? escapeHtml(r.userAnswer) : "<em>(без тексту)</em>"}</div>
              <div class="small muted">Еталонна відповідь:</div>
              <div class="answer-box model" lang="de">${escapeHtml(r.correctText || "")}</div>
              ${needsCheckHtml(r.item.q)}${r.item.q.source ? `<div class="small">📖 ${escapeHtml(r.item.q.source)}</div>` : ""}
              <div class="options options-3 grade-row">
                <button type="button" class="option grade-yes" data-grade="correct">✓ Знаю</button>
                <button type="button" class="option grade-part" data-grade="almost">◐ Частково</button>
                <button type="button" class="option grade-no" data-grade="wrong">✗ Не знаю</button>
              </div>
            </li>`).join("")}
        </ul>
      </div>` : ""}
    ${wrong.length ? `
      <div class="card">
        <h2>${S.exam ? "Розбір помилок" : "Помилки"} (${wrong.length})</h2>
        <ul class="mistake-list">
          ${wrong.map((r) => `
            <li>
              <div lang="de">${escapeHtml(itemPrompt(r.item))}</div>
              ${r.userAnswer ? `<div class="small muted">Ваша відповідь: ${escapeHtml(r.userAnswer)}</div>` : ""}
              <div class="small">Правильно: <strong class="pre-wrap">${escapeHtml(r.correctText || "")}</strong></div>
              ${r.item.q.explanation ? `<div class="small">💡 ${escapeHtml(r.item.q.explanation)}</div>` : ""}
              ${needsCheckHtml(r.item.q)}${r.item.q.source ? `<div class="small">📖 ${escapeHtml(r.item.q.source)}</div>` : ""}
            </li>`).join("")}
        </ul>
        <button class="btn btn-primary btn-block" type="button" id="sum-retry">Повторити помилки зараз</button>
      </div>` : graded.length && !pending.length ? `<div class="card"><p>Жодної помилки — чудово!</p></div>` : ""}
    <button class="btn btn-block" type="button" id="sum-done">На головну</button>
  `;

  root().classList.remove("exam-mode"); // у підсумку все показуємо відкрито

  // Оцінка розгорнутих відповідей → зберегти прогрес і перемалювати підсумок
  root().querySelectorAll("[data-pending] [data-grade]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const entry = S.results[Number(btn.closest("[data-pending]").dataset.pending)];
      entry.result = btn.dataset.grade;
      try { await recordProgress(entry.item.q, entry.result, entry.userAnswer); } catch (err) { console.error(err); }
      renderSummary();
    });
  });

  document.getElementById("sum-done").addEventListener("click", () => {
    saveSessionHistory();
    const onExit = S.onExit;
    S = null;
    if (onExit) onExit();
  });
  const retry = document.getElementById("sum-retry");
  if (retry) {
    retry.addEventListener("click", () => {
      saveSessionHistory();
      // кожне запитання — один раз, навіть якщо помилились у ньому двічі
      const seen = new Set();
      const items = wrong
        .filter((r) => !seen.has(r.item.q.id) && seen.add(r.item.q.id))
        .map((r) => ({ q: r.item.q, kind: r.item.kind }));
      startSession({ items: shuffle(items), allQuestions: S.allQuestions, mode: "retry", onExit: S.onExit });
    });
  }
  if (!pending.length) document.getElementById(retry ? "sum-retry" : "sum-done").focus({ preventScroll: true });
}

/** Короткий текст завдання для списку помилок */
function itemPrompt(item) {
  const q = item.q;
  switch (item.kind) {
    case "vocab-card":
    case "vocab-choice": return q.de;
    case "vocab-write": return ruText(q);
    case "vocab-article": return wordWithoutArticle(q);
    case "vocab-context": return q.example;
    case "defgap": return `${q.term || ""}: ${defgapText(q)}`;
    default: return q.prompt || "";
  }
}

// =========================================================
// Спільні елементи вправ
// =========================================================

/** HTML поля для письмової відповіді */
function answerInputHtml(placeholder = "Ваша відповідь") {
  return `
    <input type="text" id="ex-input" class="ex-input" placeholder="${escapeHtml(placeholder)}"
      autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" lang="de" enterkeyhint="done">
    <button class="btn btn-primary btn-block" type="button" id="ex-check">Перевірити</button>
  `;
}

/**
 * Підключає поле відповіді: Enter і кнопку «Перевірити».
 * onSubmit(текст) викликається один раз.
 */
function wireAnswerInput(body, onSubmit) {
  const input = body.querySelector("#ex-input");
  const btn = body.querySelector("#ex-check");


  let submitted = false;
  function submit() {
    if (submitted) return;
    if (!input.value.trim() && !confirm("Поле порожнє. Перевірити все одно?")) return;
    submitted = true;
    input.disabled = true;
    btn.hidden = true;
    onSubmit(input.value);
  }
  btn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submit(); }
  });
  input.focus();
}

/** Перевірка тексту через checker.js + готовий HTML для відгуку */
function checkText(userText, question) {
  const settings = storage.getSettings();
  const r = check(userText, question, { defaultTolerance: settings.tolerance });
  let detailHtml;
  if (r.result === "almost") {
    detailHtml = `Правильно пишеться: <strong>${diffHtml(r.diff)}</strong>`;
  } else if (r.result === "correct") {
    detailHtml = r.hint ? `Пишеться так: <strong>${escapeHtml(r.hint)}</strong>`
      : r.message !== "Правильно!" ? escapeHtml(r.message.replace(/^Правильно!\s*/, "")) : "";
  } else {
    // заголовок «❌ Неправильно» уже є — не повторюємо це слово
    detailHtml = escapeHtml(r.message.replace(/^Неправильно\.\s*/, ""));
  }
  return { result: r.result, userAnswer: userText.trim(), correctText: r.matched, detailHtml };
}

/** Правильна відповідь з підсвіченими місцями помилок */
function diffHtml(diff) {
  return diff.map((p) => p.ok ? escapeHtml(p.text) : `<mark class="diff-bad">${escapeHtml(p.text)}</mark>`).join("");
}

/** Заголовок-запитання */
function promptHtml(text, extraClass = "") {
  return `<div class="ex-prompt ${extraClass}" lang="de">${escapeHtml(text)}</div>`;
}

/**
 * Малює кнопки-варіанти. options = [{ label, value }].
 * onPick(value, button) — при натисканні.
 */
function optionsHtml(options, extraClass = "") {
  return `<div class="options ${extraClass}">
    ${options.map((o, i) => `<button type="button" class="option" data-i="${i}" lang="de">${escapeHtml(o.label)}</button>`).join("")}
  </div>`;
}

/** Блокує всі варіанти і підсвічує правильні/неправильні */
function markOptions(body, isCorrect, pickedIdx) {
  body.querySelectorAll(".option").forEach((btn) => {
    const i = Number(btn.dataset.i);
    btn.disabled = true;
    if (isCorrect(i)) btn.classList.add("is-correct");
    else if (pickedIdx.includes(i)) btn.classList.add("is-wrong");
  });
}

// =========================================================
// Рендерери вправ
// =========================================================

// ---------- mc: тест з варіантами ----------
function renderMC(body, item, done) {
  const q = item.q;
  const settings = storage.getSettings();
  const options = (q.options || []).map((label, idx) => ({ label, value: idx }));
  const shown = settings.shuffleOptions ? shuffle(options) : options;
  const correctSet = new Set(q.correct || []);
  const multiple = !!q.multiple || correctSet.size > 1;

  body.innerHTML = promptHtml(q.prompt)
    + (multiple ? `<p class="muted small">Оберіть усі правильні варіанти</p>` : "")
    + optionsHtml(shown)
    + (multiple ? `<button class="btn btn-primary btn-block" type="button" id="ex-check">Перевірити</button>` : "");

  const correctText = (q.correct || []).map((i) => q.options[i]).join(", ");
  const isCorrectShown = (i) => correctSet.has(shown[i].value);

  function finish(pickedShownIdx) {
    const picked = new Set(pickedShownIdx.map((i) => shown[i].value));
    const ok = picked.size === correctSet.size && [...picked].every((v) => correctSet.has(v));
    markOptions(body, isCorrectShown, pickedShownIdx);
    // у множинному виборі: правильні, які НЕ обрали, — позначаємо пунктиром
    if (multiple) {
      body.querySelectorAll(".option").forEach((btn) => {
        const i = Number(btn.dataset.i);
        if (isCorrectShown(i) && !pickedShownIdx.includes(i)) btn.classList.add("is-missed");
      });
    }
    const checkBtn = body.querySelector("#ex-check");
    if (checkBtn) checkBtn.hidden = true;
    done({
      result: ok ? "correct" : "wrong",
      userAnswer: pickedShownIdx.map((i) => shown[i].label).join(", "),
      correctText,
    });
  }

  if (!multiple) {
    body.querySelectorAll(".option").forEach((btn) => {
      btn.addEventListener("click", () => finish([Number(btn.dataset.i)]));
    });
  } else {
    body.querySelectorAll(".option").forEach((btn) => {
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => {
        const on = !btn.classList.contains("is-selected");
        btn.classList.toggle("is-selected", on);
        btn.setAttribute("aria-pressed", String(on));
      });
    });
    body.querySelector("#ex-check").addEventListener("click", () => {
      const picked = [...body.querySelectorAll(".option.is-selected")].map((b) => Number(b.dataset.i));
      if (!picked.length) { toast("Оберіть хоча б один варіант"); return; }
      finish(picked);
    });
  }
}

// ---------- tf: Richtig / Falsch ----------
function renderTF(body, item, done) {
  const q = item.q;
  // Варіант «запитання + запропонована відповідь»: поле proposedAnswer
  const proposed = q.proposedAnswer
    ? `<div class="proposed"><span class="muted small">Запропонована відповідь:</span><div lang="de">${escapeHtml(q.proposedAnswer)}</div></div>`
    : "";
  const options = [{ label: "✓ Richtig", value: true }, { label: "✗ Falsch", value: false }];
  body.innerHTML = promptHtml(q.prompt) + proposed
    + `<p class="muted small">${q.proposedAnswer ? "Чи правильна ця відповідь?" : "Це твердження правильне?"}</p>`
    + optionsHtml(options, "options-2");

  const correctValue = !!q.answer;
  body.querySelectorAll(".option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      const ok = options[i].value === correctValue;
      markOptions(body, (k) => options[k].value === correctValue, [i]);
      done({
        result: ok ? "correct" : "wrong",
        userAnswer: options[i].label,
        correctText: correctValue ? "Richtig" : "Falsch",
      });
    });
  });
}

// ---------- open: письмова відповідь ----------
function renderOpen(body, item, done) {
  const q = item.q;
  body.innerHTML = promptHtml(q.prompt) + answerInputHtml();
  wireAnswerInput(body, (text) => {
    done({ ...checkText(text, q), canOverride: true });
  });
}

// ---------- gap: заповнити пропуск ----------
function renderGap(body, item, done) {
  const q = item.q;
  // Пропуск "___" (будь-яка кількість _) показуємо як підкреслене місце
  const parts = String(q.prompt || "").split(/_{2,}/);
  const sentence = parts.map(escapeHtml).join(`<span class="gap-blank" aria-label="пропуск">&nbsp;?&nbsp;</span>`);
  body.innerHTML = `<div class="ex-prompt" lang="de">${sentence}</div>` + answerInputHtml("Пропущене слово");

  wireAnswerInput(body, (text) => {
    const res = checkText(text, q);
    // Показуємо речення з правильним словом
    const filled = parts.map(escapeHtml).join(`<strong class="gap-filled">${escapeHtml(res.correctText)}</strong>`);
    body.querySelector(".ex-prompt").innerHTML = filled;
    done({ ...res, canOverride: true });
  });
}

// ---------- defgap: визначення з пропусками, слова з банку ----------
function renderDefgap(body, item, done) {
  const q = item.q;
  const { parts, gaps } = parseDefgap(q.prompt);
  // Банк слів: правильні слова + слова-«пастки», перемішані
  const chips = shuffle([...gaps, ...(q.distractors || []).filter(Boolean)].map((text) => ({ text })));
  const slots = gaps.map(() => null);   // у кожному пропуску — номер слова з банку або null
  let target = null;                    // пропуск, який вибрали натисканням (інакше — перший вільний)
  let checked = false;

  const slotHtml = (i) => {
    const c = slots[i];
    return `<button type="button" class="gap-slot ${c === null ? "is-empty" : ""} ${target === i ? "is-target" : ""}" data-slot="${i}"
      aria-label="Пропуск ${i + 1}${c === null ? " (порожній)" : ": " + escapeHtml(chips[c].text)}">${c === null ? "&nbsp;" + (i + 1) + "&nbsp;" : escapeHtml(chips[c].text)}</button>`;
  };

  function draw() {
    body.innerHTML = `
      <div class="defgap-term">Begriff: <strong lang="de">${escapeHtml(q.term || "")}</strong></div>
      <div class="ex-prompt defgap-text" lang="de">${parts.map((p, i) => escapeHtml(p) + (i < gaps.length ? slotHtml(i) : "")).join("")}</div>
      ${checked ? "" : `<p class="muted small">Натискайте слова внизу — кожне стане в перший вільний пропуск. Натисніть на заповнений пропуск, щоб повернути слово.</p>
      <div class="word-bank">${chips.map((c, j) => `<button type="button" class="chip" data-chip="${j}" lang="de" ${slots.includes(j) ? "hidden" : ""}>${escapeHtml(c.text)}</button>`).join("")}</div>
      <button class="btn btn-primary btn-block" type="button" id="dg-check" ${slots.includes(null) ? "disabled" : ""}>Перевірити</button>`}`;
    if (checked) return;

    body.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
      const free = target !== null && slots[target] === null ? target : slots.indexOf(null);
      if (free < 0) return;
      slots[free] = Number(b.dataset.chip);
      target = null;
      draw();
    }));
    body.querySelectorAll(".gap-slot").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.slot);
      if (slots[i] !== null) slots[i] = null;           // повернути слово в банк
      target = slots[i] === null ? i : null;            // і саме сюди поставити наступне
      draw();
    }));
    body.querySelector("#dg-check").addEventListener("click", check);
  }

  function check() {
    checked = true;
    const ok = gaps.map((g, i) => chips[slots[i]].text === g);
    draw();
    body.querySelectorAll(".gap-slot").forEach((b, i) => {
      b.disabled = true;
      b.classList.add(ok[i] ? "is-correct" : "is-wrong");
      if (!ok[i]) b.innerHTML = `<s>${escapeHtml(chips[slots[i]].text)}</s> → ${escapeHtml(gaps[i])}`;
    });
    const wrong = ok.filter((x) => !x).length;
    done({
      result: wrong ? "wrong" : "correct",
      userAnswer: parts.map((p, i) => p + (i < gaps.length ? chips[slots[i]].text : "")).join(""),
      correctText: defgapText(q, true),
      detailHtml: wrong ? `Неправильно заповнено пропусків: ${wrong} з ${gaps.length}` : undefined,
    });
  }

  draw();
}

// ---------- match: поєднання пар ----------
function renderMatch(body, item, done) {
  const q = item.q;
  const allPairs = (q.pairs || []).filter((p) => Array.isArray(p) && p.length >= 2);
  // Ділимо на раунди по MATCH_PER_ROUND пар
  const rounds = [];
  for (let i = 0; i < allPairs.length; i += MATCH_PER_ROUND) rounds.push(allPairs.slice(i, i + MATCH_PER_ROUND));
  let roundIdx = 0;
  let mistakes = 0;

  function drawRound() {
    const pairs = rounds[roundIdx];
    const right = shuffle(pairs.map((p, i) => ({ text: p[1], pairIdx: i })));
    let selected = null; // { side: "L"|"R", idx }
    let matchedCount = 0;

    body.innerHTML = promptHtml(q.prompt || "Поєднайте пари")
      + (rounds.length > 1 ? `<p class="muted small">Раунд ${roundIdx + 1} з ${rounds.length}</p>` : "")
      + `<p class="muted small">Натисніть елемент ліворуч, потім його пару праворуч.</p>
      <div class="match-grid">
        <div class="match-col">${pairs.map((p, i) => `<button type="button" class="match-item" data-side="L" data-idx="${i}" lang="de">${escapeHtml(p[0])}</button>`).join("")}</div>
        <div class="match-col">${right.map((r, i) => `<button type="button" class="match-item" data-side="R" data-idx="${i}" lang="${/[А-Яа-яЁё]/.test(r.text) ? "ru" : "de"}">${escapeHtml(r.text)}</button>`).join("")}</div>
      </div>`;

    const btn = (side, idx) => body.querySelector(`.match-item[data-side="${side}"][data-idx="${idx}"]`);

    function tryPair(leftIdx, rightIdx) {
      const L = btn("L", leftIdx);
      const R = btn("R", rightIdx);
      // правильна пара — та сама пара, або однаковий текст перекладу
      const ok = right[rightIdx].pairIdx === leftIdx || right[rightIdx].text === pairs[leftIdx][1];
      L.classList.remove("is-selected");
      R.classList.remove("is-selected");
      if (ok) {
        [L, R].forEach((b) => { b.classList.add("is-correct"); b.disabled = true; });
        matchedCount++;
        if (matchedCount === pairs.length) setTimeout(roundDone, 350);
      } else {
        mistakes++;
        [L, R].forEach((b) => b.classList.add("is-wrong"));
        setTimeout(() => [L, R].forEach((b) => b.classList.remove("is-wrong")), 600);
      }
    }

    body.querySelectorAll(".match-item").forEach((b) => {
      b.addEventListener("click", () => {
        const side = b.dataset.side;
        const idx = Number(b.dataset.idx);
        if (!selected || selected.side === side) {
          // перший вибір (або передумали в тій самій колонці)
          if (selected) btn(selected.side, selected.idx).classList.remove("is-selected");
          if (selected && selected.side === side && selected.idx === idx) { selected = null; return; }
          selected = { side, idx };
          b.classList.add("is-selected");
          return;
        }
        // другий вибір — в іншій колонці
        const leftIdx = side === "L" ? idx : selected.idx;
        const rightIdx = side === "R" ? idx : selected.idx;
        selected = null;
        tryPair(leftIdx, rightIdx);
      });
    });
  }

  function roundDone() {
    roundIdx++;
    if (roundIdx < rounds.length) { drawRound(); return; }
    // Усі раунди пройдено: оцінка за кількістю помилок
    const allowed = Math.ceil(allPairs.length / 4);
    const result = mistakes === 0 ? "correct" : mistakes <= allowed ? "almost" : "wrong";
    body.innerHTML = promptHtml(q.prompt || "Поєднайте пари")
      + `<ul class="pair-list">${allPairs.map((p) => `<li><span lang="de">${escapeHtml(p[0])}</span> — ${escapeHtml(p[1])}</li>`).join("")}</ul>`;
    done({
      result,
      userAnswer: `помилок: ${mistakes}`,
      correctText: allPairs.map((p) => `${p[0]} — ${p[1]}`).join("; "),
      detailHtml: mistakes === 0 ? "Усі пари без жодної помилки." : `Помилок під час поєднання: ${mistakes}.`,
    });
  }

  if (!rounds.length) {
    body.innerHTML = `<p>У цьому запитанні немає пар.</p>`;
    done({ result: "wrong", userAnswer: "", correctText: "" });
    return;
  }
  drawRound();
}

// ---------- vocab 1: картка ----------
function renderVocabCard(body, item, done) {
  const q = item.q;
  body.innerHTML = `
    <div class="flashcard">
      <div class="flash-word" lang="de">${escapeHtml(q.de)}</div>
      ${q.plural ? `<div class="muted small" lang="de">Pl.: ${escapeHtml(q.plural)}</div>` : ""}
      <div class="flash-back" hidden>
        <div class="flash-ru" lang="ru">${escapeHtml(ruText(q))}</div>
        ${q.example ? `<div class="flash-example" lang="de">${escapeHtml(q.example)}</div>` : ""}
        ${q.exampleRu ? `<div class="muted small" lang="ru">${escapeHtml(q.exampleRu)}</div>` : ""}
      </div>
    </div>
    <button class="btn btn-primary btn-block" type="button" id="flip">Показати переклад</button>
    <div class="options options-2" id="self-grade" hidden>
      <button type="button" class="option grade-yes" id="knew">✓ Знаю</button>
      <button type="button" class="option grade-no" id="didnt">✗ Не знаю</button>
    </div>`;

  const flip = body.querySelector("#flip");
  flip.addEventListener("click", () => {
    body.querySelector(".flash-back").hidden = false;
    flip.hidden = true;
    body.querySelector("#self-grade").hidden = false;
    body.querySelector("#knew").focus({ preventScroll: true });
  });
  flip.focus({ preventScroll: true });

  const grade = (ok) => done({
    result: ok ? "correct" : "wrong",
    userAnswer: ok ? "Знаю" : "Не знаю",
    correctText: ruText(q),
    autoNext: true,
  });
  body.querySelector("#knew").addEventListener("click", () => grade(true));
  body.querySelector("#didnt").addEventListener("click", () => grade(false));
}

/** Слово без артикля, малими літерами — щоб не брати те саме слово як «неправильний» варіант */
function sameWordKey(de) {
  return String(de || "").toLocaleLowerCase("de").replace(/^(der|die|das)\s+/, "").trim();
}

// ---------- vocab 2: DE → RU, вибір з 4 ----------
function renderVocabChoice(body, item, done) {
  const q = item.q;
  const correct = ruText(q);
  // Неправильні варіанти — переклади інших слів
  const others = shuffle(
    [...new Set(S.allQuestions
      .filter((o) => o.type === "vocab" && o.id !== q.id && sameWordKey(o.de) !== sameWordKey(q.de)) // те саме слово з іншого набору — не варіант
      .map(ruText)
      .filter((t) => t && t !== correct))],
  ).slice(0, 3);
  const options = shuffle([{ label: correct, ok: true }, ...others.map((t) => ({ label: t, ok: false }))]);

  body.innerHTML = promptHtml(q.de, "ex-prompt-big")
    + `<p class="muted small">Оберіть переклад</p>`
    + `<div class="options">${options.map((o, i) => `<button type="button" class="option" data-i="${i}" lang="ru">${escapeHtml(o.label)}</button>`).join("")}</div>`;

  body.querySelectorAll(".option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      markOptions(body, (k) => options[k].ok, [i]);
      const ok = options[i].ok;
      let detail = ok ? "" : `Правильна відповідь: <strong>${escapeHtml(correct)}</strong>`;
      if (q.example) {
        detail += `${detail ? "<br>" : ""}<span lang="de">${escapeHtml(q.example)}</span>`
          + (q.exampleRu ? `<br><span class="muted" lang="ru">${escapeHtml(q.exampleRu)}</span>` : "");
      }
      done({
        result: ok ? "correct" : "wrong",
        userAnswer: options[i].label,
        correctText: correct,
        detailHtml: detail || undefined,
      });
    });
  });
}

// ---------- vocab 3: RU → DE, письмово ----------
function renderVocabWrite(body, item, done) {
  const q = item.q;
  const hasArticle = !!articleOf(q);
  body.innerHTML = `<div class="ex-prompt ex-prompt-big" lang="ru">${escapeHtml(ruText(q))}</div>`
    + `<p class="muted small">Напишіть німецькою${hasArticle ? " — разом з артиклем (der / die / das)" : ""}</p>`
    + answerInputHtml(hasArticle ? "напр. die …" : "Слово німецькою");

  wireAnswerInput(body, (text) => {
    const answers = [q.de, ...(Array.isArray(q.alt) ? q.alt : [])];
    const res = checkText(text, { answers, requireArticle: hasArticle, tolerance: q.tolerance });
    if (q.plural) res.detailHtml = (res.detailHtml ? res.detailHtml + "<br>" : "") + `<span class="muted">Pl.: ${escapeHtml(q.plural)}</span>`;
    done({ ...res, canOverride: true });
  });
}

// ---------- vocab 4: артикль ----------
function renderVocabArticle(body, item, done) {
  const q = item.q;
  const art = articleOf(q);
  const word = wordWithoutArticle(q);
  const options = ARTICLES.map((a) => ({ label: a, value: a }));
  body.innerHTML = promptHtml(`___ ${word}`, "ex-prompt-big")
    + `<p class="muted small" lang="ru">${escapeHtml(ruText(q))}</p>`
    + optionsHtml(options, "options-3");

  body.querySelectorAll(".option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      markOptions(body, (k) => options[k].value === art, [i]);
      done({
        result: options[i].value === art ? "correct" : "wrong",
        userAnswer: options[i].value,
        correctText: `${art} ${word}`,
      });
    });
  });
}

// ---------- vocab 5: слово в контексті ----------
function renderVocabContext(body, item, done) {
  const q = item.q;
  const found = findInExample(q);
  body.innerHTML = `<div class="ex-prompt" lang="de">${escapeHtml(found.before)}<span class="gap-blank">&nbsp;?&nbsp;</span>${escapeHtml(found.after)}</div>`
    + (q.exampleRu ? `<p class="muted small" lang="ru">${escapeHtml(q.exampleRu)}</p>` : "")
    + answerInputHtml("Пропущене слово");

  wireAnswerInput(body, (text) => {
    const res = checkText(text, { answers: [found.word], requireArticle: false, tolerance: q.tolerance });
    body.querySelector(".ex-prompt").innerHTML =
      `${escapeHtml(found.before)}<strong class="gap-filled">${escapeHtml(found.word)}</strong>${escapeHtml(found.after)}`;
    res.detailHtml = (res.detailHtml ? res.detailHtml + "<br>" : "") + `<span lang="de">${escapeHtml(q.de)}</span> — ${escapeHtml(ruText(q))}`;
    done({ ...res, canOverride: true });
  });
}

// ---------- card: розгорнута відповідь (самоперевірка) ----------
// Пишете відповідь (або відповідаєте подумки) → бачите еталонну відповідь → оцінюєте себе.
// В іспиті еталон не показується: оцінювання — у підсумку, після завершення.
function renderCard(body, item, done) {
  const q = item.q;
  const exam = S && S.exam;
  body.innerHTML = promptHtml(q.prompt)
    + `<label for="ex-card-text" class="small muted" style="font-weight:400">
        Ваша відповідь ${exam ? "" : "(необов'язково — можна відповісти подумки)"}</label>
        <textarea id="ex-card-text" class="ex-input" rows="4" lang="de" spellcheck="false"></textarea>
      <button class="btn btn-primary btn-block" type="button" id="card-show">${exam ? "Далі →" : "Показати відповідь"}</button>
      <div id="card-answer" hidden>
        <div class="small muted" style="margin-top:12px">Еталонна відповідь:</div>
        <div class="answer-box model" lang="de">${escapeHtml(q.modelAnswer || "")}</div>
        ${q.explanation ? `<div class="small">💡 ${escapeHtml(q.explanation)}</div>` : ""}
        ${needsCheckHtml(q)}${q.source ? `<div class="small muted">📖 Джерело: ${escapeHtml(q.source)}</div>` : ""}
        <p class="small" style="margin:12px 0 6px"><strong>Наскільки ви знали відповідь?</strong></p>
        <div class="options options-3">
          <button type="button" class="option grade-yes" data-grade="correct">✓ Знаю</button>
          <button type="button" class="option grade-part" data-grade="almost">◐ Частково</button>
          <button type="button" class="option grade-no" data-grade="wrong">✗ Не знаю</button>
        </div>
      </div>`;

  const textarea = body.querySelector("#ex-card-text");

  const showBtn = body.querySelector("#card-show");
  showBtn.addEventListener("click", () => {
    const text = textarea.value.trim();
    if (exam) {
      done({ result: "pending", userAnswer: text, correctText: q.modelAnswer || "" });
      return;
    }
    textarea.readOnly = true;
    showBtn.hidden = true;
    const answer = body.querySelector("#card-answer");
    answer.hidden = false;
    answer.scrollIntoView({ behavior: "smooth", block: "nearest" });

    body.querySelectorAll("[data-grade]").forEach((g) => {
      g.addEventListener("click", () => done({
        result: g.dataset.grade,
        userAnswer: text || "(подумки)",
        correctText: q.modelAnswer || "",
        autoNext: true,
      }));
    });
  });
}

// Який рендерер для якого виду вправи
const RENDERERS = {
  card: renderCard,
  mc: renderMC,
  tf: renderTF,
  open: renderOpen,
  gap: renderGap,
  defgap: renderDefgap,
  match: renderMatch,
  "vocab-card": renderVocabCard,
  "vocab-choice": renderVocabChoice,
  "vocab-write": renderVocabWrite,
  "vocab-article": renderVocabArticle,
  "vocab-context": renderVocabContext,
};
