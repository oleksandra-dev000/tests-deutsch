// =========================================================
// app.js — запуск застосунку і перемикання між екранами
//
// Як це працює:
//  • у index.html є кілька <section class="screen">, видно лише одну;
//  • showScreen("назва") ховає всі інші й показує потрібну;
//  • назва поточного екрана записується в адресу (#learn, #questions …),
//    щоб після перезавантаження відкривався той самий екран.
// =========================================================

import * as storage from "./storage.js";
import { escapeHtml, toast } from "./ui.js";
import { buildItems, startSession, countVocabKind, VOCAB_MODES } from "./exercises.js";
import { renderEditor } from "./editor.js";
import { dueQuestions, mistakeQuestions } from "./srs.js";
import { renderStats } from "./stats.js";
import { renderSettings, backupReminder, backupBannerHtml, wireBackupBanner } from "./settings.js";
import { initTranslate, MY_DICT_TOPIC } from "./translate.js";

// Екрани, на які можна перейти з нижнього меню
const TAB_SCREENS = ["learn", "questions", "progress", "settings"];

let currentScreen = "learn";

// ---------------------------------------------------------
// Навігація
// ---------------------------------------------------------

/** Показує екран з назвою name і ховає решту */
export function showScreen(name) {
  const section = document.getElementById(`screen-${name}`);
  if (!section) return;

  document.querySelectorAll(".screen").forEach((s) => { s.hidden = s !== section; });

  // Підсвічуємо активну кнопку в нижньому меню
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    const active = btn.dataset.screen === name;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  // Заголовок у шапці
  document.getElementById("header-title").textContent = section.dataset.title || "";

  // Під час вправи ховаємо нижнє меню
  document.body.classList.toggle("in-exercise", name === "exercise");

  currentScreen = name;
  if (TAB_SCREENS.includes(name) && location.hash !== `#${name}`) {
    history.replaceState(null, "", `#${name}`);
  }
  window.scrollTo(0, 0);

  // Щоразу при відкритті екрана оновлюємо його вміст
  renderScreen(name);
}

/** Малює вміст екрана */
async function renderScreen(name) {
  try {
    if (name === "learn") await renderLearn();
    else if (name === "questions") await renderQuestions();
    else if (name === "progress") await renderProgress();
    else if (name === "settings") renderSettings(document.getElementById("settings-content"));
  } catch (err) {
    console.error(err);
    toast("Помилка: " + err.message);
  }
}

// ---------------------------------------------------------
// Екран «Навчання»
// ---------------------------------------------------------

/** Завантажує запитання і прогрес; повертає { all, byId } */
async function loadData() {
  const [all, progress] = await Promise.all([storage.getAllQuestions(), storage.getAllProgress()]);
  return { all, byId: new Map(progress.map((p) => [p.questionId, p])) };
}

// ---------- Фільтри (тема, тег, кількість) ----------

/**
 * Поточні фільтри (зберігаються в налаштуваннях, щоб не вибирати щоразу).
 * topics — список вибраних тем; порожній список = усі теми.
 */
function getFilters() {
  const saved = storage.getSettings().learnFilters || {};
  let topics = Array.isArray(saved.topics) ? saved.topics : [];
  // Раніше можна було вибрати лише одну тему (поле topic) — переносимо її у список
  if (!Array.isArray(saved.topics) && saved.topic) topics = [saved.topic];
  return { topics, count: saved.count ?? 20 };
}

/** Чи відкритий блок «Фільтри» (щоб не згортався після кожної позначки) */
let filtersOpen = false;

function setFilters(changes) {
  storage.saveSettings({ learnFilters: { ...getFilters(), ...changes } });
}

/**
 * Залишає лише запитання вибраних тем (якщо нічого не вибрано — усі).
 * Старе значення "group:Betriebsdienst" = усі теми, що починаються з "Betriebsdienst / ".
 */
function applyFilters(questions, f) {
  if (!f.topics.length) return questions;
  return questions.filter((q) => f.topics.some((t) => topicMatches(q.topic || "", t)));
}

function topicMatches(topic, filter) {
  if (filter.startsWith("group:")) {
    const g = filter.slice(6);
    return topic === g || topic.startsWith(g + " / ");
  }
  return topic === filter;
}

