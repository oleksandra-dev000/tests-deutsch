// =========================================================
// stats.js — вкладка «Прогрес»: статистика навчання
//
// Звідки беруться цифри:
//  • прогрес кожного запитання (коробка, скільки разів відповідали, скільки правильно);
//  • історія сесій (дата, скільки відповідей, скільки правильних) — для % за 7/30 днів,
//    серії днів і графіка активності.
// «Майже» всюди рахується як правильна відповідь.
// =========================================================

import * as storage from "./storage.js";
import { escapeHtml, questionTitle, TYPE_NAMES } from "./ui.js";

// ---------------------------------------------------------
// Підрахунки (чисті функції — легко перевірити)
// ---------------------------------------------------------

/** Скільки разів помилилась у запитанні */
export function wrongCount(p) {
  if (!p) return 0;
  return Math.max(0, (p.attempts || 0) - (p.correct || 0) - (p.almostCorrect || 0));
}

/** Скільки разів відповіла правильно (разом з «майже») */
export function goodCount(p) {
  if (!p) return 0;
  return (p.correct || 0) + (p.almostCorrect || 0);
}

/** Відсоток (ціле число) або null, якщо ділити нема на що */
export function percent(part, total) {
  return total ? Math.round((part / total) * 100) : null;
}

/** Дата сесії → "РРРР-ММ-ДД" за місцевим часом */
function localDay(iso) {
  return storage.todayString(new Date(iso));
}

/** "РРРР-ММ-ДД" для дня, що був days днів тому */
function daysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return storage.todayString(d);
}

/** Загальні цифри */
export function overview(questions, progressById) {
  let learned = 0;   // коробка 5
  let inReview = 0;  // уже відповідали, але ще не в коробці 5
  let fresh = 0;     // ще жодного разу не відповідали
  const boxes = [0, 0, 0, 0, 0];
  for (const q of questions) {
    const p = progressById.get(q.id);
    if (!p || !p.attempts) { fresh++; continue; }
    const box = Math.min(5, Math.max(1, p.box || 1));
    boxes[box - 1]++;
    if (box === 5) learned++;
    else inReview++;
  }
  return { total: questions.length, learned, inReview, fresh, boxes };
}

/** % правильних за останні days днів (з історії сесій) */
export function accuracySince(sessions, days) {
  const from = daysAgo(days - 1);
  let total = 0;
  let good = 0;
  for (const s of sessions) {
    if (localDay(s.date) < from) continue;
    total += s.total || 0;
    good += (s.correct || 0) + (s.almost || 0);
  }
  return { total, good, percent: percent(good, total) };
}

/**
 * Статистика по темах. Найслабші — зверху.
 * Теми, які ще не тренувались, — у кінці.
 */
export function byTopic(questions, progressById) {
  const map = new Map();
  for (const q of questions) {
    const topic = q.topic || "Без теми";
    if (!map.has(topic)) map.set(topic, { topic, questions: [], attempts: 0, good: 0, wrong: 0 });
    const row = map.get(topic);
    const p = progressById.get(q.id);
    row.questions.push(q);
    row.attempts += p?.attempts || 0;
    row.good += goodCount(p);
    row.wrong += wrongCount(p);
  }
  const rows = [...map.values()].map((r) => ({ ...r, percent: percent(r.good, r.attempts) }));
  return rows.sort((a, b) => {
    if (a.percent === null && b.percent === null) return a.topic.localeCompare(b.topic, "de");
    if (a.percent === null) return 1;
    if (b.percent === null) return -1;
    return a.percent - b.percent || b.wrong - a.wrong;
  });
}

/** Топ-N запитань, у яких найбільше помилок */
export function topMistakes(questions, progressById, n = 10) {
  return questions
    .map((q) => ({ q, p: progressById.get(q.id) }))
    .filter(({ p }) => wrongCount(p) > 0)
    .sort((a, b) => wrongCount(b.p) - wrongCount(a.p) || (b.p.attempts - a.p.attempts))
    .slice(0, n);
}

/**
 * Серія днів навчання поспіль.
 * Якщо сьогодні ще не займалась — серія не обривається, рахуємо від учора.
 */
