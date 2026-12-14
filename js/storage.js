// =========================================================
// storage.js — збереження даних на пристрої
//
// Запитання, прогрес і історія сесій → IndexedDB (база даних у браузері).
// Налаштування → localStorage (простий і маленький).
//
// Усі функції, що працюють з IndexedDB, — асинхронні (повертають Promise),
// тому їх викликають через `await`.
// =========================================================

const DB_NAME = "tests-db";
const DB_VERSION = 1;

// Назви «сховищ» (таблиць) у базі
export const STORE_QUESTIONS = "questions"; // ключ: id запитання
export const STORE_PROGRESS = "progress";   // ключ: questionId
export const STORE_SESSIONS = "sessions";   // ключ: автоматичний номер

const SETTINGS_KEY = "tests-settings";

// Налаштування за замовчуванням (розділ 6.5)
const DEFAULT_SETTINGS = {
  tolerance: "normal",        // strict | normal | lenient
  shuffleOptions: true,       // перемішувати варіанти відповідей
  shuffleQuestions: true,     // перемішувати питання в сесії
  examMinutes: 30,            // час для режиму «Іспит»
  lastBackup: null,           // дата останнього експорту (ISO-рядок)
  backupSnooze: null,         // "РРРР-ММ-ДД": до цього дня не показувати банер про бекап
};

// ---------------------------------------------------------
// Відкриття бази
// ---------------------------------------------------------

/** Чи підтримує браузер IndexedDB взагалі */
export function isIndexedDBAvailable() {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false; // деякі браузери в приватному режимі кидають помилку навіть при перевірці
  }
}

let dbPromise = null; // базу відкриваємо один раз і далі використовуємо повторно

/** Відкриває базу (і створює сховища при першому запуску) */
export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    // Викликається, коли бази ще немає або змінилась версія
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_QUESTIONS)) {
        const qs = db.createObjectStore(STORE_QUESTIONS, { keyPath: "id" });
        qs.createIndex("type", "type");
        qs.createIndex("topic", "topic");
      }
      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS, { keyPath: "questionId" });
      }
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: "id", autoIncrement: true });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("База даних заблокована іншою вкладкою. Закрийте інші вкладки з застосунком."));
  });

  // Якщо відкрити не вдалося — дозволимо спробувати ще раз пізніше
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/**
 * Допоміжна функція: виконує дію в транзакції й чекає її завершення.
 * `work(stores)` отримує об'єкт зі сховищами і може повернути IDBRequest,
 * результат якого буде повернуто.
 */
async function withStores(storeNames, mode, work) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    const tx = db.transaction(names, mode);
    const stores = {};
    for (const n of names) stores[n] = tx.objectStore(n);

    let result;
    const req = work(stores);
    if (req && "onsuccess" in req) {
      req.onsuccess = () => { result = req.result; };
    } else {
      result = req;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Транзакцію скасовано"));
  });
}

// ---------------------------------------------------------
// Запитання
// ---------------------------------------------------------

/** Створює новий унікальний id, напр. "q_m4x8k2_a7f3" */
export function newId() {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `q_${time}_${rand}`;
}

/** Усі запитання (масив) */
export function getAllQuestions() {
  return withStores(STORE_QUESTIONS, "readonly", (s) => s[STORE_QUESTIONS].getAll());
}

/** Одне запитання за id (або undefined) */
export function getQuestion(id) {
  return withStores(STORE_QUESTIONS, "readonly", (s) => s[STORE_QUESTIONS].get(id));
}

/** Кількість запитань */
export function countQuestions() {
  return withStores(STORE_QUESTIONS, "readonly", (s) => s[STORE_QUESTIONS].count());
}

/**
 * Приводить запитання з версії 1 до формату версії 2. Дату updated не змінює.
 *  • тегів більше немає: тег «перевірити» → позначка needsCheck, решта тегів відкидається;
 *  • переклад слова тепер у полі ru (було uk), переклад прикладу — exampleRu (було exampleUk).
 */
export function normalizeQuestion(q) {
  if (!q || !("tags" in q || "uk" in q || "exampleUk" in q)) return q;
  const copy = { ...q };
  if ("tags" in copy) {
    if (Array.isArray(copy.tags) && copy.tags.includes("перевірити")) copy.needsCheck = true;
    delete copy.tags;
  }
  if ("uk" in copy) {
    if (copy.ru === undefined) copy.ru = copy.uk;
    delete copy.uk;
  }
  if ("exampleUk" in copy) {
    if (copy.exampleRu === undefined) copy.exampleRu = copy.exampleUk;
    delete copy.exampleUk;
  }
  return copy;
}

