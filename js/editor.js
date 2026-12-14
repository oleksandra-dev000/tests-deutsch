// =========================================================
// editor.js — вкладка «Запитання»: список, форма, масове додавання
//
// Вкладка має кілька «видів» (view):
//   list      — список усіх запитань з пошуком і фільтрами
//   form      — форма створення / редагування одного запитання
//   bulkVocab — масове додавання слів (рядки «die Behörde; установа»)
//   bulkMc    — масове додавання тестів (? запитання / + правильний / - неправильний)
// =========================================================

import * as storage from "./storage.js";
import { escapeHtml, toast, TYPE_NAMES, questionTitle, fileToDataUrl, needsCheck } from "./ui.js";

const ARTICLES = ["der", "die", "das"];
const MATCH_DEFAULT_PROMPT = "Поєднайте слово з перекладом";

let container = null;          // куди малюємо (div#questions-content)
let listState = { search: "", topic: "", type: "" }; // пам'ятаємо фільтри між переходами
let lastTopic = "";            // тема останнього збереженого запитання (підставляється в нове)
let lastType = "mc";           // тип останнього створеного запитання

/** Точка входу: викликається з app.js при відкритті вкладки */
export function renderEditor(el) {
  container = el;
  showList();
}

/** Короткий запис: екранування для атрибутів value="" */
const v = (x) => escapeHtml(x ?? "");

