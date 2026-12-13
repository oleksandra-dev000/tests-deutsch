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

/** Німецькі літери для кнопок над полями введення */
export const SPECIAL_CHARS = ["ä", "ö", "ü", "ß", "Ä", "Ö", "Ü"];

/** HTML панелі кнопок ä ö ü ß */
export function charPanelHtml() {
  return `<div class="char-panel" aria-label="Німецькі літери">
    ${SPECIAL_CHARS.map((c) => `<button type="button" class="char-btn" data-char="${c}" tabindex="-1">${c}</button>`).join("")}
  </div>`;
}

/** Вставляє текст у поле в місце курсора (замість виділеного, якщо є) */
export function insertAtCursor(input, text) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.setRangeText(text, start, end, "end");
  input.focus();
  input.dispatchEvent(new Event("input", { bubbles: true }));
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
};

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

/** Короткий текст запитання для списків (для vocab — саме слово) */
export function questionTitle(q) {
  if (q.type === "vocab") {
    const uk = Array.isArray(q.uk) ? q.uk.join(", ") : q.uk;
    return `${q.de} — ${uk}`;
  }
  return q.prompt || "(без тексту)";
}
