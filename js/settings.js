// =========================================================
// settings.js — екран «Налаштування»:
//   • допуск помилок, перемішування, час іспиту;
//   • експорт (усе / лише запитання) та імпорт з файлу;
//   • банер «давно не було резервної копії» для головного екрана;
//   • скидання прогресу й видалення всього (з подвійним підтвердженням).
// =========================================================

import * as storage from "./storage.js";
import { escapeHtml, toast } from "./ui.js";

/** Через скільки днів без бекапу показувати банер */
const BACKUP_DAYS = 7;

const TOLERANCE_OPTIONS = [
  ["strict", "Суворо", "без жодної помилки"],
  ["normal", "Звичайно", "1–2 описки в довгих словах"],
  ["lenient", "М'яко", "більше описок"],
];

// ---------------------------------------------------------
// Допоміжне: дати
// ---------------------------------------------------------

/** Скільки повних днів минуло від дати ISO до сьогодні (null, якщо дати немає) */
export function daysSince(iso) {
  if (!iso) return null;
  const then = new Date(iso);
  if (isNaN(then)) return null;
  const a = new Date(storage.todayString(then) + "T00:00:00");
  const b = new Date(storage.todayString() + "T00:00:00");
  return Math.round((b - a) / 86400000);
}

/** «сьогодні», «вчора», «5 днів тому» */
function agoText(days) {
  if (days === 0) return "сьогодні";
  if (days === 1) return "вчора";
  const n10 = days % 10, n100 = days % 100;
  const word = n10 === 1 && n100 !== 11 ? "день"
    : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? "дні" : "днів";
  return `${days} ${word} тому`;
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric" });
}

// ---------------------------------------------------------
// Експорт: створення файлу й завантаження
// ---------------------------------------------------------

