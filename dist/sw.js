const CACHE_NAME = "maeil-gongsu-v17";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=17",
  "./app.js?v=17",
  "./sync.js?v=17",
  "./docs.js?v=16",
  "./clock.js?v=16",
  "./manifest.webmanifest?v=4",
  "./icons/app-icon.svg",
  "./icons/app-icon-192.png",
  "./icons/app-icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== "maeil-state").map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match("./index.html")));
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      return response;
    }))
  );
});

// ── 저녁 미입력 알림 (설치한 앱 · 주기적 백그라운드 동기화를 지원하는 휴대폰) ──
const pad = (n) => String(n).padStart(2, "0");
async function checkReminder() {
  const cache = await caches.open("maeil-state");
  const res = await cache.match("./__reminder-state");
  if (!res) return;
  const state = await res.json();
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  if (!state.enabled || time < (state.remindAt || "19:00") || state.lastDate === today || state.notified === today) return;
  await self.registration.showNotification("매일공수대장", {
    body: "오늘 공수 입력하셨나요? 눌러서 바로 입력하세요.",
    icon: "./icons/app-icon-192.png",
    badge: "./icons/app-icon-192.png",
    tag: "gongsu-remind",
    data: { url: "./?action=add" }
  });
  await cache.put("./__reminder-state", new Response(JSON.stringify({ ...state, notified: today }), { headers: { "Content-Type": "application/json" } }));
}
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "gongsu-reminder") event.waitUntil(checkReminder());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./", self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const client = list.find((c) => c.url.startsWith(self.registration.scope));
    if (client) { client.navigate(url).catch(() => {}); return client.focus(); }
    return self.clients.openWindow(url);
  }));
});