/** Група теми: частина до " / " (або "" для тем без групи) */
function groupOf(topic) {
  return topic.includes(" / ") ? topic.split(" / ")[0] : "";
}

/** HTML списку тем з позначками, згрупований: «Betriebsdienst — усе» + теми групи */
function topicChecklistHtml(topics, selected) {
  const byGroup = new Map();
  for (const t of topics) {
    const g = groupOf(t);
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(t);
  }
  const item = (t, label) => `
    <label class="topic-check"><input type="checkbox" class="lf-topic" value="${escapeHtml(t)}" ${selected.has(t) ? "checked" : ""}>
      <span>${escapeHtml(label)}</span></label>`;
  let html = "";
  for (const [g, list] of byGroup) {
    if (g && list.length > 1) {
      const n = list.filter((t) => selected.has(t)).length;
      html += `<div class="topic-group">
        <label class="topic-check topic-check-group"><input type="checkbox" class="lf-group" value="${escapeHtml(g)}"
          ${n === list.length ? "checked" : ""} ${n && n < list.length ? 'data-partial="1"' : ""}>
          <span><strong>${escapeHtml(g)}</strong> — усе</span></label>
        <div class="topic-group-items">${list.map((t) => item(t, t.slice(g.length + 3))).join("")}</div>
      </div>`;
    } else {
      html += list.map((t) => item(t, t)).join("");
    }
  }
  return html;
}

const COUNT_OPTIONS = [[10, "10"], [20, "20"], [30, "30"], [0, "усі"]];

