
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(process.env.TEST_ROUTE_ROOT || path.join(__dirname, ".."));
const source = fs.readFileSync(path.join(__dirname, "../sw.js"), "utf8");
const { points } = JSON.parse(fs.readFileSync(path.join(root, "data/points.json"), "utf8"));
const scope = "https://museum.test/simonov/klimenta/";
const href = x => new URL(x?.url || x, scope).href;
const marker = href("offline-bundle-v2");
const seven = points.map(p => p.audioLocal || p.audio);
const thumb = src => src.replace(/^img\/then\//, "img/thumbs/")
  .replace(/^img\/now\/(.+)\.jpg$/, "img/thumbs/$1-now.jpg");
const route = new Set(["data/points.json"]);
for (const p of points) {
  route.add(p.script);
  if (p.ttsScript) route.add(p.ttsScript);
  for (const photo of [...p.photos, ...p.photos.map(photo => photo.now), p.nowContext, p.heroNow]) {
    if (photo) { route.add(photo.src); route.add(thumb(photo.src)); }
  }
}
const assets = [...route];
const mime = { ".mp3": "audio/mpeg", ".jpg": "image/jpeg", ".html": "text/html", ".txt": "text/plain" };

function fixture() {
  const events = {}, files = new Map(), requests = [], unavailable = new Set();
  const cacheNames = new Set(["klimenta-v1", "klimenta-obsolete", "krutitsy-v2", "simonov-v2"]);
  let offline = false, quota = false, claimed = false;
  function response(bytes, status = 200, headers = {}) {
    return { status, headers: new Headers(headers), redirected: false,
      async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
      async json() { return JSON.parse(bytes.toString("utf8")); },
      async text() { return bytes.toString("utf8"); },
      clone() { return this; } };
  }
  const network = async req => {
    const url = new URL(href(req)); requests.push(url.href);
    if (!url.href.startsWith(scope)) throw new Error("forbidden-network");
    if (offline) throw new Error("offline");
    const rel = url.pathname.slice(new URL(scope).pathname.length) || "index.html";
    if (unavailable.has(rel) || !fs.existsSync(path.join(root, rel))) return response(Buffer.from("not found"), 404);
    return response(fs.readFileSync(path.join(root, rel)), 200, { "Content-Type": mime[path.extname(rel)] || "application/octet-stream" });
  };
  const cache = {
    async match(k, opt) { const u = new URL(href(k)); if (opt?.ignoreSearch) u.search = ""; return files.get(u.href)?.clone(); },
    async put(k, r) { if (quota) throw Error("quota"); files.set(href(k), r.clone()); },
    async delete(k) { return files.delete(href(k)); },
    async addAll(reqs) { for (const req of reqs) { const r = await network(req); if (r.status !== 200) throw Error("addAll non-200"); await this.put(req, r); } }
  };
  vm.runInContext(source, vm.createContext({ URL, Request, Response, caches: { open: async name => {
    assert.equal(name, "klimenta-v1"); return cache;
  }, keys: async () => [...cacheNames], delete: async k => cacheNames.delete(k) }, fetch: network, self: { registration: { scope }, async skipWaiting() {}, clients: { async claim() { claimed = true; } },
    addEventListener: (name, fn) => { events[name] = fn; } } }));
  async function message(tracks, routeFiles, progress = true) {
    const signals = []; let pending;
    events.message({ data: { type: "precache", files: tracks, progress,
      ...(routeFiles === undefined ? {} : { routeFiles }) },
    ports: [{ postMessage: result => signals.push(result) }], waitUntil: p => { pending = p; } });
    await pending; return signals;
  }
  function request(url, headers = {}, mode = "cors") {
    let pending;
    events.fetch({ request: { method: "GET", url: href(url), mode, headers: new Headers(headers) },
      respondWith: p => { pending = p; } });
    return pending;
  }
  async function event(name) { let pending; events[name]({ waitUntil: p => { pending = p; } }); await pending; }
  return { files, requests, unavailable, cacheNames, cache, message, request, event, response,
    claimed: () => claimed, offline() { offline = true; }, online() { offline = false; }, quota() { quota = true; } };
}

test("actual 7 recordings and route assets form a unique on-site package, excluding maps and any archive page", async () => {
  const f = fixture();
  assert.equal(new Set(seven).size, 7);
  const signals = await f.message(seven, assets);
  const result = signals.at(-1);
  assert.equal(result.ok, true, JSON.stringify(result.failed));
  const manifest = await f.files.get(marker).json();
  assert.equal(manifest.length, new Set(manifest).size);
  assert.equal(signals.at(-2).progress, manifest.length);
  for (const file of ["./", "index.html", "js/app.js", "SOURCES.md", "RIGHTS.md", "img/now/church-2013.jpg", ...seven, ...assets]) {
    assert(manifest.includes(file), file);
    assert.equal(f.files.get(href(file))?.status, 200, file);
  }
  assert(!manifest.some(x => x === "archive.html" || /^(https?:|\/)|tiles?|leaflet/i.test(x)));
  assert(f.requests.every(x => x.startsWith(scope)));
  assert.equal(f.request("https://a.tile.openstreetmap.org/17/1/1.png"), undefined);
  assert.equal(f.request("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"), undefined);
  assert.equal(f.request("archive.html", {}, "navigate"), undefined);
});

test("origin unavailable: reopen the real tour, read transcript and source note, see paired photo, and seek each real MP3", async () => {
  const f = fixture(); assert((await f.message(seven, assets)).at(-1).ok); f.offline();
  assert.match(await (await f.request("./?reopen=1", {}, "navigate")).text(), /Храм Климента/);
  assert.equal((await f.request("SOURCES.md", {}, "navigate")).status, 200);
  assert.match(await (await f.request(points[0].script)).text(), /\S/);
  const pair = points.flatMap(p => p.photos).find(p => p.now);
  assert(pair);
  for (const image of [pair.src, pair.now.src, thumb(pair.src), thumb(pair.now.src)]) {
    const res = await f.request(image);
    assert.equal(res.status, 200, image);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), fs.readFileSync(path.join(root, image)));
  }
  for (const track of seven) {
    const real = fs.readFileSync(path.join(root, track));
    const r = await f.request(track, { range: "bytes=100-129" });
    assert.equal(r.status, 206, track);
    assert.equal(r.headers.get("content-range"), "bytes 100-129/" + real.length);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), real.subarray(100, 130));
  }
  const track = seven[0], real = fs.readFileSync(path.join(root, track));
  const suffix = await f.request(track, { range: "bytes=-10" });
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), real.subarray(-10));
  assert.equal((await f.request(track, { range: "bytes=" + real.length + "-" })).status, 416);
  assert.equal((await f.request(track, { range: "bytes=0-1,4-5" })).status, 200);
});

