/* Krutitsy excursion (подпапка /krutitsy/, свой service worker и свой кэш): offline cache. Pages and data: network first. Audio and photos: cache first. */
// Обновляем архив с главой о советском периоде, не удаляя скачанные записи.
const CACHE = "krutitsy-v2";
const CORE = ["./", "index.html", "css/style.css", "css/kremlin.css", "css/identity.css", "css/cover-chronicle.css", "css/route-brand.v1.css", "js/app.js", "js/nav-core.js", "data/points.json", "manifest.webmanifest", "archive.html"];


const scope = new URL(self.registration.scope);
const ARCHIVE = [
  "archive.html", "SOURCES.md", "RIGHTS.md",
  "img/then/naidenov-1882-sobor.jpg", "img/then/naidenov-1884-terem.jpg",
  "img/then/volkov-1900-nadgrobiya.jpg", "img/then/bondarenko-1909-terem.jpg",
  "img/then/album-1913-kazarmy.jpg", "img/then/loc-photochrom-vorota.jpg",
  "img/now/terem-north-2014.jpg", "img/now/terem-gate-2026.jpg"
];
function scoped(input) {
  try {
    if (typeof input !== "string") return null;
    const u = new URL(input, scope);
    if (u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return null;
    return u;
  } catch { return null; }
}
const CACHEABLE = /^(?:(?:audio|img)\/|(?:scripts|tts)\/[^/]+\.txt$)/i;
const bundleAllowed = u => u && !u.search && !u.hash &&
  (CACHEABLE.test(u.pathname.slice(scope.pathname.length)) || [...CORE, ...ARCHIVE].includes(u.pathname.slice(scope.pathname.length) || "./"));

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(new URL(u, scope), { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // Keep the existing v2 cache and user's downloaded tracks across this update.
  e.waitUntil(self.clients.claim());
});
self.addEventListener("message", e => {
  if (!e.data || e.data.type !== "precache" || !Array.isArray(e.data.files)) return;
  const port = e.ports && e.ports[0];
  const audio = [...new Set(e.data.files)].map(scoped);
  const validAudio = audio.length === 8 && new Set(audio.map(u => u?.href)).size === 8 && audio.every(u => u && bundleAllowed(u) && /^audio\/[^?]+\.mp3$/i.test(u.pathname.slice(scope.pathname.length)));
  // Старый клиент по-прежнему может сохранить аудио и архив, но v2 подтверждает
  // также сам маршрут: оболочку, тексты и все изображения точек.
  const v2 = !!e.data.progress && Object.prototype.hasOwnProperty.call(e.data, "routeFiles");
  const routes = v2 && Array.isArray(e.data.routeFiles) ? e.data.routeFiles : [];
  const isRouteFile = file => {
    const u = scoped(file);
    return u && bundleAllowed(u) && u.pathname.slice(scope.pathname.length) === file &&
      (file === "data/points.json" || /^(?:(?:scripts|tts)\/[^/]+\.txt|img\/.+)$/i.test(file));
  };
  const validRoutes = routes.includes("data/points.json") &&
    routes.filter(f => typeof f === "string" && /^scripts\//.test(f)).length >= 8 &&
    new Set(routes).size === routes.length && routes.every(isRouteFile);
  if (v2 && (!validRoutes || !validAudio || e.data.files.length !== 8)) {
    if (port) port.postMessage({ ok: false, done: true, failed: [{ file: "(некорректный список)", reason: "route-assets-and-eight-tracks-required" }] });
    return;
  }
  const files = [...new Set([
    ...e.data.files, ...(e.data.progress ? ARCHIVE : []), ...(v2 ? [...CORE, ...routes] : [])
  ])];
  e.waitUntil(caches.open(CACHE).then(async c => {
    let ok = true, done = 0;
    const failed = [];
    const complete = hit => hit?.status === 200 && !hit.headers.has("content-range");
    const note = (u, reason) => failed.push({ file: u ? u.pathname.slice(scope.pathname.length) : "(неверный путь)", reason });
    for (const f of files) {
      const u = scoped(f);
      try {
        if (!bundleAllowed(u)) { note(u, "path"); ok = false; continue; }
        if (!complete(await c.match(u.href))) {
          let resp;
          try { resp = await fetch(u.href, { mode: "same-origin", redirect: "error", cache: "reload" }); }
          catch { note(u, "network"); ok = false; continue; }
          if (!complete(resp)) { note(u, "http-"+resp.status); ok = false; continue; }
          await c.put(u.href, resp);
        }
      } catch { note(u, "cache"); ok = false; }
      finally { if (e.data.progress && port) port.postMessage({ progress: ++done, total: files.length }); }

    }
    if (e.data.progress) {
      const marker = new URL(v2 ? "offline-bundle-v2" : "offline-bundle-v1", scope).href;
      try {
        const assets = v2 ? files.map(f => new URL(f, scope)) : [...audio, ...ARCHIVE.map(f => new URL(f, scope))];
        if (!validAudio) { note(null, "eight-distinct-tracks-required"); ok = false; }
        else {
          for (const asset of assets) {
            const hit = await c.match(asset.href);
            if (!complete(hit)) { note(asset, "cache-incomplete"); ok = false; }
          }
        }
        if (ok) {
          const manifest = [...new Set(assets.map(u => u.pathname.slice(scope.pathname.length) || "./"))];
          await c.put(marker, v2 ? new Response(JSON.stringify(manifest), {
            headers: { "Content-Type": "application/json; charset=utf-8" }
          }) : new Response("1"));
        } else if (validAudio) await c.delete(marker);
      } catch { ok = false; }
    }
    if (port) port.postMessage({ ok, done: true, failed });
  }));
});

// A malformed or unsupported range is ignored. A valid but unsatisfiable range
// receives 416. Safari's bounded, open-ended, and suffix byte requests get 206.
async function rangeFrom(resp, range) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!m || (!m[1] && !m[2])) return resp;
  const buf = await resp.arrayBuffer();
  const size = BigInt(buf.byteLength);
  const a = m[1] ? BigInt(m[1]) : null, b = m[2] ? BigInt(m[2]) : null;
  if (size === 0n || (a !== null && (a >= size || (b !== null && b < a))) || (a === null && b === 0n)) {
    return new Response(null, {status:416,headers:{"Content-Range":"bytes */"+size,"Accept-Ranges":"bytes"}});
  }
  const start = a !== null ? a : b >= size ? 0n : size - b;
  const end = a === null || b === null || b >= size ? size - 1n : b;
  return new Response(buf.slice(Number(start),Number(end+1n)), {
    status:206, headers:{"Content-Type":resp.headers.get("content-type") || "audio/mpeg",
      "Content-Range":"bytes "+start+"-"+end+"/"+size,"Content-Length":String(end-start+1n),"Accept-Ranges":"bytes"}
  });
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = scoped(req.url);
  if (!u) return;
  const path = u.pathname.slice(scope.pathname.length);
  const media = CACHEABLE.test(path);
  const isAudio = path.startsWith("audio/") && /\.mp3$/i.test(path);
  if (!media && !CORE.includes(path || "./") && !ARCHIVE.includes(path)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    if (media) {
      const hit = await c.match(req, {ignoreSearch:true});
      if (hit && hit.status === 200 && !hit.headers.has("content-range")) {
        const range = req.headers.get("range");
        return isAudio && range && !req.headers.has("if-range") ? rangeFrom(hit, range) : hit;
      }
      const net = await fetch(req);
      if (!isAudio && net.status === 200 && !net.redirected) {
        try { await c.put(req, net.clone()); } catch { /* Online response still works on cache quota failure. */ }
      }
      return net;
    }
    try {
      const net = await fetch(req, {cache:"no-cache"});
      if (net.status === 200 && !net.redirected) {
        try { await c.put(req, net.clone()); } catch { /* Online response still works on cache quota failure. */ }
      }
      return net;
    } catch (err) {
      const hit = await c.match(req,{ignoreSearch:true});
      if (hit) return hit;
      if (path === "archive.html" && req.mode === "navigate") return new Response(
        "<!doctype html><meta charset=utf-8><title>Архив без сети</title><p>Фотоархив ещё не сохранён. Откройте прогулку с интернетом и скачайте офлайн-пакет.</p><a href='./'>К прогулке</a>",
        {status:503,headers:{"Content-Type":"text/html; charset=utf-8"}});
      throw err;
    }
  })());
});