async function renderLearn() {
  const { all, byId } = await loadData();
  const total = all.length;
  document.getElementById("welcome-card").hidden = total > 0;

  const box = document.getElementById("learn-content");
  if (total === 0) {
    box.innerHTML = "";
    return;
  }

  const settings = storage.getSettings();
  const f = getFilters();
  const topics = [...new Set(all.map((q) => q.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de"));
  // Старий вибір групи ("group:…") розгортаємо в її теми; теми, яких уже немає в базі, прибираємо
  const cleanTopics = [...new Set(f.topics.flatMap((t) => (t.startsWith("group:") ? topics.filter((x) => topicMatches(x, t)) : [t])))]
    .filter((t) => topics.includes(t));
  if (cleanTopics.length !== f.topics.length || cleanTopics.some((t, i) => t !== f.topics[i])) {
    f.topics = cleanTopics;
    setFilters({ topics: cleanTopics });
  }
  const selected = new Set(f.topics);

  const filtered = applyFilters(all, f);
  const due = dueQuestions(filtered, byId).length;
  const mistakes = mistakeQuestions(filtered, byId).length;
  const myWords = all.filter(isMyWord).length;
  const isFiltered = f.topics.length > 0;
  const topicSummary = !isFiltered ? "усі теми"
    : f.topics.length === 1 ? f.topics[0]
    : `${f.topics.length} ${f.topics.length < 5 ? "теми" : "тем"}`;
  const filterSummary = [topicSummary, f.count ? `по ${f.count}` : "усі питання"]
    .filter(Boolean).join(" · ");

  const modes = [
    ["test", "✅", "Тест"],
    ["match", "🔗", "Поєднання"],
    ["write", "✍️", "Письмово"],
    ["vocab", "🔤", "Слова"],
    ["card", "🗂", "Розгорнуті"],
    ["defgap", "🧩", "Визначення"],
    ["mixed", "🔀", "Змішаний"],
    ["mistakes", "❗", `Лише помилки${mistakes ? ` (${mistakes})` : ""}`],
    ["mydict", "⭐", `Мій словник${myWords ? ` (${myWords})` : ""}`],
  ];

  // Нагадування про резервну копію (якщо давно не було)
  const reminder = await backupReminder();

  box.innerHTML = `
    ${reminder ? backupBannerHtml(reminder) : ""}
    <div class="card">
      <button class="btn btn-primary btn-block btn-big" type="button" data-mode="review" ${due ? "" : "disabled"}>
        Почати повторення <span class="badge">${due}</span>
      </button>
      <p class="muted small" style="margin-top:8px">
        ${due ? "Запитання, яким настав час повторення (і нові)." : "На сьогодні все повторено 🎉 Можна потренуватися в будь-якому режимі."}
        <br>Усього запитань: ${total}${isFiltered ? ` · у фільтрі: ${filtered.length}` : ""}
      </p>
    </div>

    <details class="card filters" ${isFiltered || filtersOpen ? "open" : ""}>
      <summary><strong>Фільтри</strong> <span class="muted small">— ${escapeHtml(filterSummary)}</span></summary>
      <fieldset class="field topic-list">
        <legend>Теми <span class="muted small">(можна кілька; нічого не вибрано — усі теми)</span></legend>
        ${topicChecklistHtml(topics, selected)}
        ${isFiltered ? `<button type="button" class="btn btn-small" id="lf-clear">✕ Скинути вибір (усі теми)</button>` : ""}
      </fieldset>
      <fieldset class="field toggle-group count-group">
        <legend>Кількість питань у сесії</legend>
        ${COUNT_OPTIONS.map(([n, label]) => `
          <label class="toggle"><input type="radio" name="lf-count" value="${n}" ${n === f.count ? "checked" : ""}><span>${label}</span></label>`).join("")}
      </fieldset>
    </details>

    <div class="card">
      <h2>Режим</h2>
      <div class="mode-grid">
        ${modes.map(([id, icon, label]) => `
          <button class="btn" type="button" data-mode="${id}" ${id === "mistakes" && !mistakes ? "disabled" : ""}>
            <span class="mode-icon" aria-hidden="true">${icon}</span><span>${label}</span>
          </button>`).join("")}
      </div>
      <button class="btn btn-block" type="button" data-mode="exam" style="margin-top:10px">
        ⏱ Іспит <span class="muted small">(${settings.examMinutes} хв, без підказок)</span>
      </button>
    </div>
  `;

  box.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => onModeClick(btn.dataset.mode));
  });
  wireBackupBanner(box, renderLearn);

  // Зміна фільтрів — зберегти й перемалювати екран (оновляться лічильники)
  const details = box.querySelector("details.filters");
  details.addEventListener("toggle", () => { filtersOpen = details.open; });
  // Позначка «група — усе» у проміжному стані (вибрано частину тем групи)
  box.querySelectorAll(".lf-group[data-partial]").forEach((c) => { c.indeterminate = true; });
  const saveTopics = (list) => { filtersOpen = true; setFilters({ topics: list }); renderLearn(); };
  box.querySelectorAll(".lf-topic").forEach((c) => c.addEventListener("change", () => {
    saveTopics([...box.querySelectorAll(".lf-topic:checked")].map((x) => x.value));
  }));
  box.querySelectorAll(".lf-group").forEach((c) => c.addEventListener("change", () => {
    const g = c.value;
    const inGroup = topics.filter((t) => groupOf(t) === g);
    const rest = f.topics.filter((t) => groupOf(t) !== g);
    saveTopics(c.checked ? [...rest, ...inGroup] : rest);
  }));
  box.querySelector("#lf-clear")?.addEventListener("click", () => saveTopics([]));
  box.querySelectorAll('input[name="lf-count"]').forEach((r) => {
    r.addEventListener("change", () => { setFilters({ count: Number(r.value) }); renderLearn(); });
  });
}

/** Натиснули кнопку режиму на головному екрані */
async function onModeClick(mode) {
  if (mode === "vocab") {
    showVocabModes();
    return;
  }
  if (mode === "mydict") {
    showMyDict();
    return;
  }
  startMode(mode);
}

/**
 * Запускає сесію в режимі mode (для слів — з конкретним vocabMode).
 * Враховує фільтри (тема, тег, кількість).
 */