export function streak(sessions, today = storage.todayString()) {
  const days = new Set(sessions.filter((s) => s.total > 0).map((s) => localDay(s.date)));
  const d = new Date(`${today}T12:00:00`);
  if (!days.has(today)) d.setDate(d.getDate() - 1);
  let current = 0;
  while (days.has(storage.todayString(d))) {
    current++;
    d.setDate(d.getDate() - 1);
  }
  // найдовша серія за весь час
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const day of sorted) {
    if (prev) {
      const next = new Date(`${prev}T12:00:00`);
      next.setDate(next.getDate() + 1);
      run = storage.todayString(next) === day ? run + 1 : 1;
    } else {
      run = 1;
    }
    best = Math.max(best, run);
    prev = day;
  }
  return { current, best, studiedToday: days.has(today) };
}

/** Активність за останні days днів: [{ day, total, good }] від найстарішого до сьогодні */
export function activity(sessions, days = 30) {
  const map = new Map();
  for (let i = days - 1; i >= 0; i--) map.set(daysAgo(i), { day: daysAgo(i), total: 0, good: 0 });
  for (const s of sessions) {
    const row = map.get(localDay(s.date));
    if (!row) continue;
    row.total += s.total || 0;
    row.good += (s.correct || 0) + (s.almost || 0);
  }
  return [...map.values()];
}

// ---------------------------------------------------------
// Екран
// ---------------------------------------------------------

/** "2026-12-13" → "13 груд." */
function shortDate(day) {
  return new Date(`${day}T12:00:00`).toLocaleDateString("uk", { day: "numeric", month: "short" });
}

