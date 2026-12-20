const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const worker = fs.readFileSync(path.join(__dirname, "../sw.js"), "utf8");
const scope = "https://example.test/simonov-excursion/";

function offline() {
  const pages = new Map([
    [new URL("index.html", scope).href, "simonov"],
    [new URL("moscow/", scope).href, "cached catalogue"],
  ]);
  const match = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url, scope);
    if (options?.ignoreSearch) url.search = "";
    return pages.get(url.href);
  };
  const handlers = {};
  vm.runInNewContext(worker, {
    URL, Request, Response, location: { origin: new URL(scope).origin },
    self: { registration: { scope }, addEventListener: (type, callback) => { handlers[type] = callback; } },
    caches: { match, open: async () => ({ match }) },
    fetch: async () => { throw new Error("network unavailable"); },
  });
  return (route, mode = "navigate") => {
    let response;
    handlers.fetch({ request: { url: new URL(route, scope).href, method: "GET", mode },
      respondWith: value => { response = value; } });
    return response;
  };
}
test("Simonov's own navigation can still use its saved homepage", async () => {
  const visit = offline();
  assert.equal(await visit("?offline=1"), "simonov");
  assert.equal(await visit("index.html"), "simonov");
});
test("an explicitly saved foreign page is not replaced by Simonov", async () => {
  assert.equal(await offline()("moscow/?view=all"), "cached catalogue");
});
test("a missing route, script, or recording never receives homepage HTML", async () => {
  const visit = offline();
  await assert.rejects(visit("moscow/martin.html"), /network unavailable/);
  await assert.rejects(visit("moscow/novospassky-chronicle.html"), /network unavailable/);
  await assert.rejects(visit("moscow/chronicle-clip.v2.js", "no-cors"), /network unavailable/);
  await assert.rejects(visit("?as-resource=1", "same-origin"), /network unavailable/);
  await assert.rejects(visit("moscow/audio/stop-01.mp3", "no-cors"), /network unavailable/);
});