async function startMode(mode, vocabMode = "mixed") {
  const { all, byId } = await loadData();
  const settings = storage.getSettings();
  const f = getFilters();
  const filtered = applyFilters(all, f);

  let items;
  const options = { allQuestions: all, vocabMode, limit: f.count, shuffleOrder: settings.shuffleQuestions };

  if (mode === "review") {
    // Повторення: усі типи; спершу найдавніше «прострочені» (порядок не перемішуємо)
    items = buildItems({ ...options, questions: dueQuestions(filtered, byId), mode: "mixed", shuffleOrder: false });
  } else if (mode === "mistakes") {
    items = buildItems({ ...options, questions: mistakeQuestions(filtered, byId), mode: "mixed" });
  } else if (mode === "exam") {
    // В іспиті картку з самооцінкою не показуємо — там немає перевірки
    items = buildItems({ ...options, questions: filtered, mode: "mixed", shuffleOrder: true, excludeKinds: ["vocab-card"] });
  } else {
    items = buildItems({ ...options, questions: filtered, mode });
  }

  if (!items.length) {
    toast(applyFilters(all, f).length < all.length
      ? "Немає запитань для цього режиму з вибраними фільтрами"
      : "У базі немає запитань для цього режиму");
    return;
  }

  if (mode === "exam" && !confirm(`Почати іспит?\n\nЗапитань: ${items.length}\nЧас: ${settings.examMinutes} хв\n\nПідказки й правильні відповіді — лише в кінці.`)) return;

  showScreen("exercise");
  startSession({
    items,
    allQuestions: all,
    mode,
    onExit: () => showScreen("learn"),
    examMinutes: mode === "exam" ? settings.examMinutes : 0,
    requeueWrong: mode === "review",   // помилки в повторенні — ще раз у кінці сесії
  });
}

/**
 * Тренування конкретних запитань (напр. «Тренувати ці» на екрані статистики).
 * Експортується, щоб інші модулі могли запускати сесію.
 */
export async function startCustomSession(questions, mode = "custom") {
  const all = await storage.getAllQuestions();
  const items = buildItems({ questions, allQuestions: all, mode: "mixed", limit: 0, shuffleOrder: true });
  if (!items.length) { toast("Немає запитань для тренування"); return; }
  showScreen("exercise");
  startSession({ items, allQuestions: all, mode, onExit: () => showScreen("learn") });
}