/** Правильна форма слова: 1 день, 2 дні, 5 днів */
function plural(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

let resizeHandler = null;

/**
 * Малює вкладку «Прогрес».
 *  onTrain(questions) — запустити тренування вибраних запитань
 */
export async function renderStats(container, { onTrain } = {}) {
  const [questions, progress, sessions] = await Promise.all([
    storage.getAllQuestions(), storage.getAllProgress(), storage.getAllSessions(),
  ]);
  const byId = new Map(progress.map((p) => [p.questionId, p]));

  if (!questions.length) {
    container.innerHTML = `<div class="placeholder card"><span class="big-icon" aria-hidden="true">📊</span>
      Статистика з'явиться, коли в базі будуть запитання.</div>`;
    return;
  }

  const ov = overview(questions, byId);
  const acc7 = accuracySince(sessions, 7);
  const acc30 = accuracySince(sessions, 30);
  const st = streak(sessions);
  const topics = byTopic(questions, byId);
  const mistakes = topMistakes(questions, byId, 10);
  const act = activity(sessions, 30);
  const pct = (a) => (a.percent === null ? "—" : `${a.percent}%`);

  container.innerHTML = `
    <div class="card">
      <h2>Загалом</h2>
      <div class="stat-grid">
        <div class="stat"><div class="stat-value">${ov.total}</div><div class="stat-label">запитань у базі</div></div>
        <div class="stat"><div class="stat-value">${ov.learned}</div><div class="stat-label">вивчено (коробка 5)</div></div>
        <div class="stat"><div class="stat-value">${ov.inReview}</div><div class="stat-label">на повторенні</div></div>
        <div class="stat"><div class="stat-value">${ov.fresh}</div><div class="stat-label">ще не відповідали</div></div>
        <div class="stat"><div class="stat-value">${pct(acc7)}</div><div class="stat-label">правильних за 7 днів${acc7.total ? ` (${acc7.total} відп.)` : ""}</div></div>
        <div class="stat"><div class="stat-value">${pct(acc30)}</div><div class="stat-label">правильних за 30 днів${acc30.total ? ` (${acc30.total} відп.)` : ""}</div></div>
      </div>
    </div>

    <div class="card streak-card">
      <div class="streak-big" aria-hidden="true">🔥</div>
      <div>
        <div class="stat-value">${st.current} ${plural(st.current, "день", "дні", "днів")} поспіль</div>
        <div class="stat-label">
          ${st.current === 0 ? "Почніть сьогодні — і серія почнеться!"
            : st.studiedToday ? "Сьогодні вже займалась 👍" : "Позаймайтеся сьогодні, щоб не перервати серію"}
          ${st.best > st.current ? `<br>Найдовша серія: ${st.best} ${plural(st.best, "день", "дні", "днів")}` : ""}
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Активність за 30 днів</h2>
      <p class="muted small">Скільки відповідей давала кожного дня. Наведіть або натисніть на стовпчик.</p>
      <div class="chart" id="activity-chart"></div>
      <details class="chart-table">
        <summary class="small">Показати таблицею</summary>
        ${act.some((d) => d.total) ? `
        <table class="data-table">
          <thead><tr><th>День</th><th class="num">Відповідей</th><th class="num">Правильних</th></tr></thead>
          <tbody>${act.filter((d) => d.total).reverse().map((d) => `
            <tr><td>${escapeHtml(shortDate(d.day))}</td><td class="num">${d.total}</td><td class="num">${percent(d.good, d.total)}%</td></tr>`).join("")}
          </tbody>
        </table>` : `<p class="muted small">За останні 30 днів занять ще не було.</p>`}
      </details>
    </div>

    <div class="card">
      <h2>Коробки повторення</h2>
      <p class="muted small">Чим далі коробка — тим рідше запитання показується (1 → щодня, 5 → раз на 3 тижні).</p>
      <div class="box-row">
        ${ov.boxes.map((n, i) => `
          <div class="box-cell"><div class="box-num">${n}</div><div class="stat-label">коробка ${i + 1}</div></div>`).join("")}
      </div>
    </div>

    <div class="card">
      <h2>По темах</h2>
      <p class="muted small">Найслабші теми — зверху.</p>
      <div class="table-wrap">
        <table class="data-table topic-table">
          <thead><tr><th>Тема</th><th class="num">Правильно</th><th class="num">Помилок</th><th></th></tr></thead>
          <tbody>
            ${topics.map((t, i) => `
              <tr>
                <td>${escapeHtml(t.topic)}<div class="muted small">${t.questions.length} ${plural(t.questions.length, "запитання", "запитання", "запитань")}</div></td>
                <td class="num">${t.percent === null ? `<span class="muted small">ще не тренувались</span>`
                  : `<span class="pct">${t.percent}%</span><span class="meter" aria-hidden="true"><span style="width:${t.percent}%"></span></span>`}</td>
                <td class="num">${t.wrong}</td>
                <td><button class="btn btn-small" type="button" data-train-topic="${i}" aria-label="Тренувати тему ${escapeHtml(t.topic)}">▶</button></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Найчастіші помилки</h2>
      ${mistakes.length ? `
        <ol class="top-mistakes">
          ${mistakes.map(({ q, p }) => `
            <li>
              <span lang="de">${escapeHtml(questionTitle(q))}</span>
              <div class="muted small">${escapeHtml(TYPE_NAMES[q.type] || q.type)} · помилок: ${wrongCount(p)} з ${p.attempts}</div>
            </li>`).join("")}
        </ol>
        <button class="btn btn-primary btn-block" type="button" id="train-mistakes">Тренувати ці (${mistakes.length})</button>`
      : `<p class="muted">Помилок поки немає 🎉</p>`}
    </div>
  `;

  // Кнопки тренування
  container.querySelectorAll("[data-train-topic]").forEach((btn) => {
    btn.addEventListener("click", () => onTrain && onTrain(topics[Number(btn.dataset.trainTopic)].questions));
  });
  const trainBtn = container.querySelector("#train-mistakes");
  if (trainBtn) trainBtn.addEventListener("click", () => onTrain && onTrain(mistakes.map((m) => m.q)));

  // Графік малюємо під реальну ширину (щоб текст не дрібнішав на телефоні)
  const chartBox = container.querySelector("#activity-chart");
  drawActivityChart(chartBox, act);
  if (resizeHandler) window.removeEventListener("resize", resizeHandler);
  let lastWidth = chartBox.clientWidth;
  resizeHandler = () => {
    if (!chartBox.isConnected) { window.removeEventListener("resize", resizeHandler); resizeHandler = null; return; }
    if (chartBox.clientWidth !== lastWidth) { lastWidth = chartBox.clientWidth; drawActivityChart(chartBox, act); }
  };
  window.addEventListener("resize", resizeHandler);
}

// ---------------------------------------------------------
// Графік активності (чистий SVG, без бібліотек)
// ---------------------------------------------------------

/** Округлює максимум до «гарного» числа: 7 → 10, 23 → 25, 140 → 150 */
function niceMax(v) {
  if (v <= 5) return 5;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

function drawActivityChart(box, data) {
  const width = Math.max(260, box.clientWidth || 320);
  const height = 170;
  const pad = { top: 12, right: 4, bottom: 24, left: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.total), 1));
  const slot = plotW / data.length;
  const gap = 2;                                     // проміжок між стовпчиками
  const barW = Math.max(2, slot - gap);
  const y = (v) => pad.top + plotH - (v / max) * plotH;
  const r = Math.min(4, barW / 2);                   // заокруглення верху стовпчика

  // Стовпчик із заокругленим верхом і рівним низом (стоїть на осі)
  const barPath = (x, top, w, bottom) => {
    const h = bottom - top;
    if (h <= 0) return "";
    const rr = Math.min(r, h);
    return `M${x},${bottom} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + w - rr} Q${x + w},${top} ${x + w},${top + rr} V${bottom} Z`;
  };

  const baseline = y(0);
  const grid = [max / 2, max].map((v) => `
    <line class="chart-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(v)}" y2="${y(v)}"></line>
    <text class="chart-axis" x="${pad.left - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");

  // Підписи днів: «сьогодні» і кожен 7-й день назад (на вузькому екрані — кожен 14-й, щоб не налазили)
  const step = width < 420 ? 14 : 7;
  const labels = data.map((d, i) => {
    const fromEnd = data.length - 1 - i;
    if (fromEnd % step !== 0) return "";
    const x = pad.left + i * slot + slot / 2;
    const text = fromEnd === 0 ? "сьогодні" : shortDate(d.day);
    const anchor = fromEnd === 0 ? "end" : "middle";
    return `<text class="chart-axis" x="${fromEnd === 0 ? width - pad.right : x}" y="${height - 6}" text-anchor="${anchor}">${escapeHtml(text)}</text>`;
  }).join("");

  const bars = data.map((d, i) => {
    const x = pad.left + i * slot + gap / 2;
    return d.total ? `<path class="chart-bar" d="${barPath(x, y(d.total), barW, baseline)}"></path>` : "";
  }).join("");

  // Невидимі широкі смуги для наведення — більші за сам стовпчик
  const hits = data.map((d, i) => `
    <rect class="chart-hit" data-i="${i}" x="${pad.left + i * slot}" y="${pad.top}" width="${slot}" height="${plotH}"></rect>`).join("");

  const totalAnswers = data.reduce((s, d) => s + d.total, 0);
  box.innerHTML = `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
      aria-label="Графік активності за 30 днів: усього ${totalAnswers} відповідей">
      ${grid}
      <line class="chart-baseline" x1="${pad.left}" x2="${width - pad.right}" y1="${baseline}" y2="${baseline}"></line>
      <g>${bars}</g>
      <line class="chart-cursor" id="chart-cursor" x1="0" x2="0" y1="${pad.top}" y2="${baseline}" hidden></line>
      ${labels}
      <g>${hits}</g>
    </svg>
    <div class="chart-tooltip" id="chart-tooltip" hidden></div>
    ${totalAnswers ? "" : `<p class="chart-empty muted small">Тут з'являться стовпчики, коли почнете займатися.</p>`}`;

  // Підказка при наведенні / натисканні
  const tip = box.querySelector("#chart-tooltip");
  const cursor = box.querySelector("#chart-cursor");
  const show = (i) => {
    const d = data[i];
    const x = pad.left + i * slot + slot / 2;
    tip.innerHTML = `<strong>${escapeHtml(shortDate(d.day))}</strong><br>${d.total
      ? `${d.total} ${plural(d.total, "відповідь", "відповіді", "відповідей")} · ${percent(d.good, d.total)}% правильних`
      : "занять не було"}`;
    tip.hidden = false;
    const tipW = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, x - tipW / 2), width - tipW)}px`;
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
    cursor.hidden = false;
  };
  const hide = () => { tip.hidden = true; cursor.hidden = true; };
  box.querySelectorAll(".chart-hit").forEach((h) => {
    h.addEventListener("pointerenter", () => show(Number(h.dataset.i)));
    h.addEventListener("click", () => show(Number(h.dataset.i)));
  });
  box.querySelector("svg").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hide(); });
}
