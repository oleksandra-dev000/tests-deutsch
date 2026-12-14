// =========================================================
// ui.js — дрібні допоміжні функції для інтерфейсу,
// які потрібні в багатьох файлах (щоб не повторювати код).
// =========================================================

/**
 * Робить текст безпечним для вставки в HTML.
 * Без цього символи < > & у запитанні могли б «зламати» сторінку.
 */
export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

let toastTimer = null;

/** Показує коротке повідомлення внизу екрана на кілька секунд */
export function toast(message, ms = 2500) {
  const box = document.getElementById("toast");
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, ms);
}

/**
 * Чи позначене запитання як «відповідь варто перевірити».
 * Старі дані (версія 1) мали для цього тег «перевірити» — теж враховуємо.
 */
export function needsCheck(q) {
  return !!(q && (q.needsCheck || (Array.isArray(q.tags) && q.tags.includes("перевірити"))));
}

/** HTML-значок «⚠ перевірити» для показу біля відповіді */
export function needsCheckHtml(q) {
  return needsCheck(q)
    ? `<div class="check-note">⚠ Цю відповідь варто перевірити за джерелом — вона може бути неточною.</div>`
    : "";
}

/** Українські назви типів вправ */
export const TYPE_NAMES = {
  mc: "Тест",
  tf: "Richtig / Falsch",
  match: "Поєднання",
  open: "Письмово",
  vocab: "Слово",
  gap: "Пропуск",
  card: "Розгорнута",
  defgap: "Визначення",
};

/**
 * Визначення з пропусками: пропущені слова в тексті позначені {фігурними дужками}.
 * Повертає { parts: [текст, текст, …], gaps: [слово, …] } — parts на 1 довший за gaps.
 */
export function parseDefgap(text) {
  const parts = [];
  const gaps = [];
  let last = 0;
  for (const m of String(text || "").matchAll(/\{([^{}]+)\}/g)) {
    parts.push(String(text).slice(last, m.index));
    gaps.push(m[1].trim());
    last = m.index + m[0].length;
  }
  parts.push(String(text || "").slice(last));
  return { parts, gaps };
}

/** Текст визначення: з пропусками «___» або з уставленими словами */
export function defgapText(q, filled = false) {
  const { parts, gaps } = parseDefgap(q.prompt);
  return parts.map((p, i) => p + (i < gaps.length ? (filled ? gaps[i] : "___") : "")).join("");
}

/** HTML картинки запитання (або порожньо). Натискання — збільшити на весь екран. */
export function imageHtml(q) {
  if (!q || !q.image) return "";
  return `<img class="q-image" src="${escapeHtml(q.image)}" alt="Ілюстрація до запитання" loading="lazy" title="Натисніть, щоб збільшити">`;
}

/** Підключає збільшення картинок усередині root (натиснути — на весь екран, ще раз — назад) */
export function wireImageZoom(root) {
  root.querySelectorAll("img.q-image").forEach((img) => {
    img.addEventListener("click", () => img.classList.toggle("q-image-full"));
  });
}

/**
 * Зменшує вибране фото і перетворює його на текст (data URL),
 * щоб зберегти разом із запитанням у базі. Макс. сторона — maxSide пікселів.
 */
export function fileToDataUrl(file, maxSide = 1200) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";               // прозорий фон (PNG) → білий
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Не вдалося відкрити картинку")); };
    img.src = url;
  });
}

/** Переклад слова (російською) одним рядком: «учреждение, ведомство» */
export function ruText(q) {
  return Array.isArray(q.ru) ? q.ru.join(", ") : String(q.ru || "");
}

/** Короткий текст запитання для списків (для vocab — саме слово) */
export function questionTitle(q) {
  if (q.type === "vocab") return `${q.de} — ${ruText(q)}`;
  if (q.type === "defgap") return `${q.term || "Визначення"}: ${defgapText(q)}`;
  return q.prompt || "(без тексту)";
}
