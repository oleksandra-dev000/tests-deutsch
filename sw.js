// =========================================================
// sw.js — service worker: завдяки йому застосунок працює без інтернету.
//
// Як це працює:
//   1. При першому відкритті браузер завантажує всі файли зі списку APP_FILES
//      у свій кеш (схованку на пристрої).
//   2. Далі кожен файл береться спершу з кешу (cache-first) — тому швидко й офлайн.
//      Якщо файлу в кеші немає — завантажуємо з мережі й теж кладемо в кеш.
//
// ⚠️ ВАЖЛИВО: після КОЖНОЇ зміни коду чи файлів збільшуйте номер версії нижче
//    (tests-v1 → tests-v2 …). Інакше на телефоні лишиться стара версія.
//    Побачивши новий номер, застосунок покаже банер «Доступна нова версія — Оновити».
//
// Нові файли коду додавайте в APP_FILES, нові пули й картинки — в OPTIONAL_FILES.
// =========================================================

const CACHE = "tests-v12";

const APP_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./js/app.js",
  "./js/checker.js",
  "./js/editor.js",
  "./js/exercises.js",
  "./js/settings.js",
  "./js/srs.js",
  "./js/stats.js",
  "./js/storage.js",
  "./js/ui.js",
  "./js/dict.js",
  "./js/translate.js",
  "./data/dict.json",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./data/starter.json",
];

// Необов'язкові файли: пули запитань і картинки до них.
// На опублікованому сайті їх немає (вони лише на комп'ютері) — тоді просто пропускаємо.
const OPTIONAL_FILES = [
  // Пули запитань (кнопка 📦 у редакторі)
  "./data/pools/index.json",
  "./data/pools/betriebsdienst-nachschieben.json",
  "./data/pools/betriebsdienst-bahnuebergang.json",
  "./data/pools/betriebsdienst-befehle.json",
  "./data/pools/betriebsdienst-gegengleis-sperrfahrt.json",
  "./data/pools/betriebsdienst-fahren-auf-sicht-zmba.json",
  "./data/pools/betriebsdienst-etcs.json",
  "./data/pools/betriebsdienst-begriffe.json",
  "./data/pools/betriebsdienst-probepruefung.json",
  "./data/pools/betriebsdienst-ergaenzung.json",
  "./data/pools/betriebsdienst-anlage67.json",
  "./data/pools/anlage5.json",
  "./data/pools/betriebsdienst-lek-unregelmaessigkeiten.json",
  // Картинки до запитань
  "./data/pools/img/a67-a11.svg",
  "./data/pools/img/a67-a12.svg",
  "./data/pools/img/a67-a18.svg",
  "./data/pools/img/a67-a23.svg",
  "./data/pools/img/a5-direkte-bremse.jpg",
  "./data/pools/img/lek1812-a1.svg",
  "./data/pools/img/lek1812-a4.svg",
  "./data/pools/img/lek1812-a10.svg",
  "./data/pools/img/lek1812-a14.svg",
  "./data/pools/img/lek1812-a15.svg",
  "./data/pools/img/lek1812-a17.svg",
  "./data/pools/img/bue-bue-tafel.svg",
  "./data/pools/img/bue-einschaltstrecke.svg",
  "./data/pools/img/bue-wiederholer.jpg",
  "./data/pools/img/bue0-dreieck.jpg",
  "./data/pools/img/bue2.svg",
  "./data/pools/img/bue3.svg",
  "./data/pools/img/bue4.svg",
  "./data/pools/img/bue5.svg",
  "./data/pools/img/sperrfahrt-cdorf.svg",
  "./data/pools/img/ts1.svg",
  "./data/pools/img/ts2.svg",
  "./data/pools/img/ts3.svg",
  "./data/pools/img/zs1.svg",
  "./data/pools/img/zs7.svg",
  "./data/pools/img/zs10.svg",
];

// 1. Встановлення: завантажити всі файли в новий кеш.
//    Нова версія НЕ вмикається сама — чекає, поки користувачка натисне «Оновити».
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // cache: "reload" — брати свіжі файли з сервера, а не зі звичайного кешу браузера
      // Основні файли — обов'язково (якщо хоч один не завантажився, встановлення повториться пізніше)
      cache.addAll(APP_FILES.map((url) => new Request(url, { cache: "reload" })))
        // Необов'язкові — по одному; відсутні файли тихо пропускаємо
        .then(() => Promise.all(OPTIONAL_FILES.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {}))))
    )
  );
});

// 2. Активація: видалити старі кеші (tests-v1, коли вже є tests-v2 тощо)
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("tests-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Кнопка «Оновити» в банері надсилає це повідомлення
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

// 3. Запити: спершу кеш, потім мережа
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // чужі сайти не чіпаємо
  if (url.pathname.includes("/tests/")) return;    // сторінка автотестів — завжди з мережі

  // Відкриття сторінки (будь-яка адреса застосунку) → index.html з кешу
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then((cached) => cached || fetch(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        // Файл, якого не було в списку, теж зберігаємо — наступного разу буде офлайн
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
