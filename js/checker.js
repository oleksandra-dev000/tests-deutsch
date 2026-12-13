// =========================================================
// checker.js — перевірка письмових відповідей з допуском неточностей
//
// Головна функція:  check(userInput, question, options)
// Повертає:
//   {
//     result:  "correct" | "almost" | "wrong",
//     matched: "Berlin",          // з яким варіантом відповіді порівнювали (найкращий збіг)
//     diff:    [{ text, ok }],    // правильна відповідь шматками: ok=false — тут була помилка
//     message: "Майже! ...",      // текст для показу
//     hint:    "München",         // (необов'язково) правильне написання, якщо писали ae/oe/ue/ss
//     distance: 1                 // скільки помилок (для налагодження)
//   }
//
// Що використовується з запитання:
//   answers: ["..."]          — усі прийнятні відповіді
//   tolerance                 — strict | normal | lenient
//   requireArticle: true      — артикль обов'язковий
//   keywords: ["..."]         — ці слова мають бути у відповіді обов'язково
// =========================================================

const ARTICLES = ["der", "die", "das"];

// ---------------------------------------------------------
// 1. Нормалізація тексту
// ---------------------------------------------------------

/**
 * Приводить текст до «порівнюваного» вигляду:
 * NFC, без зайвих пробілів, маленькі літери, без лапок і кінцевих розділових знаків.
 */
export function normalize(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/["'„“”‚‘’«»‹›`]/g, "")   // лапки прибираємо всюди
    .replace(/\s+/g, " ")               // кілька пробілів (і переносів) → один
    .trim()
    .replace(/[.,!?;:]+$/g, "")         // кінцеві розділові знаки
    .trim()
    .toLocaleLowerCase("de");
}

/**
 * «Згортає» умлаути: ä→ae, ö→oe, ü→ue, ß→ss.
 * Тоді "muenchen" і "münchen" стають однаковими.
 */
export function foldUmlauts(text) {
  return text
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
}

// ---------------------------------------------------------
// 2. Відстань між рядками (Дамерау-Левенштейн)
//    = скільки мінімум правок (вставити / видалити / замінити літеру
//      або переставити дві сусідні) треба, щоб з одного рядка зробити інший.
// ---------------------------------------------------------

/** Таблиця відстаней — потрібна і для числа, і для підсвічування помилок */
function distanceTable(a, b) {
  const n = a.length;
  const m = b.length;
  const d = [];
  for (let i = 0; i <= n; i++) {
    d.push(new Array(m + 1).fill(0));
    d[i][0] = i;
  }
  for (let j = 0; j <= m; j++) d[0][j] = j;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,         // видалити
        d[i][j - 1] + 1,         // вставити
        d[i - 1][j - 1] + cost,  // замінити (або однакові)
      );
      // перестановка двох сусідніх літер = 1 помилка
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d;
}

/** Відстань між двома рядками (число помилок) */
export function distance(a, b) {
  const A = Array.from(a);  // Array.from правильно ділить рядок на символи
  const B = Array.from(b);
  return distanceTable(A, B)[A.length][B.length];
}

// ---------------------------------------------------------
// 3. Допуск: скільки помилок можна, залежно від довжини відповіді (розділ 5.2)
// ---------------------------------------------------------

export function allowedErrors(length, tolerance = "normal") {
  if (tolerance === "strict") return 0;
  const lenient = tolerance === "lenient";
  if (length <= 4) return lenient ? 1 : 0;
  if (length <= 8) return lenient ? 2 : 1;
  if (length <= 15) return lenient ? 3 : 2;
  // 16+ символів: відсоток від довжини
  return lenient
    ? Math.max(3, Math.round(length * 0.20))
    : Math.max(2, Math.round(length * 0.12));
}

// ---------------------------------------------------------
// 4. Артиклі
// ---------------------------------------------------------

/** Ділить "die Bescheinigung" на { article: "die", word: "bescheinigung" } (текст уже нормалізований) */
export function splitArticle(text) {
  const parts = text.split(" ");
  if (parts.length > 1 && ARTICLES.includes(parts[0])) {
    return { article: parts[0], word: parts.slice(1).join(" ") };
  }
  return { article: "", word: text };
}

// ---------------------------------------------------------
// 5. Підсвічування відмінностей
// ---------------------------------------------------------

/**
 * Ділить правильну відповідь (як вона записана, з великими літерами) на шматки:
 * [{ text: "Berl", ok: true }, { text: "in", ok: false }]
 * ok=false — у цих літерах користувачка помилилась.
 */