/**
 * Один раз при запуску: переводить уже збережені запитання у формат версії 2.
 * Повертає кількість змінених.
 */
export async function migrateStoredQuestions() {
  const all = await getAllQuestions();
  const changed = [];
  for (const q of all) {
    const n = normalizeQuestion(q);
    if (n !== q) changed.push(n);
  }
  if (changed.length) {
    await withStores(STORE_QUESTIONS, "readwrite", (s) => { for (const q of changed) s[STORE_QUESTIONS].put(q); });
  }
  return changed.length;
}

/** Заповнює службові поля (id, дати) перед збереженням */
function prepareQuestion(q) {
  const now = new Date().toISOString();
  return {
    ...normalizeQuestion(q),
    id: q.id || newId(),
    topic: q.topic || "",
    created: q.created || now,
    updated: now,
  };
}

/** Зберігає (створює або оновлює) одне запитання. Повертає збережене запитання. */
export async function saveQuestion(q) {
  const item = prepareQuestion(q);
  await withStores(STORE_QUESTIONS, "readwrite", (s) => s[STORE_QUESTIONS].put(item));
  return item;
}

/** Зберігає багато запитань за один раз (швидше, ніж по одному) */
export async function saveQuestions(list) {
  const items = list.map(prepareQuestion);
  await withStores(STORE_QUESTIONS, "readwrite", (s) => {
    for (const item of items) s[STORE_QUESTIONS].put(item);
  });
  return items;
}

/** Видаляє запитання разом з його прогресом */
export function deleteQuestion(id) {
  return withStores([STORE_QUESTIONS, STORE_PROGRESS], "readwrite", (s) => {
    s[STORE_QUESTIONS].delete(id);
    s[STORE_PROGRESS].delete(id);
  });
}

// ---------------------------------------------------------
// Прогрес (по одному запису на кожне запитання)
// ---------------------------------------------------------

/** Порожній запис прогресу для нового запитання (коробка 1, показати сьогодні) */
export function emptyProgress(questionId) {
  return {
    questionId,
    box: 1,
    dueDate: todayString(),
    attempts: 0,
    correct: 0,
    almostCorrect: 0,
    lastAnswer: "",
    lastResult: null,
    lastSeen: null,
  };
}

export function getProgress(questionId) {
  return withStores(STORE_PROGRESS, "readonly", (s) => s[STORE_PROGRESS].get(questionId));
}

export function getAllProgress() {
  return withStores(STORE_PROGRESS, "readonly", (s) => s[STORE_PROGRESS].getAll());
}

export function saveProgress(p) {
  return withStores(STORE_PROGRESS, "readwrite", (s) => s[STORE_PROGRESS].put(p));
}

/** Видаляє весь прогрес і історію сесій (запитання залишаються) */
export function clearProgress() {
  return withStores([STORE_PROGRESS, STORE_SESSIONS], "readwrite", (s) => {
    s[STORE_PROGRESS].clear();
    s[STORE_SESSIONS].clear();
  });
}

// ---------------------------------------------------------
// Історія сесій
// ---------------------------------------------------------

/** Додає запис про сесію: { date, mode, total, correct, percent } */
export function addSession(session) {
  const item = { date: new Date().toISOString(), ...session };
  delete item.id; // номер присвоїть база
  return withStores(STORE_SESSIONS, "readwrite", (s) => s[STORE_SESSIONS].add(item));
}

export function getAllSessions() {
  return withStores(STORE_SESSIONS, "readonly", (s) => s[STORE_SESSIONS].getAll());
}

// ---------------------------------------------------------
// Видалення всього
// ---------------------------------------------------------

/** Видаляє ВСІ запитання, прогрес, сесії і власні переклади слів */
export function clearAll() {
  setUserDict({});
  return withStores([STORE_QUESTIONS, STORE_PROGRESS, STORE_SESSIONS], "readwrite", (s) => {
    s[STORE_QUESTIONS].clear();
    s[STORE_PROGRESS].clear();
    s[STORE_SESSIONS].clear();
  });
}

