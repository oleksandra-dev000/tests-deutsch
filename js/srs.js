// =========================================================
// srs.js — інтервальне повторення за системою Leitner (розділ 7)
//
// Кожне запитання лежить в одній з 5 «коробок».
// Правильно → у наступну коробку (показати пізніше).
// Неправильно → назад у коробку 1 (показати сьогодні ж).
// =========================================================

import { todayString } from "./storage.js";

/** Через скільки днів показати знову, залежно від коробки */
export const BOX_DAYS = { 1: 0, 2: 1, 3: 3, 4: 7, 5: 21 };

/** Дата "РРРР-ММ-ДД", що настане через days днів */
export function addDays(days, from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return todayString(d);
}

/**
 * Повертає НОВИЙ запис прогресу після відповіді.
 * result: "correct" | "almost" | "wrong"
 *  • correct → +1 коробка (макс. 5)
 *  • almost  → коробка та сама (у статистиці — як правильна)
 *  • wrong   → коробка 1
 */
export function applyResult(progress, result, userAnswer = "") {
  const p = { ...progress };
  p.attempts = (p.attempts || 0) + 1;
  p.correct = p.correct || 0;
  p.almostCorrect = p.almostCorrect || 0;
  let box = p.box || 1;

  if (result === "correct") {
    p.correct++;
    box = Math.min(5, box + 1);
  } else if (result === "almost") {
    p.almostCorrect++;
  } else {
    box = 1;
  }

  p.box = box;
  p.dueDate = addDays(BOX_DAYS[box]);
  p.lastAnswer = String(userAnswer ?? "");
  p.lastResult = result;
  p.lastSeen = new Date().toISOString();
  return p;
}

// ---------------------------------------------------------
// Що показувати сьогодні
// ---------------------------------------------------------

/** Чи настав час повторити запитання (нове запитання без прогресу — теж так) */
export function isDue(progress, today = todayString()) {
  return !progress || !progress.dueDate || progress.dueDate <= today;
}

/**
 * Запитання, які треба повторити сьогодні, у порядку важливості:
 * спершу найдавніше «прострочені», при однаковій даті — з меншої коробки.
 * progressById — Map: id запитання → запис прогресу
 */
export function dueQuestions(questions, progressById, today = todayString()) {
  return questions
    .filter((q) => isDue(progressById.get(q.id), today))
    .sort((a, b) => {
      const pa = progressById.get(a.id);
      const pb = progressById.get(b.id);
      const da = pa?.dueDate || today;
      const db = pb?.dueDate || today;
      if (da !== db) return da < db ? -1 : 1;
      return (pa?.box || 1) - (pb?.box || 1);
    });
}

/** Запитання, на які остання відповідь була неправильною */
export function mistakeQuestions(questions, progressById) {
  return questions.filter((q) => progressById.get(q.id)?.lastResult === "wrong");
}