/** Готує файл резервної копії (усе) або набір (лише запитання) */
async function buildExportFile(includeProgress) {
  const data = await storage.exportData({ includeProgress });
  const name = `${includeProgress ? "tests-backup" : "tests-questions"}-${storage.todayString()}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  return { name, blob, count: data.questions.length };
}

/** Звичайне завантаження файлу браузером */
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Чи вміє пристрій «поділитися» файлом (зручно на телефоні: зберегти у «Файли», надіслати собі) */
function canShareFiles() {
  try {
    const test = new File(["{}"], "test.json", { type: "application/json" });
    return !!(navigator.canShare && navigator.canShare({ files: [test] }));
  } catch {
    return false;
  }
}

/**
 * Експорт. includeProgress = true → повна резервна копія (і запам'ятовуємо дату бекапу).
 * share = true → через меню «Поділитися» замість завантаження.
 */
export async function doExport(includeProgress = true, share = false) {
  const { name, blob, count } = await buildExportFile(includeProgress);
  if (share) {
    const file = new File([blob], name, { type: "application/json" });
    try {
      await navigator.share({ files: [file], title: name });
    } catch (err) {
      if (err.name === "AbortError") return false; // меню закрили
      throw err;
    }
  } else {
    downloadBlob(blob, name);
  }
  if (includeProgress) storage.saveSettings({ lastBackup: new Date().toISOString(), backupSnooze: null });
  toast(`Збережено файл ${name} (запитань: ${count})`, 3500);
  return true;
}

// ---------------------------------------------------------
// Банер про резервну копію (для головного екрана)
// ---------------------------------------------------------

/**
 * Повертає текст банера або null, якщо показувати не треба.
 * Банер з'являється, якщо бекапу не було понад 7 днів
 * (або не було взагалі, але вже є пройдені сесії).
 */
export async function backupReminder() {
  const s = storage.getSettings();
  if (s.backupSnooze && s.backupSnooze >= storage.todayString()) return null;
  if ((await storage.countQuestions()) === 0) return null;
  const days = daysSince(s.lastBackup);
  if (days === null) {
    const sessions = await storage.getAllSessions();
    return sessions.length ? "Ви ще жодного разу не робили резервну копію." : null;
  }
  return days > BACKUP_DAYS ? `Остання резервна копія була ${agoText(days)}.` : null;
}

/** HTML банера + обробники кнопок. onDone — перемалювати екран після дії */
export function backupBannerHtml(text) {
  return `
    <div class="card banner banner-warn" id="backup-banner" role="status">
      <p><strong>💾 ${escapeHtml(text)}</strong><br>
      <span class="small">Дані зберігаються лише на цьому пристрої. Файл копії допоможе, якщо браузер їх видалить або ви зміните телефон.</span></p>
      <div class="btn-row">
        <button class="btn btn-primary" type="button" id="bb-export">Зберегти копію</button>
        <button class="btn" type="button" id="bb-later">Нагадати завтра</button>
      </div>
    </div>`;
}

export function wireBackupBanner(root, onDone) {
  root.querySelector("#bb-export")?.addEventListener("click", async () => {
    try {
      await doExport(true);
      onDone();
    } catch (err) {
      console.error(err);
      toast("Не вдалося зберегти файл: " + err.message, 4000);
    }
  });
  root.querySelector("#bb-later")?.addEventListener("click", () => {
    // сьогодні банер більше не показуємо — повернеться завтра
    storage.saveSettings({ backupSnooze: storage.todayString() });
    onDone();
  });
}

// ---------------------------------------------------------
// Екран «Налаштування»
// ---------------------------------------------------------

/** Стан імпорту між кроками: розібраний файл і його аналіз */
let pendingImport = null;

export async function renderSettings(box) {
  const s = storage.getSettings();
  const total = await storage.countQuestions();
  const days = daysSince(s.lastBackup);
  const backupText = days === null
    ? "Резервної копії ще не було."
    : `Остання резервна копія: ${formatDate(s.lastBackup)} (${agoText(days)}).`;
  const share = canShareFiles();
  let persisted = null;
  try { persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null; } catch { /* неважливо */ }

  box.innerHTML = `
    <div class="card">
      <h2>Перевірка відповідей</h2>
      <fieldset class="field toggle-group">
        <legend>Допуск помилок у письмових відповідях</legend>
        ${TOLERANCE_OPTIONS.map(([k, name, hint]) => `
          <label class="toggle"><input type="radio" name="st-tol" value="${k}" ${s.tolerance === k ? "checked" : ""}>
            <span class="toggle-2line">${name}<small class="muted">${hint}</small></span></label>`).join("")}
      </fieldset>
      <p class="muted small">Діє для запитань, де допуск не задано окремо в редакторі.</p>
    </div>

    <div class="card">
      <h2>Сесія</h2>
      <label class="check-line"><input type="checkbox" id="st-shuffle-opt" ${s.shuffleOptions ? "checked" : ""}>
        <span>Перемішувати варіанти відповідей</span></label>
      <label class="check-line"><input type="checkbox" id="st-shuffle-q" ${s.shuffleQuestions ? "checked" : ""}>
        <span>Перемішувати порядок запитань</span></label>
      <div class="field" style="margin-top:12px">
        <label for="st-exam">Час для режиму «Іспит», хвилин</label>
        <input type="number" id="st-exam" min="1" max="300" step="1" inputmode="numeric" value="${s.examMinutes}">
      </div>
    </div>

    <div class="card">
      <h2>Резервна копія</h2>
      <p class="${days === null || days > BACKUP_DAYS ? "warn-text" : "muted"}">${escapeHtml(backupText)}</p>
      <div class="btn-row">
        <button class="btn btn-primary" type="button" id="st-export-all">💾 Експорт усього</button>
        ${share ? `<button class="btn" type="button" id="st-share-all">📤 Поділитися копією…</button>` : ""}
      </div>
      <p class="muted small" style="margin-top:8px">Запитання + прогрес + історія → файл <code>tests-backup-РРРР-ММ-ДД.json</code>.
        Так переносять дані між телефоном і комп'ютером.</p>
      <button class="btn btn-block" type="button" id="st-export-q" style="margin-top:10px">Експорт лише запитань (щоб поділитися набором)</button>
    </div>

    <div class="card">
      <h2>Імпорт з файлу</h2>
      <label class="btn btn-block file-btn">
        📂 Вибрати файл .json
        <input type="file" id="st-file" accept=".json,application/json">
      </label>
      <div id="st-import-preview"></div>
    </div>

    <div class="card danger-zone">
      <h2>Небезпечна зона</h2>
      <p class="muted small">Перш ніж щось видаляти, зробіть експорт — без файлу копії дані не повернути.</p>
      <div class="danger-action" data-action="reset">
        <button class="btn btn-danger btn-block" type="button" data-step="1">Скинути прогрес</button>
      </div>
      <div class="danger-action" data-action="wipe" style="margin-top:10px">
        <button class="btn btn-danger btn-block" type="button" data-step="1">Видалити все</button>
      </div>
    </div>

    <p class="muted small center">
      Запитань у базі: ${total}
      ${persisted === true ? " · браузер не видалятиме дані автоматично ✓" : persisted === false ? " · браузер може очистити дані, якщо бракуватиме місця — робіть копії" : ""}
    </p>
  `;

  wireSettings(box);
  if (pendingImport) showImportPreview(box);
}

function wireSettings(box) {
  // --- Перевірка й сесія: зберігаємо одразу при зміні ---
  box.querySelectorAll('input[name="st-tol"]').forEach((r) =>
    r.addEventListener("change", () => { storage.saveSettings({ tolerance: r.value }); toast("Збережено"); }));
  box.querySelector("#st-shuffle-opt").addEventListener("change", (e) => {
    storage.saveSettings({ shuffleOptions: e.target.checked }); toast("Збережено");
  });
  box.querySelector("#st-shuffle-q").addEventListener("change", (e) => {
    storage.saveSettings({ shuffleQuestions: e.target.checked }); toast("Збережено");
  });
  box.querySelector("#st-exam").addEventListener("change", (e) => {
    let n = Math.round(Number(e.target.value));
    if (!Number.isFinite(n) || n < 1) n = 1;
    if (n > 300) n = 300;
    e.target.value = n;
    storage.saveSettings({ examMinutes: n });
    toast(`Час іспиту: ${n} хв`);
  });

  // --- Експорт ---
  const runExport = async (includeProgress, share) => {
    try {
      const ok = await doExport(includeProgress, share);
      if (ok && includeProgress) renderSettings(box); // оновити дату останньої копії
    } catch (err) {
      console.error(err);
      toast("Не вдалося зберегти файл: " + err.message, 4000);
    }
  };
  box.querySelector("#st-export-all").addEventListener("click", () => runExport(true, false));
  box.querySelector("#st-share-all")?.addEventListener("click", () => runExport(true, true));
  box.querySelector("#st-export-q").addEventListener("click", () => runExport(false, false));

  // --- Імпорт: крок 1 — вибір і аналіз файлу ---
  box.querySelector("#st-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // щоб можна було вибрати той самий файл ще раз
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      pendingImport = { name: file.name, data, info: await storage.analyzeImport(data) };
    } catch (err) {
      pendingImport = null;
      const msg = err instanceof SyntaxError ? "Файл пошкоджений або це не JSON." : err.message;
      box.querySelector("#st-import-preview").innerHTML = `<p class="warn-text" role="alert">❌ ${escapeHtml(msg)}</p>`;
      return;
    }
    showImportPreview(box);
  });

  // --- Небезпечні дії: подвійне підтвердження прямо на сторінці ---
  box.querySelectorAll(".danger-action").forEach((wrap) => wireDanger(wrap, box));
}

/** Крок 2 імпорту: показати, що в файлі, і кнопки «Додати» / «Замінити все» */
function showImportPreview(box) {
  const { name, info } = pendingImport;
  const el = box.querySelector("#st-import-preview");
  el.innerHTML = `
    <div class="import-preview">
      <p><strong>${escapeHtml(name)}</strong>${info.title ? ` — ${escapeHtml(info.title)}` : ""}
        ${info.exported ? `<br><span class="muted small">створено ${escapeHtml(formatDate(info.exported))}</span>` : ""}</p>
      <ul class="import-stats">
        <li>Запитань у файлі: <strong>${info.questions}</strong></li>
        <li>нових: ${info.added} · новіших за ваші: ${info.updated} · уже є (без змін): ${info.same}</li>
        ${info.progress || info.sessions ? `<li>Прогрес: ${info.progress} запитань · сесій в історії: ${info.sessions}</li>` : `<li class="muted">Прогресу в файлі немає (лише запитання)</li>`}
        ${info.userDict ? `<li>Власні переклади слів: ${info.userDict}</li>` : ""}
        ${info.skipped ? `<li class="warn-text">Пропущено пошкоджених записів: ${info.skipped}</li>` : ""}
      </ul>
      <div class="btn-row">
        <button class="btn btn-primary" type="button" id="imp-merge">Додати до існуючих</button>
        <button class="btn btn-danger" type="button" id="imp-replace">Замінити все</button>
      </div>
      <p class="muted small" style="margin-top:8px">«Додати» — нічого не видаляє; якщо запитання вже є, лишається новіша версія.
        «Замінити все» — спершу видаляє всі ваші ${info.existingTotal} запитань, прогрес та історію.</p>
      <button class="btn btn-block" type="button" id="imp-cancel" style="margin-top:6px">Скасувати</button>
      <div id="imp-confirm"></div>
    </div>`;

  const finish = async (mode) => {
    el.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const n = await storage.importData(pendingImport.data, mode);
      pendingImport = null;
      toast(mode === "replace" ? `Готово: дані замінено (запитань: ${n})` : `Готово: додано або оновлено ${n} запитань`, 3500);
      renderSettings(box);
    } catch (err) {
      console.error(err);
      toast("Помилка імпорту: " + err.message, 4000);
      el.querySelectorAll("button").forEach((b) => (b.disabled = false));
    }
  };

  el.querySelector("#imp-merge").addEventListener("click", () => finish("merge"));
  el.querySelector("#imp-cancel").addEventListener("click", () => { pendingImport = null; el.innerHTML = ""; });
  el.querySelector("#imp-replace").addEventListener("click", () => {
    // «Замінити все» видаляє дані — просимо ще одне натискання
    el.querySelector("#imp-confirm").innerHTML = `
      <div class="confirm-box" role="alert">
        <p><strong>Точно замінити?</strong> Усі поточні запитання, прогрес та історія буде видалено й замінено вмістом файлу.</p>
        <div class="btn-row">
          <button class="btn btn-danger" type="button" id="imp-replace-yes">Так, замінити все</button>
          <button class="btn" type="button" id="imp-replace-no">Ні</button>
        </div>
      </div>`;
    el.querySelector("#imp-replace-yes").addEventListener("click", () => finish("replace"));
    el.querySelector("#imp-replace-no").addEventListener("click", () => { el.querySelector("#imp-confirm").innerHTML = ""; });
  });
}

/** Тексти для двох кроків підтвердження небезпечних дій */
const DANGER = {
  reset: {
    label: "Скинути прогрес",
    step2: "Скинути весь прогрес? Коробки, статистика та історія сесій почнуться з нуля. Запитання залишаться.",
    step3: "Останнє підтвердження: прогрес не можна буде повернути без файлу копії.",
    yes: "Так, скинути прогрес",
    run: async () => { await storage.clearProgress(); await clearSessions(); },
    done: "Прогрес скинуто",
  },
  wipe: {
    label: "Видалити все",
    step2: "Видалити ВСЕ: усі запитання, прогрес та історію? Застосунок стане порожнім.",
    step3: "Останнє підтвердження: без файлу копії дані не повернути.",
    yes: "Так, видалити все",
    run: () => storage.clearAll(),
    done: "Усе видалено",
  },
};

/** Видаляє історію сесій (окремої функції в storage немає — робимо через базу) */
async function clearSessions() {
  const db = await storage.openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(storage.STORE_SESSIONS, "readwrite");
    tx.objectStore(storage.STORE_SESSIONS).clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Подвійне підтвердження: кнопка → питання «Точно?» → ще одне «Останнє підтвердження» → дія.
 * Будь-коли можна натиснути «Скасувати».
 */
function wireDanger(wrap, box) {
  const cfg = DANGER[wrap.dataset.action];
  const showStep = (step) => {
    if (step === 1) {
      wrap.innerHTML = `<button class="btn btn-danger btn-block" type="button">${cfg.label}</button>`;
      wrap.querySelector("button").addEventListener("click", () => showStep(2));
      return;
    }
    wrap.innerHTML = `
      <div class="confirm-box" role="alert">
        <p><strong>${step === 2 ? cfg.step2 : cfg.step3}</strong></p>
        <div class="btn-row">
          <button class="btn btn-danger" type="button" data-yes>${step === 2 ? "Так, продовжити" : cfg.yes}</button>
          <button class="btn" type="button" data-no>Скасувати</button>
        </div>
      </div>`;
    wrap.querySelector("[data-no]").addEventListener("click", () => showStep(1));
    wrap.querySelector("[data-yes]").addEventListener("click", async () => {
      if (step === 2) return showStep(3);
      try {
        await cfg.run();
        toast(cfg.done, 3000);
      } catch (err) {
        console.error(err);
        toast("Не вдалося: " + err.message, 4000);
      }
      renderSettings(box);
    });
  };
  showStep(1);
}
