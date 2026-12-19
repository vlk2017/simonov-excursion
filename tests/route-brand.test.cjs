
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const top = path.join(__dirname, "..");
const routes = ["", "krutitsy", "klimenta", "ordynka"];
function read(dir, name) { return fs.readFileSync(path.join(top, dir, name), "utf8"); }

for (const dir of routes) {
  const name = dir || "simonov";
  test(name + ": shared inline mark, accessible local navigation and cached design", () => {
    const html = read(dir, "index.html"), css = read(dir, "css/route-brand.v1.css"), sw = read(dir, "sw.js");
    const link = dir ? "../moscow/" : "moscow/";
    assert(html.includes('class="tour-brand" href="' + link + '"'));
    assert(html.includes('class="tour-jump-brand" href="' + link + '">Храмы Москвы'));
    assert.match(html, /viewBox="0 0 48 48" aria-hidden="true" focusable="false"/);
    assert(html.includes('stroke-width="2" stroke-linecap="round"'));
    assert.equal(css, read("", "css/route-brand.v1.css"));
    assert.match(css, /#f8f3e8/);
    assert.match(css, /#813e34/);
    assert.match(css, /#292622/);
    assert.match(css, /:focus-visible/);
    assert.match(html, /href="css\/route-brand\.v1\.css"/);
    assert(JSON.parse(sw.match(/const CORE = (\[.*?\]);/s)[1]).includes("css/route-brand.v1.css"));
    assert.match(html, /id="stops-title" tabindex="-1"/);
    assert.match(html, /id="route-map-title" tabindex="-1"/);
    for(const id of ["btn-stops", "stops-title", "route-map-title", "list"]){
      assert.equal((html.match(new RegExp('id="'+id+'"', "g")) || []).length, 1, id);
    }
    const count = JSON.parse(read(dir,"data/points.json")).points.length;
    assert(html.includes("<li>" + count + " остановок</li>"));
  });

  test(name + ": route jumps move keyboard focus, run without GPS or autoplay, and leave the audio handler alone", () => {
    const html = read(dir, "index.html");
    const script = html.match(/<script id="tour-jump-behavior">([\s\S]*?)<\/script>/)[1];
    let click;
    const calls = [];
    const elements = Object.fromEntries(["stops-title","route-map-title","btn-start"].map(id=>[id,{
      focus: opts => { assert.equal(opts.preventScroll,true); calls.push("focus:"+id); },
      scrollIntoView: opts => { assert.equal(opts.block,"start"); calls.push("scroll:"+id); }
    }]));
    vm.runInNewContext(script,{
      document: { addEventListener: (event,fn)=>{ assert.equal(event,"click"); click=fn; }, getElementById: id=>elements[id] },
      window: { scrollTo: (x,y)=>{ assert.equal(x+y,0); calls.push("scroll:top"); } },
      state: { data: {} }, startTour: opts => { assert.equal(opts.askGps,false); calls.push("open"); }, showScreen: id=>calls.push("screen:"+id)
    });
    const run = action=>click({ target: { closest: ()=>action ? { dataset: { tourJump: action } } : null } });
    run("map"); run("list"); run("open-list"); run("cover"); run(null);
    assert.deepEqual(calls,["focus:route-map-title","scroll:route-map-title","focus:stops-title","scroll:stops-title","open","focus:stops-title","scroll:stops-title","screen:screen-cover","focus:btn-start","scroll:top"]);
  });
}

test("Krutitsy archive uses the same masthead without losing the comparison or return link", () => {
  const archive = read("krutitsy", "archive.html");
  assert(archive.includes('class="tour-brand" href="../moscow/"'));
  assert(archive.includes('href="css/route-brand.v1.css"'));
  assert(archive.includes('id="compare"'));
  assert(archive.includes('class="top" href="./"'));
});