test("missing paired photo refuses success, identifies the missing file, then recovers after retry", async () => {
  const f = fixture();
  const missing = points.flatMap(p => p.photos).find(p => p.now).now.src;
  f.unavailable.add(missing);
  const failed = (await f.message(seven, assets)).at(-1);
  assert.equal(failed.ok, false);
  assert(failed.failed.some(x => x.file === missing && x.reason === "http-404"), JSON.stringify(failed.failed));
  assert(!f.files.has(marker));
  f.unavailable.delete(missing);
  assert((await f.message(seven, assets)).at(-1).ok);
  assert.equal(f.files.get(href(missing)).status, 200);
  assert(f.files.has(marker));
});

test("cached file lost later: failed offline repair invalidates v2 but preserves other downloaded tracks", async () => {
  const f = fixture(); assert((await f.message(seven, assets)).at(-1).ok);
  const missing = points[0].script;
  f.files.delete(href(missing));
  f.offline();
  const failed = (await f.message(seven, assets)).at(-1);
  assert.equal(failed.ok, false);
  assert(failed.failed.some(x => x.file === missing && x.reason === "network"));
  assert(!f.files.has(marker));
  assert(seven.every(x => f.files.has(href(x))));
  f.online();
  assert((await f.message(seven, assets)).at(-1).ok);
});

test("v1 audio and fallback prefetch stay compatible; activation preserves downloaded files", async () => {
  const f = fixture();
  assert((await f.message(seven, undefined)).at(-1).ok);
  assert(!f.files.has(marker));
  await f.event("activate");
  assert(f.claimed()); assert(seven.every(file => f.files.has(href(file))));
  assert.deepEqual([...f.cacheNames], ["klimenta-v1", "krutitsy-v2", "simonov-v2"]);
  assert((await f.message(assets, undefined, false)).at(-1).ok);
  assert(!f.files.has(marker));
  assert((await f.message(seven, assets)).at(-1).ok);
  assert.equal(f.requests.filter(x => x === href(seven[0])).length, 1);
});

test("refuses foreign, aliased or incomplete v2 packs and does not intercept other routes", async () => {
  const f = fixture();
  for (const [tracks, paths] of [[seven.slice(1), assets], [[...seven, seven[0]], assets], [seven, []], [seven, [...assets, assets[0]]],
    [seven, [...assets, "../krutitsy/img/foreign.jpg"]], [seven, [...assets, "https://foreign.test/img/x.jpg"]],
    [seven, [...assets, "img/./x.jpg"]], [seven, [...assets, "archive.html"]]]) {
    assert.equal((await f.message(tracks, paths)).at(-1).ok, false);
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.request("../krutitsy/audio/a.mp3"), undefined);
  assert.equal(f.request("../klimenta-neighbor/img/a.jpg"), undefined);
  assert(!f.files.has(marker));
});

test("uses a full recording after a legacy partial cache hit; quota failure does not break online shell", async () => {
  const f = fixture(), track = seven[0];
  f.files.set(href(track), f.response(Buffer.from("partial"), 206, { "Content-Range": "bytes 0-5/100" }));
  assert((await f.message(seven, assets)).at(-1).ok);
  assert.equal(f.files.get(href(track)).status, 200);
  const fresh = fixture(); fresh.quota();
  assert.equal((await fresh.request("./", {}, "navigate")).status, 200);
  assert.equal((await fresh.request("img/now/church-2013.jpg")).status, 200);
});
