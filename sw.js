/* TOEIC Quest Service Worker — 网络优先生存，断网回退缓存 */
const CACHE = "toeic-quest-v24";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/style.css",
  "./js/app.js",
  "./js/content.js",
  "./js/auth.js",
  "./js/data-listening.js",
  "./js/data-part1.js",
  "./js/data-reading.js",
  "./js/data-part6.js",
  "./js/data-grammar.js",
  "./js/data-vocab.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 跨域资源（在线发音等）交给浏览器
  if (url.pathname.indexOf("/audio/") >= 0) {        // 音频体积大：缓存优先
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) { const clone = res.clone(); caches.open(CACHE).then(c => c.put(req, clone)); }
        return res;
      }))
    );
    return;
  }
  // 其余资源：网络优先，拿到最新版本就更新缓存；断网时用缓存
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok && res.type === "basic") {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return res;
    }).catch(() =>
      caches.match(req).then(hit => hit || caches.match("./index.html"))
    )
  );
});