export function makeDiff(userText, correctText) {
  const U = Array.from(userText.toLocaleLowerCase("de"));
  const shown = Array.from(correctText);                 // що показуємо
  const C = Array.from(correctText.toLocaleLowerCase("de"));
  // якщо після зміни регістру довжина змінилась (рідкісні символи) — без підсвічування
  if (C.length !== shown.length) return [{ text: correctText, ok: true }];

  const d = distanceTable(U, C);
  const okFlags = new Array(C.length).fill(true);

  // Ідемо таблицею з кінця й дивимось, яка правка була на кожному кроці
  let i = U.length;
  let j = C.length;
  while (i > 0 || j > 0) {
    if (i > 1 && j > 1 && U[i - 1] === C[j - 2] && U[i - 2] === C[j - 1] && U[i - 1] !== C[j - 1]
        && d[i][j] === d[i - 2][j - 2] + 1) {
      okFlags[j - 1] = false; okFlags[j - 2] = false;      // переставлені літери
      i -= 2; j -= 2;
    } else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (U[i - 1] === C[j - 1] ? 0 : 1)) {
      if (U[i - 1] !== C[j - 1]) okFlags[j - 1] = false;    // замінена літера
      i--; j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      okFlags[j - 1] = false;                               // пропущена літера
      j--;
    } else {
      // зайва літера у відповіді користувачки — позначаємо сусідню літеру правильної відповіді
      if (j < C.length) okFlags[j] = false;
      else if (j > 0) okFlags[j - 1] = false;
      i--;
    }
  }

  // Склеюємо сусідні літери з однаковим статусом
  const result = [];
  shown.forEach((ch, k) => {
    const last = result[result.length - 1];
    if (last && last.ok === okFlags[k]) last.text += ch;
    else result.push({ text: ch, ok: okFlags[k] });
  });
  return result;
}

// ---------------------------------------------------------
// 6. Порівняння по словах (для довгих відповідей — розділ 5.3)
// ---------------------------------------------------------

/**
 * Яка частка слів збігається (від 0 до 1). Порядок слів не важливий,
 * кожне слово може мати невелику помилку.
 */
export function wordOverlap(userText, correctText) {
  const userWords = foldUmlauts(userText).split(" ").filter(Boolean);
  const correctWords = foldUmlauts(correctText).split(" ").filter(Boolean);
  if (!userWords.length || !correctWords.length) return 0;

  const used = new Array(userWords.length).fill(false);
  let matched = 0;
  for (const cw of correctWords) {
    const limit = allowedErrors(cw.length, "normal");
    const idx = userWords.findIndex((uw, k) => !used[k] && distance(uw, cw) <= limit);
    if (idx !== -1) { used[idx] = true; matched++; }
  }
  // ділимо на більшу кількість — щоб зайві слова теж знижували результат
  return matched / Math.max(correctWords.length, userWords.length);
}

/** Мінімальна частка збіглих слів для «майже» */
const WORD_OVERLAP_NEEDED = { strict: 1.01, normal: 0.85, lenient: 0.7 }; // strict: не застосовується

/** Чи є у відповіді всі ключові слова (з невеликим допуском на помилки) */
function missingKeywords(userText, keywords) {
  const userFolded = foldUmlauts(userText);
  const userWords = userFolded.split(" ");
  return keywords.filter((kw) => {
    const k = foldUmlauts(normalize(kw));
    if (!k) return false;
    if (userFolded.includes(k)) return false;
    const limit = allowedErrors(k.length, "normal");
    return !userWords.some((w) => distance(w, k) <= limit);
  });
}

// ---------------------------------------------------------
// 7. Порівняння з ОДНИМ варіантом відповіді
// ---------------------------------------------------------

/**
 * Повертає { dist, exact, viaUmlaut, length, articleProblem, ... } —
 * наскільки відповідь користувачки близька до цього варіанта.
 */