// ---------------------------------------------------------
// Власні переклади слів (віконце перекладу, translate.js)
// ---------------------------------------------------------

const USER_DICT_KEY = "tests-dict-user";

/** Власні переклади: { "das Gleis": { de, ru, forms: [...] }, ... } */
export function getUserDict() {
  try {
    const data = JSON.parse(localStorage.getItem(USER_DICT_KEY) || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/** Зберігає власні переклади (повністю замінює) */
export function setUserDict(dict) {
  localStorage.setItem(USER_DICT_KEY, JSON.stringify(dict || {}));
}

/** Перевіряє запис власного перекладу з файлу */
function validUserEntry(e) {
  return e && typeof e.de === "string" && typeof e.ru === "string" && Array.isArray(e.forms);
}

// ---------------------------------------------------------
// Експорт / імпорт (кнопки — на екрані «Налаштування», settings.js)
// ---------------------------------------------------------

/**
 * Картинки з пулів зберігаються як шлях до файлу (напр. data/pools/img/zs7.svg).
 * На іншому пристрої (опублікований сайт) цих файлів немає, тому при експорті
 * вкладаємо саму картинку у файл копії (data URL). Не вдалося — лишаємо шлях.
 */
async function embedImages(questions) {
  const cache = new Map(); // одна картинка може бути в кількох запитаннях
  return Promise.all(questions.map(async (q) => {
    if (!q.image || q.image.startsWith("data:")) return q;
    if (!cache.has(q.image)) {
      cache.set(q.image, (async () => {
        try {
          const response = await fetch(q.image);
          if (!response.ok) return null;
          const blob = await response.blob();
          return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
        } catch {
          return null;
        }
      })());
    }
    const dataUrl = await cache.get(q.image);
    return dataUrl ? { ...q, image: dataUrl } : q;
  }));
}

/**
 * Збирає дані для файлу резервної копії.
 * includeProgress = false → лише запитання (щоб поділитися набором).
 */
export async function exportData({ includeProgress = true } = {}) {
  const data = {
    app: "tests-deutsch",
    version: 1,
    exported: new Date().toISOString(),
    questions: await embedImages(await getAllQuestions()),
  };
  if (includeProgress) {
    data.progress = await getAllProgress();
    data.sessions = await getAllSessions();
    data.userDict = getUserDict(); // власні переклади слів
  }
  return data;
}

/** Відомі типи запитань — інші записи з файлу пропускаємо */
const KNOWN_TYPES = ["mc", "tf", "match", "open", "gap", "vocab", "card", "defgap"];

/** Дістає з файлу лише придатні записи (решту тихо відкидає) */
function cleanImport(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.questions)) {
    throw new Error("Файл не схожий на резервну копію Tests (немає списку запитань).");
  }
  return {
    questions: data.questions.filter((q) => q && typeof q.id === "string" && KNOWN_TYPES.includes(q.type)).map(normalizeQuestion),
    progress: Array.isArray(data.progress) ? data.progress.filter((p) => p && typeof p.questionId === "string") : [],
    sessions: Array.isArray(data.sessions) ? data.sessions.filter((s) => s && s.date) : [],
    userDict: data.userDict && typeof data.userDict === "object"
      ? Object.fromEntries(Object.entries(data.userDict).filter(([, e]) => validUserEntry(e)))
      : {},
    skipped: data.questions.length - data.questions.filter((q) => q && typeof q.id === "string" && KNOWN_TYPES.includes(q.type)).length,
  };
}

/** true, якщо запис a новіший за b (порівнюємо дату-рядок ISO; немає дати = найстаріший) */
function isNewer(a, b, field) {
  return String(a?.[field] || "") > String(b?.[field] || "");
}

/**
 * Попередній аналіз файлу перед імпортом: що буде додано, що оновлено.
 * Нічого не змінює в базі.
 */
export async function analyzeImport(data) {
  const clean = cleanImport(data);
  const existing = new Map((await getAllQuestions()).map((q) => [q.id, q]));
  let added = 0, updated = 0, same = 0;
  for (const q of clean.questions) {
    const old = existing.get(q.id);
    if (!old) added++;
    else if (isNewer(q, old, "updated")) updated++;
    else same++;
  }
  return {
    questions: clean.questions.length,
    added, updated, same,
    skipped: clean.skipped,
    progress: clean.progress.length,
    sessions: clean.sessions.length,
    userDict: Object.keys(clean.userDict).length,
    existingTotal: existing.size,
    exported: data.exported || null,
    title: data.title || null,
  };
}

/**
 * Імпортує дані з файлу.
 * mode = "merge"   → додати до існуючих. Дублікатів за id не буває:
 *                    якщо запитання вже є — лишається новіша версія (за полем updated);
 *                    прогрес — новіший (за lastSeen); однакові сесії (за датою) не дублюються.
 * mode = "replace" → спершу все видалити, потім записати вміст файлу.
 * Повертає кількість запитань, які додано або оновлено.
 */
export async function importData(data, mode = "merge") {
  const clean = cleanImport(data);
  if (mode === "replace") await clearAll();

  const oldQuestions = new Map((await getAllQuestions()).map((q) => [q.id, q]));
  const oldProgress = new Map((await getAllProgress()).map((p) => [p.questionId, p]));
  const oldSessionDates = new Set((await getAllSessions()).map((s) => s.date));

  const questions = clean.questions.filter((q) => !oldQuestions.has(q.id) || isNewer(q, oldQuestions.get(q.id), "updated"));
  const progress = clean.progress.filter((p) => !oldProgress.has(p.questionId) || isNewer(p, oldProgress.get(p.questionId), "lastSeen"));
  const sessions = clean.sessions.filter((s) => !oldSessionDates.has(s.date));
  // Власні переклади: при «додати» — переклади з файлу доповнюють / замінюють наявні
  if (Object.keys(clean.userDict).length) setUserDict({ ...getUserDict(), ...clean.userDict });

  await withStores([STORE_QUESTIONS, STORE_PROGRESS, STORE_SESSIONS], "readwrite", (s) => {
    for (const q of questions) s[STORE_QUESTIONS].put(q); // put = записати або замінити за id
    for (const p of progress) s[STORE_PROGRESS].put(p);
    for (const sess of sessions) {
      const copy = { ...sess };
      delete copy.id; // номер присвоїть база
      s[STORE_SESSIONS].add(copy);
    }
  });
  return questions.length;
}

/** Завантажує стартовий набір прикладів з data/starter.json */
export async function loadStarter() {
  const response = await fetch("./data/starter.json");
  if (!response.ok) throw new Error("Не вдалося завантажити файл прикладів.");
  const data = await response.json();
  return importData(data, "merge");
}

/**
 * Версія 2: оновлює вже завантажені приклади (переклади тепер російською).
 * Замінює лише ті приклади, які користувач НЕ редагував (created = updated)
 * і для яких у файлі є новіша версія. Повертає кількість оновлених.
 */
export async function refreshStarterExamples() {
  const stored = (await getAllQuestions()).filter((q) => q.id.startsWith("q_starter_"));
  if (!stored.length) return 0;
  const response = await fetch("./data/starter.json");
  if (!response.ok) return 0;
  const fresh = new Map(((await response.json()).questions || []).map((q) => [q.id, q]));
  const toPut = stored
    .filter((q) => q.created === q.updated && fresh.has(q.id) && (fresh.get(q.id).updated || "") > (q.updated || ""))
    .map((q) => normalizeQuestion({ ...fresh.get(q.id), created: fresh.get(q.id).updated }));
  if (toPut.length) {
    await withStores(STORE_QUESTIONS, "readwrite", (st) => { for (const q of toPut) st[STORE_QUESTIONS].put(q); });
  }
  return toPut.length;
}

// ---------------------------------------------------------
// Налаштування (localStorage)
// ---------------------------------------------------------

export function getSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Змінює лише передані налаштування, решту лишає як є */
export function saveSettings(changes) {
  const updated = { ...getSettings(), ...changes };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
  } catch {
    // localStorage може бути недоступний (приватний режим) — тоді просто не зберігаємо
  }
  return updated;
}

// ---------------------------------------------------------
// Інше
// ---------------------------------------------------------

/** Просимо браузер не видаляти наші дані автоматично (коли мало місця) */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = await navigator.storage.persisted();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // не страшно — просто браузер не підтримує
  }
  return false;
}

/** Сьогоднішня дата у форматі "РРРР-ММ-ДД" (за місцевим часом) */
export function todayString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