/** Список усіх тем (для автодоповнення і фільтра) */
function topicsOf(questions) {
  return [...new Set(questions.map((q) => q.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de"));
}

/** <datalist> з темами — браузер сам показує підказки під полем */
function topicDatalist(topics) {
  return `<datalist id="topics-list">${topics.map((t) => `<option value="${v(t)}">`).join("")}</datalist>`;
}

// =========================================================
// 1. СПИСОК
// =========================================================

async function showList() {
  const questions = await storage.getAllQuestions();
  questions.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || ""))); // нові зверху
  const topics = topicsOf(questions);

  container.innerHTML = `
    <div class="card">
      <button class="btn btn-primary btn-block btn-big" type="button" id="ed-add">+ Додати запитання</button>
      <button class="btn btn-block" type="button" id="ed-pools" style="margin-top:10px">📦 Готові набори запитань</button>
      <div class="btn-row" style="margin-top:10px">
        <button class="btn" type="button" id="ed-bulk-vocab">📥 Масово: слова</button>
        <button class="btn" type="button" id="ed-bulk-mc">📥 Масово: тести</button>
      </div>
    </div>

    <div class="card">
      <div class="field">
        <label for="q-search">Пошук</label>
        <input type="search" id="q-search" placeholder="Введіть слово…" autocomplete="off" value="${v(listState.search)}">
      </div>
      <div class="filter-row">
        <div class="field">
          <label for="q-filter-topic">Тема</label>
          <select id="q-filter-topic">
            <option value="">Усі теми</option>
            ${topics.map((t) => `<option value="${v(t)}" ${t === listState.topic ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="q-filter-type">Тип</label>
          <select id="q-filter-type">
            <option value="">Усі типи</option>
            ${Object.entries(TYPE_NAMES).map(([k, name]) => `<option value="${k}" ${k === listState.type ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
            <option value="__check" ${listState.type === "__check" ? "selected" : ""}>⚠ Варто перевірити</option>
          </select>
        </div>
      </div>
      <p class="muted small" id="q-count"></p>
      <ul class="q-list" id="q-list"></ul>
    </div>
  `;

  const list = container.querySelector("#q-list");
  const count = container.querySelector("#q-count");

  function draw() {
    const f = listState.search.trim().toLocaleLowerCase("de");
    const shown = questions.filter((q) =>
      (!listState.topic || q.topic === listState.topic)
      && (!listState.type || q.type === listState.type || (listState.type === "__check" && needsCheck(q)))
      && (!f || JSON.stringify(q).toLocaleLowerCase("de").includes(f)));
    count.textContent = questions.length
      ? `Показано: ${shown.length} з ${questions.length}`
      : "Запитань ще немає — натисніть «+ Додати запитання».";
    list.innerHTML = shown.map((q) => `
      <li class="q-item">
        <span class="q-type">${escapeHtml(TYPE_NAMES[q.type] || q.type)}</span>
        <span class="q-text">
          <span lang="de">${needsCheck(q) ? '<span title="Відповідь варто перевірити">⚠ </span>' : ""}${q.image ? "🖼 " : ""}${escapeHtml(questionTitle(q))}</span>
          <span class="q-topic">${escapeHtml(q.topic || "без теми")}</span>
          <span class="q-actions">
            <button class="btn btn-small" type="button" data-act="edit" data-id="${v(q.id)}">✏️ Змінити</button>
            <button class="btn btn-small" type="button" data-act="dup" data-id="${v(q.id)}">⧉ Копія</button>
            <button class="btn btn-small btn-danger" type="button" data-act="del" data-id="${v(q.id)}">🗑</button>
          </span>
        </span>
      </li>`).join("");
  }
  draw();

  container.querySelector("#q-search").addEventListener("input", (e) => { listState.search = e.target.value; draw(); });
  container.querySelector("#q-filter-topic").addEventListener("change", (e) => { listState.topic = e.target.value; draw(); });
  container.querySelector("#q-filter-type").addEventListener("change", (e) => { listState.type = e.target.value; draw(); });

  container.querySelector("#ed-add").addEventListener("click", () => showForm(null));
  container.querySelector("#ed-bulk-vocab").addEventListener("click", showBulkVocab);
  container.querySelector("#ed-bulk-mc").addEventListener("click", showBulkMc);
  container.querySelector("#ed-pools").addEventListener("click", showPools);

  // Кнопки біля кожного запитання (один обробник на весь список)
  list.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const q = questions.find((x) => x.id === btn.dataset.id);
    if (!q) return;
    if (btn.dataset.act === "edit") showForm(q);
    else if (btn.dataset.act === "dup") {
      // копія відкривається у формі як НОВЕ запитання (збережеться лише після «Зберегти»)
      const copy = structuredClone(q);
      delete copy.id; delete copy.created; delete copy.updated;
      showForm(copy, { isCopy: true });
    } else if (btn.dataset.act === "del") {
      if (!confirm(`Видалити запитання?\n\n«${questionTitle(q)}»\n\nРазом з ним видалиться його прогрес. Скасувати це не можна.`)) return;
      await storage.deleteQuestion(q.id);
      toast("Запитання видалено");
      showList();
    }
  });
}

// =========================================================
// 2. ФОРМА
// =========================================================

/**
 * Показує форму.
 *  q = null → нове запитання; q з id → редагування; q без id → копія
 */
async function showForm(q, { isCopy = false } = {}) {
  const editing = !!(q && q.id);
  const draft = q ? structuredClone(q) : { type: lastType, topic: lastTopic };
  const topics = topicsOf(await storage.getAllQuestions());
  const title = editing ? "Редагування" : isCopy ? "Копія запитання" : "Нове запитання";

  container.innerHTML = `
    <form class="card editor-form" id="q-form" novalidate>
      <div class="form-head">
        <button class="btn btn-small" type="button" id="f-back">← Назад</button>
        <h2>${title}</h2>
      </div>

      <div class="field">
        <label for="f-type">Тип вправи</label>
        <select id="f-type">
          ${Object.entries(TYPE_NAMES).map(([k, name]) => `<option value="${k}" ${k === draft.type ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
        </select>
      </div>

      <div id="f-specific"></div>

      <div class="field">
        <label for="f-topic">Тема</label>
        <input type="text" id="f-topic" list="topics-list" value="${v(draft.topic)}" placeholder="напр. Eisenbahn / Signale" autocomplete="off">
        ${topicDatalist(topics)}
      </div>
      <label class="check-line">
        <input type="checkbox" id="f-needs-check" ${needsCheck(draft) ? "checked" : ""}>
        <span>⚠ Відповідь варто перевірити <span class="muted small" style="font-weight:400">(покажеться попередження)</span></span>
      </label>
      <div class="field">
        <label for="f-expl">Пояснення <span class="muted small">(показується після відповіді)</span></label>
        <textarea id="f-expl" rows="3" lang="de">${escapeHtml(draft.explanation || "")}</textarea>
      </div>
      <div class="field">
        <label for="f-source">Джерело <span class="muted small">(звідки відповідь, напр. Ril 408.2471 Abs. 3)</span></label>
        <input type="text" id="f-source" value="${v(draft.source)}" lang="de">
      </div>
      <div class="field">
        <label for="f-image-file">Картинка <span class="muted small">(необов&#39;язково: сигнал, схема…)</span></label>
        <div id="f-image-preview">${draft.image ? `<img class="q-image" src="${v(draft.image)}" alt="Картинка запитання">` : ""}</div>
        <div class="btn-row">
          <label class="btn btn-small file-btn">📷 ${draft.image ? "Замінити" : "Вибрати"} картинку
            <input type="file" id="f-image-file" accept="image/*" hidden>
          </label>
          <button class="btn btn-small btn-danger" type="button" id="f-image-remove" ${draft.image ? "" : "hidden"}>Прибрати картинку</button>
        </div>
      </div>

      <div id="f-errors" class="form-errors" role="alert" hidden></div>

      <div class="btn-row">
        <button class="btn btn-primary" type="submit">💾 Зберегти</button>
        ${editing ? "" : `<button class="btn" type="button" id="f-save-more">Зберегти й додати ще</button>`}
      </div>
    </form>
  `;

  const form = container.querySelector("#q-form");
  const specific = form.querySelector("#f-specific");
  const typeSelect = form.querySelector("#f-type");

  specific.innerHTML = specificHtml(draft);
  wireSpecific(specific, draft.type);

  // Зміна типу: зберігаємо вже введене (запитання, пояснення) і перемальовуємо частину форми
  typeSelect.addEventListener("change", () => {
    const current = collectSpecific(specific, draft.type);
    Object.assign(draft, current, { type: typeSelect.value });
    specific.innerHTML = specificHtml(draft);
    wireSpecific(specific, draft.type);
  });

  form.querySelector("#f-back").addEventListener("click", showList);

  // Картинка: вибрати файл → зменшити → показати попередній перегляд
  let image = draft.image || "";
  const preview = form.querySelector("#f-image-preview");
  const removeImg = form.querySelector("#f-image-remove");
  form.querySelector("#f-image-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      image = await fileToDataUrl(file);
      preview.innerHTML = `<img class="q-image" src="${v(image)}" alt="Картинка запитання">`;
      removeImg.hidden = false;
    } catch (err) {
      toast(err.message);
    }
    e.target.value = "";
  });
  removeImg.addEventListener("click", () => {
    image = "";
    preview.innerHTML = "";
    removeImg.hidden = true;
  });

  async function save(andMore) {
    const type = typeSelect.value;
    const question = {
      // при редагуванні зберігаємо лише id і дату створення, решту беремо з форми
      // (щоб очищені поля справді очищались)
      ...(editing ? { id: q.id, created: q.created } : {}),
      ...collectSpecific(specific, type),
      type,
      topic: form.querySelector("#f-topic").value.trim(),
      needsCheck: form.querySelector("#f-needs-check").checked,
      explanation: form.querySelector("#f-expl").value.trim(),
      source: form.querySelector("#f-source").value.trim(),
      image,
    };
    for (const f of ["explanation", "source", "image", "needsCheck"]) if (!question[f]) delete question[f];
    removeOtherTypeFields(question);

    const errors = validate(question);
    const errBox = form.querySelector("#f-errors");
    if (errors.length) {
      errBox.innerHTML = `<strong>Перевірте, будь ласка:</strong><ul>${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>`;
      errBox.hidden = false;
      errBox.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    errBox.hidden = true;

    await storage.saveQuestion(question);
    lastTopic = question.topic;
    lastType = type;
    toast(editing ? "Зміни збережено" : "Запитання додано");
    if (andMore) showForm({ type, topic: question.topic });
    else showList();
  }

  form.addEventListener("submit", (e) => { e.preventDefault(); save(false); });
  const more = form.querySelector("#f-save-more");
  if (more) more.addEventListener("click", () => save(true));

  window.scrollTo(0, 0);
}

/** Розділяє «a, b, c» на ["a","b","c"] (порожні прибирає) */
function splitList(text, sep = ",") {
  return String(text || "").split(sep).map((s) => s.trim()).filter(Boolean);
}

/** Прибирає поля, які не стосуються вибраного типу (після зміни типу) */
function removeOtherTypeFields(q) {
  const keep = {
    mc: ["prompt", "options", "correct", "multiple"],
    tf: ["prompt", "answer", "proposedAnswer"],
    match: ["prompt", "pairs"],
    open: ["prompt", "answers", "tolerance", "requireArticle", "keywords"],
    gap: ["prompt", "answers", "tolerance"],
    vocab: ["de", "article", "plural", "ru", "example", "exampleRu", "alt", "tolerance"],
    card: ["prompt", "modelAnswer"],
    defgap: ["term", "prompt", "distractors"],
  }[q.type] || [];
  const all = ["prompt", "options", "correct", "multiple", "answer", "proposedAnswer", "pairs", "answers",
    "tolerance", "requireArticle", "keywords", "de", "article", "plural", "ru", "example", "exampleRu", "alt", "modelAnswer",
    "term", "distractors"];
  for (const f of all) if (!keep.includes(f)) delete q[f];
}

// ---------- HTML частини форми, що залежить від типу ----------

/** Рядок зі списку (варіант / відповідь / пара) з кнопкою видалення */
function rowHtml(kind, data = {}) {
  const del = `<button type="button" class="icon-btn row-del" aria-label="Видалити рядок" title="Видалити">✕</button>`;
  if (kind === "option") {
    return `<div class="edit-row" data-row="option">
      <label class="check-label" title="Правильний варіант">
        <input type="checkbox" class="opt-correct" ${data.correct ? "checked" : ""}>
        <span class="check-text">✓</span>
      </label>
      <input type="text" class="opt-text" value="${v(data.text)}" placeholder="Варіант відповіді" lang="de">
      ${del}
    </div>`;
  }
  if (kind === "answer") {
    return `<div class="edit-row" data-row="answer">
      <input type="text" class="ans-text" value="${v(data.text)}" placeholder="Прийнятна відповідь" lang="de">
      ${del}
    </div>`;
  }
  if (kind === "pair") {
    return `<div class="edit-row edit-row-pair" data-row="pair">
      <input type="text" class="pair-left" value="${v(data.left)}" placeholder="Ліворуч (напр. слово)" lang="de">
      <input type="text" class="pair-right" value="${v(data.right)}" placeholder="Праворуч (напр. переклад)">
      ${del}
    </div>`;
  }
  return "";
}

/** Вибір рівня допуску */
function toleranceHtml(value) {
  const opts = [["", "Як у налаштуваннях"], ["strict", "Суворо (без помилок)"], ["normal", "Звичайно"], ["lenient", "М'яко"]];
  return `<div class="field">
    <label for="f-tolerance">Допуск помилок</label>
    <select id="f-tolerance">${opts.map(([k, n]) => `<option value="${k}" ${k === (value || "") ? "selected" : ""}>${n}</option>`).join("")}</select>
  </div>`;
}

function promptField(label, value, placeholder = "", rows = 2) {
  return `<div class="field">
    <label for="f-prompt">${label}</label>
    <textarea id="f-prompt" rows="${rows}" lang="de" placeholder="${v(placeholder)}">${escapeHtml(value || "")}</textarea>
  </div>`;
}

function specificHtml(d) {
  switch (d.type) {
    case "mc": {
      const options = d.options && d.options.length ? d.options : ["", "", "", ""];
      const correct = new Set(d.correct || []);
      return promptField("Запитання", d.prompt)
        + `<div class="field">
            <label>Варіанти <span class="muted small">(позначте ✓ правильні — можна кілька)</span></label>
            <div id="rows-option">${options.map((t, i) => rowHtml("option", { text: t, correct: correct.has(i) })).join("")}</div>
            <button type="button" class="btn btn-small" data-add="option">+ Варіант</button>
          </div>`;
    }
    case "tf":
      return promptField("Твердження (або запитання)", d.prompt)
        + `<div class="field">
            <label for="f-proposed">Запропонована відповідь <span class="muted small">(необов'язково: якщо вище запитання, а тут — відповідь для оцінки)</span></label>
            <input type="text" id="f-proposed" value="${v(d.proposedAnswer)}" lang="de">
          </div>
          <fieldset class="field toggle-group">
            <legend>Це твердження / відповідь…</legend>
            <label class="toggle"><input type="radio" name="f-answer" value="true" ${d.answer === true ? "checked" : ""}><span>✓ Richtig</span></label>
            <label class="toggle"><input type="radio" name="f-answer" value="false" ${d.answer === false ? "checked" : ""}><span>✗ Falsch</span></label>
          </fieldset>`;
    case "match": {
      const pairs = d.pairs && d.pairs.length ? d.pairs : [["", ""], ["", ""], ["", ""]];
      return `<div class="field">
          <label for="f-prompt">Завдання</label>
          <input type="text" id="f-prompt" value="${v(d.prompt || MATCH_DEFAULT_PROMPT)}">
        </div>
        <div class="field">
          <label>Пари <span class="muted small">(більше 6 — покажуться кількома раундами)</span></label>
          <div id="rows-pair">${pairs.map((p) => rowHtml("pair", { left: p[0], right: p[1] })).join("")}</div>
          <button type="button" class="btn btn-small" data-add="pair">+ Пара</button>
        </div>`;
    }
    case "open":
    case "gap": {
      const answers = d.answers && d.answers.length ? d.answers : [""];
      const isGap = d.type === "gap";
      return promptField(
        isGap ? "Речення з пропуском" : "Запитання",
        d.prompt,
        isGap ? "Ich ___ seit drei Jahren in Deutschland." : "",
      )
        + (isGap ? `<p class="muted small" style="margin-top:-8px">Місце пропуску позначте трьома підкресленнями: <code>___</code></p>` : "")
        + `<div class="field">
            <label>Прийнятні відповіді <span class="muted small">(усі правильні варіанти)</span></label>
            <div id="rows-answer">${answers.map((t) => rowHtml("answer", { text: t })).join("")}</div>
            <button type="button" class="btn btn-small" data-add="answer">+ Варіант відповіді</button>
          </div>`
        + toleranceHtml(d.tolerance)
        + (isGap ? "" : `
          <label class="check-line"><input type="checkbox" id="f-require-article" ${d.requireArticle ? "checked" : ""}> Артикль обов'язковий</label>
          <div class="field">
            <label for="f-keywords">Ключові слова <span class="muted small">(через кому, необов'язково — для довгих відповідей)</span></label>
            <input type="text" id="f-keywords" value="${v((d.keywords || []).join(", "))}" lang="de">
          </div>`);
    }
    case "defgap":
      return `<div class="field">
          <label for="f-term">Термін</label>
          <input type="text" id="f-term" value="${v(d.term)}" lang="de" placeholder="Sperrfahrten" autocomplete="off">
        </div>
        <div class="field">
          <label for="f-prompt">Визначення</label>
          <textarea id="f-prompt" rows="5" lang="de" placeholder="Sperrfahrten sind {Züge} oder {Kleinwagenfahrten}, die in ein {Gleis} der freien Strecke eingelassen werden, das {gesperrt} ist.">${escapeHtml(d.prompt || "")}</textarea>
          <p class="muted small">Слова, які треба вставити, візьміть у фігурні дужки: <code>{Gleis}</code></p>
        </div>
        <div class="field">
          <label for="f-distractors">Зайві слова-«пастки» <span class="muted small">(через кому, необов'язково)</span></label>
          <input type="text" id="f-distractors" value="${v((d.distractors || []).join(", "))}" lang="de" placeholder="Rangierfahrten, geräumt">
        </div>`;
    case "card":
      return promptField("Запитання", d.prompt, "", 3)
        + `<div class="field">
            <label for="f-model">Еталонна відповідь <span class="muted small">(можна кілька рядків, списком)</span></label>
            <textarea id="f-model" rows="7" lang="de">${escapeHtml(d.modelAnswer || "")}</textarea>
          </div>`;
    case "vocab":
      return `<div class="field">
          <label for="f-de">Слово німецькою <span class="muted small">(з артиклем, напр. die Behörde)</span></label>
          <input type="text" id="f-de" value="${v(d.de)}" lang="de" autocomplete="off">
        </div>
        <div class="filter-row">
          <div class="field">
            <label for="f-article">Артикль</label>
            <select id="f-article">
              <option value="">— немає —</option>
              ${ARTICLES.map((a) => `<option value="${a}" ${a === d.article ? "selected" : ""}>${a}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="f-plural">Множина</label>
            <input type="text" id="f-plural" value="${v(d.plural)}" lang="de" placeholder="die Behörden">
          </div>
        </div>
        <div class="field">
          <label for="f-ru">Переклад російською <span class="muted small">(кілька — через кому)</span></label>
          <input type="text" id="f-ru" lang="ru" value="${v((Array.isArray(d.ru) ? d.ru : [d.ru || ""]).filter(Boolean).join(", "))}">
        </div>
        <div class="field">
          <label for="f-example">Приклад речення</label>
          <input type="text" id="f-example" value="${v(d.example)}" lang="de">
        </div>
        <div class="field">
          <label for="f-example-ru">Переклад прикладу (російською)</label>
          <input type="text" id="f-example-ru" lang="ru" value="${v(d.exampleRu)}">
        </div>
        <div class="field">
          <label for="f-alt">Інші прийнятні написання <span class="muted small">(через кому, необов'язково)</span></label>
          <input type="text" id="f-alt" value="${v((d.alt || []).join(", "))}" lang="de">
        </div>`;
    default:
      return "";
  }
}

/** Кнопки «+ рядок», «✕» і автоартикль */
function wireSpecific(root, type) {
  root.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    if (add) {
      const kind = add.dataset.add;
      const rows = root.querySelector(`#rows-${kind}`);
      rows.insertAdjacentHTML("beforeend", rowHtml(kind));
      rows.lastElementChild.querySelector("input[type=text]").focus();
      return;
    }
    const del = e.target.closest(".row-del");
    if (del) {
      const row = del.closest(".edit-row");
      const rows = row.parentElement;
      if (rows.children.length <= 1) { toast("Має залишитись хоча б один рядок"); return; }
      row.remove();
    }
  });

  // Для слова: якщо написали «die Behörde» — артикль вибирається сам
  if (type === "vocab") {
    const de = root.querySelector("#f-de");
    const art = root.querySelector("#f-article");
    de.addEventListener("input", () => {
      const first = de.value.trim().split(/\s+/)[0].toLowerCase();
      if (ARTICLES.includes(first)) art.value = first;
    });
  }
}

/** Зчитує з форми поля, що залежать від типу */
function collectSpecific(root, type) {
  const val = (sel) => (root.querySelector(sel)?.value ?? "").trim();
  const out = {};
  if (root.querySelector("#f-prompt")) out.prompt = val("#f-prompt");

  if (type === "mc") {
    const rows = [...root.querySelectorAll('[data-row="option"]')]
      .map((r) => ({ text: r.querySelector(".opt-text").value.trim(), correct: r.querySelector(".opt-correct").checked }))
      .filter((r) => r.text);
    out.options = rows.map((r) => r.text);
    out.correct = rows.map((r, i) => (r.correct ? i : -1)).filter((i) => i >= 0);
    out.multiple = out.correct.length > 1;
  } else if (type === "tf") {
    const checked = root.querySelector('input[name="f-answer"]:checked');
    out.answer = checked ? checked.value === "true" : undefined;
    const proposed = val("#f-proposed");
    if (proposed) out.proposedAnswer = proposed;
  } else if (type === "match") {
    if (!out.prompt) out.prompt = MATCH_DEFAULT_PROMPT;
    out.pairs = [...root.querySelectorAll('[data-row="pair"]')]
      .map((r) => [r.querySelector(".pair-left").value.trim(), r.querySelector(".pair-right").value.trim()])
      .filter((p) => p[0] || p[1]);
  } else if (type === "open" || type === "gap") {
    out.answers = [...root.querySelectorAll('[data-row="answer"] .ans-text')].map((i) => i.value.trim()).filter(Boolean);
    const tol = val("#f-tolerance");
    if (tol) out.tolerance = tol;
    if (type === "open") {
      out.requireArticle = !!root.querySelector("#f-require-article")?.checked;
      const kw = splitList(val("#f-keywords"));
      if (kw.length) out.keywords = kw;
    }
  } else if (type === "defgap") {
    out.term = val("#f-term");
    out.distractors = splitList(val("#f-distractors"));
    if (!out.distractors.length) delete out.distractors;
  } else if (type === "card") {
    out.modelAnswer = (root.querySelector("#f-model")?.value ?? "").trim();
  } else if (type === "vocab") {
    let de = val("#f-de").replace(/\s+/g, " ");
    let article = val("#f-article");
    const first = de.split(" ")[0].toLowerCase();
    if (ARTICLES.includes(first)) {
      article = article || first;
      // якщо в слові інший артикль, ніж вибраний у списку — беремо зі списку
      if (first !== article) de = `${article} ${de.split(" ").slice(1).join(" ")}`;
    } else if (article && de) {
      de = `${article} ${de}`; // додаємо артикль до слова, щоб вправи його перевіряли
    }
    out.de = de;
    out.article = article;
    out.plural = val("#f-plural");
    out.ru = splitList(val("#f-ru"));
    out.example = val("#f-example");
    out.exampleRu = val("#f-example-ru");
    const alt = splitList(val("#f-alt"));
    if (alt.length) out.alt = alt;
    for (const f of ["article", "plural", "example", "exampleRu"]) if (!out[f]) delete out[f];
  }
  return out;
}

/** Перевірка заповнення. Повертає список помилок (порожній — усе добре). */
export function validate(q) {
  const e = [];
  switch (q.type) {
    case "mc":
      if (!q.prompt) e.push("Напишіть запитання.");
      if ((q.options || []).length < 2) e.push("Потрібно щонайменше 2 варіанти відповіді.");
      if (!(q.correct || []).length) e.push("Позначте ✓ хоча б один правильний варіант.");
      if (new Set(q.options).size !== (q.options || []).length) e.push("Є однакові варіанти відповіді.");
      break;
    case "tf":
      if (!q.prompt) e.push("Напишіть твердження.");
      if (typeof q.answer !== "boolean") e.push("Виберіть: Richtig чи Falsch.");
      break;
    case "match":
      if ((q.pairs || []).length < 2) e.push("Потрібно щонайменше 2 пари.");
      if ((q.pairs || []).some((p) => !p[0] || !p[1])) e.push("У кожній парі мають бути заповнені обидві частини.");
      break;
    case "open":
      if (!q.prompt) e.push("Напишіть запитання.");
      if (!(q.answers || []).length) e.push("Додайте хоча б одну правильну відповідь.");
      break;
    case "gap":
      if (!q.prompt) e.push("Напишіть речення.");
      else if (!/_{2,}/.test(q.prompt)) e.push("Позначте місце пропуску в реченні: ___");
      if (!(q.answers || []).length) e.push("Додайте хоча б одну правильну відповідь.");
      break;
    case "defgap":
      if (!q.term) e.push("Напишіть термін.");
      if (!q.prompt) e.push("Напишіть визначення.");
      else if (!/\{[^{}]+\}/.test(q.prompt)) e.push("Позначте хоча б одне пропущене слово фігурними дужками: {Gleis}");
      break;
    case "card":
      if (!q.prompt) e.push("Напишіть запитання.");
      if (!q.modelAnswer) e.push("Напишіть еталонну відповідь.");
      break;
    case "vocab":
      if (!q.de) e.push("Напишіть слово німецькою.");
      if (!(q.ru || []).length) e.push("Напишіть переклад.");
      break;
    default:
      e.push("Невідомий тип вправи.");
  }
  return e;
}

// =========================================================
// 3. МАСОВЕ ДОДАВАННЯ СЛІВ
// =========================================================

/**
 * Розбирає рядки формату:
 *   die Behörde; учреждение, ведомство
 *   die Behörde; учреждение; die Behörden; Ich gehe zur Behörde.; Я иду в учреждение.
 * (3–5 частини — множина, приклад, переклад прикладу — необов'язкові)
 * Повертає [{ line, question?, error? }]
 */
export function parseVocabLines(text, existing = []) {
  const known = new Set(existing.filter((q) => q.type === "vocab").map((q) => String(q.de).toLocaleLowerCase("de")));
  const seen = new Set();
  return String(text || "").split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const parts = line.split(";").map((p) => p.trim());
      if (parts.length < 2 || !parts[0] || !parts[1]) {
        return { line, error: "Потрібно: слово; переклад (через крапку з комою)" };
      }
      const de = parts[0].replace(/\s+/g, " ");
      const first = de.split(" ")[0].toLowerCase();
      const q = { type: "vocab", de, ru: splitList(parts[1]) };
      if (ARTICLES.includes(first) && de.includes(" ")) q.article = first;
      if (parts[2]) q.plural = parts[2];
      if (parts[3]) q.example = parts[3];
      if (parts[4]) q.exampleRu = parts[4];
      const key = de.toLocaleLowerCase("de");
      if (known.has(key)) return { line, question: q, duplicate: "вже є в базі — пропущу" };
      if (seen.has(key)) return { line, question: q, duplicate: "повторюється у списку — пропущу" };
      seen.add(key);
      return { line, question: q };
    });
}

async function showBulkVocab() {
  const all = await storage.getAllQuestions();
  container.innerHTML = `
    <div class="card">
      <div class="form-head">
        <button class="btn btn-small" type="button" id="b-back">← Назад</button>
        <h2>Масово: слова</h2>
      </div>
      <p class="small">Кожне слово — з нового рядка: <code>слово; переклад російською</code>.<br>
        Кілька перекладів — через кому. Можна дописати ще через «;»: множину, приклад, переклад прикладу.</p>
      <pre class="example-box">die Behörde; учреждение, ведомство
der Antrag; заявление; die Anträge
die Frist; срок; die Fristen; Die Frist endet am Montag.; Срок истекает в понедельник.</pre>
      <div class="field">
        <label for="b-text">Слова</label>
        <textarea id="b-text" rows="8" lang="de" placeholder="die Behörde; учреждение, ведомство"></textarea>
      </div>
      <div class="field">
        <label for="b-topic">Тема для всіх слів</label>
        <input type="text" id="b-topic" list="topics-list" value="${v(lastTopic)}" autocomplete="off">
        ${topicDatalist(topicsOf(all))}
      </div>
      <button class="btn btn-primary btn-block" type="button" id="b-preview">Переглянути</button>
      <div id="b-result"></div>
    </div>`;
  container.querySelector("#b-back").addEventListener("click", showList);

  container.querySelector("#b-preview").addEventListener("click", () => {
    const parsed = parseVocabLines(container.querySelector("#b-text").value, all);
    const good = parsed.filter((p) => p.question && !p.duplicate);
    const result = container.querySelector("#b-result");
    if (!parsed.length) { result.innerHTML = `<p class="muted">Поле порожнє.</p>`; return; }

    result.innerHTML = `
      <h3 style="margin-top:16px">Попередній перегляд</h3>
      <ul class="preview-list">
        ${parsed.map((p) => p.error
          ? `<li class="pv-error">❌ ${escapeHtml(p.line)}<br><span class="small">${escapeHtml(p.error)}</span></li>`
          : p.duplicate
            ? `<li class="pv-skip">⏭ <span lang="de">${escapeHtml(p.question.de)}</span> — ${escapeHtml(p.duplicate)}</li>`
            : `<li class="pv-ok">✓ <strong lang="de">${escapeHtml(p.question.de)}</strong> — ${escapeHtml(p.question.ru.join(", "))}
                ${p.question.plural ? `<span class="muted small"> · Pl. ${escapeHtml(p.question.plural)}</span>` : ""}
                ${!p.question.article ? `<br><span class="small muted">без артикля</span>` : ""}</li>`).join("")}
      </ul>
      <button class="btn btn-primary btn-block" type="button" id="b-save" ${good.length ? "" : "disabled"}>
        Зберегти слів: ${good.length}
      </button>`;

    const saveBtn = result.querySelector("#b-save");
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      const topic = container.querySelector("#b-topic").value.trim();
      await storage.saveQuestions(good.map((p) => ({ ...p.question, topic })));
      lastTopic = topic;
      toast(`Додано слів: ${good.length}`);
      showList();
    });
    saveBtn.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

// =========================================================
// 4. МАСОВЕ ДОДАВАННЯ ТЕСТІВ
// =========================================================

/**
 * Розбирає текст:
 *   ? Wie viele Bundesländer hat Deutschland?
 *   - 14
 *   + 16
 *   = Пояснення (необов'язково)
 * Повертає [{ question, errors: [] }]
 */
export function parseMcText(text) {
  const blocks = [];
  let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const mark = line[0];
    const rest = line.slice(1).trim();
    if (mark === "?") {
      cur = { prompt: rest, options: [], correct: [], explanation: "" };
      blocks.push(cur);
    } else if (!cur) {
      // текст до першого «?» — помилка формату
      blocks.push({ prompt: "", options: [], correct: [], explanation: "", stray: line });
      cur = null;
    } else if (mark === "+" || mark === "-") {
      if (mark === "+") cur.correct.push(cur.options.length);
      cur.options.push(rest);
    } else if (mark === "=") {
      cur.explanation = rest;
    } else if (!cur.options.length) {
      cur.prompt += (cur.prompt ? " " : "") + line; // продовження запитання на новому рядку
    } else {
      cur.badLine = line;
    }
  }

  return blocks.map((b) => {
    const question = {
      type: "mc",
      prompt: b.prompt,
      options: b.options,
      correct: b.correct,
      multiple: b.correct.length > 1,
    };
    if (b.explanation) question.explanation = b.explanation;
    const errors = b.stray ? [`Рядок «${b.stray}» стоїть перед першим «?»`] : validate(question);
    if (b.badLine) errors.push(`Незрозумілий рядок «${b.badLine}» — він має починатися з +, - або =`);
    return { question, errors };
  });
}

async function showBulkMc() {
  const all = await storage.getAllQuestions();
  container.innerHTML = `
    <div class="card">
      <div class="form-head">
        <button class="btn btn-small" type="button" id="b-back">← Назад</button>
        <h2>Масово: тести</h2>
      </div>
      <p class="small">Запитання починається з <code>?</code>, варіанти — з <code>+</code> (правильний) або <code>-</code> (неправильний).
        Пояснення (необов'язково) — з <code>=</code>.</p>
      <pre class="example-box">? Wie viele Bundesländer hat Deutschland?
- 14
- 15
+ 16
- 17
= Deutschland hat 16 Bundesländer.</pre>
      <div class="field">
        <label for="b-text">Тести</label>
        <textarea id="b-text" rows="10" lang="de"></textarea>
      </div>
      <div class="field">
        <label for="b-topic">Тема для всіх запитань</label>
        <input type="text" id="b-topic" list="topics-list" value="${v(lastTopic)}" autocomplete="off">
        ${topicDatalist(topicsOf(all))}
      </div>
      <button class="btn btn-primary btn-block" type="button" id="b-preview">Переглянути</button>
      <div id="b-result"></div>
    </div>`;
  container.querySelector("#b-back").addEventListener("click", showList);

  container.querySelector("#b-preview").addEventListener("click", () => {
    const parsed = parseMcText(container.querySelector("#b-text").value);
    const good = parsed.filter((p) => !p.errors.length);
    const result = container.querySelector("#b-result");
    if (!parsed.length) { result.innerHTML = `<p class="muted">Не знайдено жодного запитання (рядка з «?»).</p>`; return; }

    result.innerHTML = `
      <h3 style="margin-top:16px">Попередній перегляд</h3>
      <ol class="preview-list preview-mc">
        ${parsed.map(({ question: q, errors }) => `
          <li class="${errors.length ? "pv-error" : "pv-ok"}">
            <strong lang="de">${escapeHtml(q.prompt || "(без запитання)")}</strong>
            ${q.multiple ? `<span class="small muted"> · кілька правильних</span>` : ""}
            <ul>${q.options.map((o, i) => `<li>${q.correct.includes(i) ? "✅" : "▫️"} <span lang="de">${escapeHtml(o)}</span></li>`).join("")}</ul>
            ${q.explanation ? `<div class="small">💡 ${escapeHtml(q.explanation)}</div>` : ""}
            ${errors.length ? `<div class="small">❌ ${errors.map(escapeHtml).join("<br>❌ ")}</div>` : ""}
          </li>`).join("")}
      </ol>
      ${parsed.length > good.length ? `<p class="small">Запитання з помилками (❌) не збережуться — виправте текст і натисніть «Переглянути» ще раз.</p>` : ""}
      <button class="btn btn-primary btn-block" type="button" id="b-save" ${good.length ? "" : "disabled"}>
        Зберегти запитань: ${good.length}
      </button>`;

    const saveBtn = result.querySelector("#b-save");
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      const topic = container.querySelector("#b-topic").value.trim();
      await storage.saveQuestions(good.map((p) => ({ ...p.question, topic })));
      lastTopic = topic;
      toast(`Додано запитань: ${good.length}`);
      showList();
    });
    saveBtn.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

// =========================================================
// 5. ГОТОВІ НАБОРИ (пули) з папки data/pools/
// =========================================================
//
// data/pools/index.json — список наборів:
//   [{ "file": "nachschieben.json", "title": "Nachschieben", "description": "…" }]
// Кожен файл набору має той самий формат, що й резервна копія ({ "questions": [...] }).
// Додавання НЕ перезаписує запитання, які ви вже змінили, — лише додає нові
// (якщо не вибрати «Оновити й ті, що вже є»).

async function fetchJson(path) {
  const r = await fetch(path, { cache: "no-cache" });
  if (!r.ok) throw new Error(`Не вдалося завантажити ${path}`);
  return r.json();
}

async function showPools() {
  container.innerHTML = `
    <div class="card">
      <div class="form-head">
        <button class="btn btn-small" type="button" id="p-back">← Назад</button>
        <h2>Готові набори</h2>
      </div>
      <p class="small">Набори запитань, підготовлені з ваших матеріалів. Після додавання їх можна змінювати, як і власні запитання.</p>
      <div id="p-list"><p class="muted">Завантаження…</p></div>
    </div>`;
  container.querySelector("#p-back").addEventListener("click", showList);
  const list = container.querySelector("#p-list");

  // На опублікованому сайті наборів немає (вони лише на комп'ютері) — пояснюємо, як їх перенести
  const noPools = `<p class="muted">На цьому пристрої готових наборів немає.</p>
    <p class="small">Щоб перенести їх із комп'ютера: там додайте набори, потім ⚙ Налаштування → «Експорт усього»,
    а тут — ⚙ Налаштування → «Імпорт з файлу».</p>`;
  let index;
  try {
    index = await fetchJson("./data/pools/index.json");
  } catch {
    list.innerHTML = noPools;
    return;
  }
  if (!Array.isArray(index) || !index.length) {
    list.innerHTML = noPools;
    return;
  }

  // id → дата останньої зміни запитання на цьому пристрої
  const stored = new Map((await storage.getAllQuestions()).map((q) => [q.id, q.updated || ""]));
  const existing = new Set(stored.keys());
  // У наборі новіша версія, ніж на пристрої (напр. після оновлення застосунку)
  const isNewer = (q) => existing.has(q.id) && (q.updated || "") > stored.get(q.id);
  // Завантажуємо всі набори, щоб показати, скільки в кожному нового
  const pools = await Promise.all(index.map(async (p) => {
    try {
      const data = await fetchJson(`./data/pools/${p.file}`);
      const qs = (data.questions || []).filter((q) => q && q.id && q.type);
      return { ...p, questions: qs, added: qs.filter((q) => existing.has(q.id)).length, newer: qs.filter(isNewer).length };
    } catch (err) {
      return { ...p, error: err.message, questions: [], added: 0 };
    }
  }));

  list.innerHTML = pools.map((p, i) => `
    <div class="pool-item">
      <div class="pool-title">${escapeHtml(p.title || p.file)}</div>
      ${p.description ? `<div class="small muted">${escapeHtml(p.description)}</div>` : ""}
      ${p.error ? `<div class="small pv-error">${escapeHtml(p.error)}</div>` : `
        <div class="small">Запитань: ${p.questions.length}${p.added ? ` · уже додано: ${p.added}` : ""}${p.newer ? ` · <strong>є оновлення: ${p.newer}</strong>` : ""}</div>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn btn-small btn-primary" type="button" data-pool="${i}" data-mode="new" ${p.added === p.questions.length ? "disabled" : ""}>
            ${p.added === p.questions.length ? "✓ Усі додано" : p.added ? `Додати нові (${p.questions.length - p.added})` : "Додати"}
          </button>
          ${p.newer ? `<button class="btn btn-small" type="button" data-pool="${i}" data-mode="update">🔄 Оновити змінені (${p.newer})</button>` : ""}
        </div>`}
    </div>`).join("");

  list.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-pool]");
    if (!btn) return;
    const pool = pools[Number(btn.dataset.pool)];
    let toSave = pool.questions;
    if (btn.dataset.mode === "new") {
      toSave = pool.questions.filter((q) => !existing.has(q.id));
    } else {
      toSave = pool.questions.filter(isNewer);
      if (!confirm(`Оновити ${toSave.length} запитань набору «${pool.title}» до нової версії?\n\nЯкщо ви самі змінювали якісь із них, ваші зміни буде замінено. Прогрес збережеться.`)) return;
    }
    btn.disabled = true;
    // зберігаємо як є (зі своїми id, щоб повторне додавання не створювало дублікатів)
    await storage.saveQuestions(toSave);
    toast(`Додано / оновлено запитань: ${toSave.length}`);
    showPools();
  });
}