/** Показує вибір режиму для слів (Картка, Вибір, Письмово, Артикль, Контекст) */
async function showVocabModes() {
  const old = document.getElementById("vocab-modes");
  if (old) { old.remove(); return; }  // повторне натискання — сховати

  const all = applyFilters(await storage.getAllQuestions(), getFilters());
  const vocabTotal = all.filter((q) => q.type === "vocab").length;
  if (!vocabTotal) { toast("Немає слів (з урахуванням фільтрів)"); return; }

  const rows = Object.entries(VOCAB_MODES).map(([kind, label]) =>
    [kind, label, countVocabKind(all, kind)]);

  const wrap = document.createElement("div");
  wrap.className = "vocab-modes";
  wrap.id = "vocab-modes";
  wrap.innerHTML = `
    <h3>Як тренувати слова?</h3>
    <button class="btn btn-block btn-primary" type="button" data-vmode="mixed">🔀 Змішано <span class="badge">${vocabTotal}</span></button>
    ${rows.map(([kind, label, n]) => `
      <button class="btn btn-block" type="button" data-vmode="${kind}" ${n ? "" : "disabled"}>
        ${escapeHtml(label)} <span class="badge">${n}</span>
      </button>`).join("")}`;
  document.querySelector('#learn-content [data-mode="exam"]').after(wrap);
  wrap.querySelectorAll("[data-vmode]").forEach((b) => {
    b.addEventListener("click", () => startMode("vocab", b.dataset.vmode));
  });
  wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------------------------------------------------------
// «Мій словник» — слова, позначені ⭐ у віконці перекладу
// ---------------------------------------------------------

/** Чи це слово з «Мого словника» */
function isMyWord(q) {
  return q.type === "vocab" && q.topic === MY_DICT_TOPIC;
}

/** Показує (або ховає) панель «Мій словник»: список слів і режими тренування */
async function showMyDict(keepOpen = false) {
  const old = document.getElementById("my-dict");
  if (old && !keepOpen) { old.remove(); return; }

  const all = await storage.getAllQuestions();
  const mine = all.filter(isMyWord).sort((a, b) => a.de.localeCompare(b.de, "de"));
  const allVocab = all.filter((q) => q.type === "vocab").length;

  const wrap = old || document.createElement("div");
  wrap.className = "vocab-modes";
  wrap.id = "my-dict";
  if (!mine.length) {
    wrap.innerHTML = `
      <h3>⭐ Мій словник</h3>
      <p class="small">Тут поки порожньо. Під час вправ натисніть на будь-яке німецьке слово —
        з'явиться переклад і кнопка <strong>«⭐ До мого словника»</strong>.</p>
      <p class="muted small">Щоб перекласти слово у варіантах відповіді, спершу ввімкніть режим перекладу — кнопка 🔤 над вправою.</p>`;
  } else {
    // Скільки слів підходить для кожного режиму (вибір — якщо загалом слів ≥ 3)
    const counts = Object.fromEntries(Object.keys(VOCAB_MODES).map((k) =>
      [k, k === "vocab-choice" ? (allVocab >= 3 ? mine.length : 0) : countVocabKind(mine, k)]));
    wrap.innerHTML = `
      <h3>⭐ Мій словник <span class="badge">${mine.length}</span></h3>
      <button class="btn btn-block btn-primary" type="button" data-my="mixed">🔀 Змішано <span class="badge">${mine.length}</span></button>
      ${Object.entries(VOCAB_MODES).map(([kind, label]) => `
        <button class="btn btn-block" type="button" data-my="${kind}" ${counts[kind] ? "" : "disabled"}>
          ${escapeHtml(label)} <span class="badge">${counts[kind]}</span>
        </button>`).join("")}
      <details class="my-dict-list" style="margin-top:12px">
        <summary>Переглянути слова</summary>
        <ul class="plain-list">
          ${mine.map((q) => `
            <li class="my-word">
              <span><strong lang="de">${escapeHtml(q.de)}</strong> — <span lang="ru">${escapeHtml((q.ru || []).join(", "))}</span></span>
              <button class="icon-btn" type="button" data-del="${escapeHtml(q.id)}" aria-label="Видалити ${escapeHtml(q.de)}" title="Видалити">🗑</button>
            </li>`).join("")}
        </ul>
      </details>`;
    wrap.querySelectorAll("[data-my]").forEach((b) => b.addEventListener("click", () => startMyDict(b.dataset.my)));
    wrap.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      const q = mine.find((x) => x.id === b.dataset.del);
      if (!confirm(`Видалити «${q.de}» з мого словника? Прогрес цього слова теж зникне.`)) return;
      await storage.deleteQuestion(q.id);
      toast("Слово видалено");
      await renderLearn();
      await showMyDict();
      document.querySelector("#my-dict .my-dict-list")?.setAttribute("open", "");
    }));
  }
  if (!old) {
    document.getElementById("vocab-modes")?.remove();
    document.querySelector('#learn-content [data-mode="exam"]').after(wrap);
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

/** Тренування слів «Мого словника» у вибраному режимі */
async function startMyDict(vocabMode) {
  const all = await storage.getAllQuestions();
  // Лише слова, для яких цей режим можливий (напр. «Артикль» — тільки іменники з артиклем)
  const mine = all.filter(isMyWord)
    .filter((q) => vocabMode === "mixed" || vocabMode === "vocab-choice" || countVocabKind([q], vocabMode) > 0);
  const items = buildItems({
    questions: mine, allQuestions: all, mode: "vocab", vocabMode,
    limit: getFilters().count, shuffleOrder: true,
  });
  if (!items.length) { toast("У моєму словнику ще немає слів"); return; }
  showScreen("exercise");
  startSession({ items, allQuestions: all, mode: "mydict", onExit: () => showScreen("learn") });
}

// ---------------------------------------------------------
// Екран «Запитання» — увесь код у editor.js
// ---------------------------------------------------------

async function renderQuestions() {
  renderEditor(document.getElementById("questions-content"));
}

// ---------------------------------------------------------
// Екран «Прогрес» — увесь код у stats.js
// ---------------------------------------------------------

async function renderProgress() {
  await renderStats(document.getElementById("progress-content"), {
    onTrain: (questions) => startCustomSession(questions),
  });
}


// ---------------------------------------------------------
// Перший запуск: «Завантажити приклади» / «Почати з порожнього»
// ---------------------------------------------------------

function setupWelcome() {
  document.getElementById("btn-load-starter").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const n = await storage.loadStarter();
      toast(`Завантажено прикладів: ${n}`);
      renderLearn();
    } catch (err) {
      console.error(err);
      toast("Не вдалося завантажити приклади: " + err.message, 4000);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-start-empty").addEventListener("click", () => {
    showScreen("questions");
  });
}

