// Service worker: cho phép mở app và xem Mục lục khi không có mạng.
const SHELL = "shell-v3";
const DATA = "data-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/index.html", "/manifest.webmanifest", "/favicon.png"])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA].includes(k)).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

// stale-while-revalidate: trả cache ngay, đồng thời cập nhật bản mới
async function swr(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  const network = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Mục lục cây thuốc + ảnh đại diện loài -> dùng được offline
  if (url.pathname.startsWith("/api/species") || url.pathname.startsWith("/files/species/")) {
    e.respondWith(swr(req, DATA));
    return;
  }
  if (url.pathname.startsWith("/api/")) return; // các API khác luôn đi mạng
  if (url.pathname.startsWith("/files/model/")) return; // model offline do app tự lưu riêng (Cache Storage)

  // điều hướng trang -> index.html (SPA)
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/index.html")));
    return;
  }
  // JS/CSS/ảnh tĩnh
  e.respondWith(swr(req, SHELL));
});