function compareOne(user, answerRaw, opts) {
  const answer = normalize(answerRaw);
  const u = splitArticle(user);
  const a = splitArticle(answer);

  // Пари рядків, які порівнюємо
  let pairs;
  let articleProblem = null;
  if (opts.requireArticle && a.article) {
    // Артикль обов'язковий: слово порівнюємо окремо, артикль — окремо
    pairs = [[u.word, a.word]];
    if (u.article !== a.article) articleProblem = { expected: a.article, given: u.article };
  } else {
    // Артикль не обов'язковий: приймаємо і з ним, і без нього
    pairs = [[user, answer], [u.word, a.word]];
  }

  let best = null;
  for (const [x, y] of pairs) {
    const exact = x === y;
    const viaUmlaut = !exact && foldUmlauts(x) === foldUmlauts(y);
    const dist = exact || viaUmlaut ? 0 : Math.min(distance(x, y), distance(foldUmlauts(x), foldUmlauts(y)));
    const cand = { dist, exact, viaUmlaut, length: Array.from(y).length, userPart: x, answerPart: y };
    if (!best || cand.dist < best.dist || (cand.dist === best.dist && cand.exact && !best.exact)) best = cand;
  }

  return {
    ...best,
    answerRaw,
    answer,
    articleProblem,
    // артикль користувачки відрізняється, хоч він і не обов'язковий
    otherArticle: !opts.requireArticle && u.article && a.article && u.article !== a.article ? a.article : null,
    overlap: Array.from(answer).length && answer.split(" ").length > 5 ? wordOverlap(user, answer) : 0,
  };
}

// ---------------------------------------------------------
// 8. Головна функція
// ---------------------------------------------------------

export function check(userInput, question = {}, options = {}) {
  const tolerance = question.tolerance || options.defaultTolerance || "normal";
  const answers = (Array.isArray(question.answers) ? question.answers : [question.answers])
    .filter((x) => typeof x === "string" && normalize(x) !== "");
  const user = normalize(userInput);
  const firstAnswer = answers[0] || "";

  // Порожня відповідь
  if (!user) {
    return {
      result: "wrong", matched: firstAnswer, diff: [{ text: firstAnswer, ok: true }],
      message: firstAnswer ? `Відповідь порожня. Правильно: ${firstAnswer}` : "Відповідь порожня.",
      distance: Infinity,
    };
  }
  // У запитання немає жодної правильної відповіді
  if (!answers.length) {
    return { result: "wrong", matched: "", diff: [], message: "У запитанні не задано правильної відповіді.", distance: Infinity };
  }

  // Порівнюємо з кожним варіантом і беремо найкращий
  const opts = { requireArticle: !!question.requireArticle };
  const results = answers.map((ans) => compareOne(user, ans, opts));
  results.sort((r1, r2) =>
    // спершу ті, де немає проблем з артиклем, потім — найменша відстань (відносно довжини)
    (!!r1.articleProblem - !!r2.articleProblem)
    || (r1.dist / Math.max(1, allowedErrors(r1.length, tolerance) + 1)) - (r2.dist / Math.max(1, allowedErrors(r2.length, tolerance) + 1))
    || r1.dist - r2.dist);
  const best = results[0];
  const correctText = String(best.answerRaw).trim();
  const diff = makeDiff(String(userInput ?? "").trim(), correctText);

  const limit = allowedErrors(best.length, tolerance);
  const wordsOk = best.overlap >= (WORD_OVERLAP_NEEDED[tolerance] ?? 0.85);
  let result;
  if (best.dist === 0) result = "correct";
  else if (best.dist <= limit || wordsOk) result = "almost";
  else result = "wrong";

  // Ключові слова (якщо задані) — обов'язкові
  const keywords = Array.isArray(question.keywords) ? question.keywords : [];
  if (keywords.length && result !== "wrong") {
    const missing = missingKeywords(user, keywords);
    if (missing.length) {
      return {
        result: "wrong", matched: correctText, diff, distance: best.dist,
        message: `Не вистачає ключових слів: ${missing.join(", ")}. Правильно: ${correctText}`,
      };
    }
  }

  // Слово правильне, але артикль неправильний / пропущений
  if (best.articleProblem && result !== "wrong") {
    const { expected, given } = best.articleProblem;
    return {
      result: "wrong", matched: correctText, diff, distance: best.dist,
      message: given
        ? `Слово правильне, але артикль — ${expected}`
        : `Слово правильне, але потрібен артикль — ${expected}`,
    };
  }

  // Готуємо повідомлення
  let message;
  let hint;
  if (result === "correct") {
    message = "Правильно!";
    if (best.viaUmlaut) {
      hint = correctText;
      message = `Правильно! Пишеться так: ${correctText}`;
    }
    if (best.otherArticle) message += ` (Зверніть увагу: артикль — ${best.otherArticle})`;
  } else if (result === "almost") {
    message = `Майже! Правильно пишеться: ${correctText}`;
  } else {
    message = `Неправильно. Правильна відповідь: ${correctText}`;
  }

  const out = { result, matched: correctText, diff, message, distance: best.dist };
  if (hint) out.hint = hint;
  return out;
}