// ---------------------------------------------------------
// Критична помилка (напр. браузер не дає доступу до бази)
// ---------------------------------------------------------

function showFatal(html) {
  const box = document.getElementById("fatal-error");
  box.innerHTML = html;
  box.hidden = false;
  document.getElementById("main").hidden = true;
}

// ---------------------------------------------------------
// Офлайн-режим: service worker (sw.js) і банер «Доступна нова версія»
// ---------------------------------------------------------

function setupServiceWorker() {
  // file:// або старий браузер — офлайн-режиму не буде, але застосунок працює
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;

  const banner = document.getElementById("update-banner");
  let waitingWorker = null;

  // Нова версія вже завантажена й чекає — показати банер
  const showUpdate = (worker) => {
    waitingWorker = worker;
    banner.hidden = false;
  };

  document.getElementById("btn-update").addEventListener("click", () => {
    if (!waitingWorker) return;
    document.getElementById("btn-update").disabled = true;
    waitingWorker.postMessage("SKIP_WAITING"); // → нова версія вмикається
  });

  // Коли нова версія ввімкнулась — перезавантажити сторінку (один раз)
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });

  navigator.serviceWorker.register("./sw.js").then((reg) => {
    // Оновлення могло завантажитись ще під час минулого відкриття
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);

    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        // controller є → це не перше встановлення, а саме оновлення
        if (worker.state === "installed" && navigator.serviceWorker.controller) showUpdate(worker);
      });
    });

    // Перевіряти оновлення, коли застосунок знову відкривають (і раз на годину)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((err) => console.warn("Service worker не зареєстровано:", err));
}

// ---------------------------------------------------------
// Запуск
// ---------------------------------------------------------

async function init() {
  if (!storage.isIndexedDBAvailable()) {
    showFatal(`<h2>Не вдається зберігати дані</h2>
      <p>Цей браузер не підтримує сховище IndexedDB або воно вимкнене
      (наприклад, у режимі «інкогніто» в деяких браузерах).</p>
      <p>Відкрийте застосунок у звичайному вікні Chrome, Edge, Firefox або Safari.</p>`);
    return;
  }

  try {
    await storage.openDB();
  } catch (err) {
    console.error(err);
    showFatal(`<h2>Не вдалося відкрити базу даних</h2>
      <p>${escapeHtml(err.message || String(err))}</p>
      <p>Спробуйте закрити інші вкладки з цим застосунком і перезавантажити сторінку.</p>`);
    return;
  }

  // Просимо браузер не видаляти дані (результат не важливий для роботи)
  storage.requestPersistentStorage();
  initTranslate();

  // Версія 2: перевести вже збережені запитання в новий формат (без тегів, переклад у полі ru)
  try {
    await storage.migrateStoredQuestions();
    await storage.refreshStarterExamples();
  } catch (err) {
    console.error("Не вдалося оновити формат запитань:", err);
  }

  // Нижнє меню
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => showScreen(btn.dataset.screen));
  });
  // Кнопка ⚙ у шапці
  document.getElementById("btn-settings").addEventListener("click", () => showScreen("settings"));

  setupWelcome();
  setupServiceWorker();

  // Якщо адресу змінили вручну (напр. кнопка «Назад» браузера) — показати відповідний екран
  window.addEventListener("hashchange", () => {
    const name = location.hash.slice(1);
    if (TAB_SCREENS.includes(name) && name !== currentScreen) showScreen(name);
  });

  // Відкриваємо екран з адреси (#questions …) або головний
  const fromHash = location.hash.slice(1);
  showScreen(TAB_SCREENS.includes(fromHash) ? fromHash : "learn");
}

init();
