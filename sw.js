// Keeps the app and its audio on the phone so it opens and plays with no internet.
const SHELL = "shell-fbf0ee7cc7", AUDIO = "audio-1", FONTS = "fonts-1";
const FILES = ["./", "app.js", "clip.js", "style.css", "manifest.webmanifest", "icon.png", "phrases.json", "config.json"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith("shell-") && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

// Phones ask for audio in byte ranges, so a saved clip has to be cut to fit the request.
async function cut(req, res) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (!m || (!m[1] && !m[2])) return res;
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  const start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(buf.slice(start, end + 1), { status: 206, headers: { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 } });
}
async function audio(req) {
  const store = await caches.open(AUDIO), url = req.url.split("?")[0];
  let res = await store.match(url);
  if (!res) {
    res = await fetch(url); // the whole clip, so it can be kept
    if (!res.ok) return res;
    await store.put(url, res.clone());
  }
  return cut(req, res);
}
/** Answers from the copy on the phone straight away, and refreshes that copy in the background. */
function kept(e, name) {
  e.respondWith((async () => {
    const store = await caches.open(name), hit = await store.match(e.request, { ignoreSearch: name === SHELL });
    const net = fetch(e.request).then((r) => { if (r.ok) store.put(e.request, r.clone()); return r; });
    if (!hit) return net;
    e.waitUntil(net.catch(() => {}));
    return hit;
  })());
}
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.origin !== location.origin) { if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) kept(e, FONTS); return; }
  if (u.pathname.includes("/audio/")) e.respondWith(audio(e.request));
  else if (!u.pathname.includes("/api/")) kept(e, SHELL);
});
