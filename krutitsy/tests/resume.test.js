const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function app() {
  const elements = new Map(), storage = new Map();
  const audio = { currentTime: 0, duration: 90, readyState: 1, ended: false, seeking: false, getAttribute: () => "audio/test.mp3" };
  elements.set("#player", audio);
  const scope = vm.createContext({
    EventTarget, console, setTimeout, clearTimeout,
    NavCore: { createOffRouteTracker: () => ({}) },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    document: { querySelector: id => {
      if (!elements.has(id)) elements.set(id, { classList: { toggle() {} }, setAttribute() {} });
      return elements.get(id);
    } }
  });
  const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").split("\nmain().catch")[0];
  const run = script => vm.runInContext(script, scope);
  run(source);
  run('state.data = { points:[{id:"gate",num:1,title:"Вход"},{id:"tower",num:2,title:"Теремок"}] };');
  return { run, audio, storage };
}

test("возобновление принимает только известную и ещё не пройденную остановку", () => {
  const { run } = app();
  const restore = candidate => run("JSON.stringify(readCheckpoint(" + JSON.stringify(candidate) + ", state.data.points, state.visited))");
  assert.equal(restore('{"id":"tower","seconds":18.8}'), '{"id":"tower","seconds":18}');
  assert.equal(restore('{"id":"other","seconds":15}'), "null");
  assert.equal(restore('{"id":"gate","seconds":"15"}'), "null");
  assert.equal(restore('{"id":"gate","seconds":-1}'), "null");
  assert.equal(restore('null'), "null");
  assert.equal(restore('{'), "null");
  run('state.visited.tower = true;');
  assert.equal(restore('{"id":"tower","seconds":15}'), "null");
});

test("секунды возобновления ограничены реальной длительностью файла", () => {
  const { run } = app();
  assert.equal(run("capPosition(200, 36.7)"), 35);
  assert.equal(run("capPosition(23.6, 90)"), 23);
  assert.equal(run("capPosition(10, NaN)"), 0);
  assert.equal(run("capPosition(-1, 90)"), 0);
});

test("чекпоинт обновляется во время проигрывания и принудительно на паузе, но не ждёт в начале другого файла", () => {
  const { run, audio, storage } = app();
  run('state.currentId = "tower"; rememberPosition("tower", 0);');
  const saved = () => JSON.parse(storage.get("krutitsy-resume-v1"));
  audio.currentTime = 4;
  run("savePlayback()");
  assert.equal(saved().seconds, 0);
  audio.currentTime = 11;
  run("savePlayback()");
  assert.deepEqual(saved(), { id: "tower", seconds: 11 });
  audio.currentTime = 12.9;
  run("savePlayback(true)");
  assert.equal(saved().seconds, 12);
  audio.readyState = 0;
  audio.currentTime = 0;
  run("savePlayback(true)");
  assert.equal(saved().seconds, 12);
});

test("конец рассказа не сохраняет позицию окончания и пройденная точка больше не возобновляется", () => {
  const { run, audio, storage } = app();
  run('state.currentId = "tower"; rememberPosition("tower", 18);');
  audio.ended = true;
  audio.currentTime = 90;
  run("savePlayback(true)");
  assert.equal(JSON.parse(storage.get("krutitsy-resume-v1")).seconds, 18);
  run('renderList = updateNavigator = toast = () => {}; markVisited("tower"); savePlayback(true);');
  assert.equal(storage.has("krutitsy-resume-v1"), false);
  assert.equal(run('nextUnvisitedIndex()'), 0);
});

test("открытие прогулки не запрашивает геолокацию", () => {
  const { run } = app();
  run(`
    showScreen = () => {}; updateNavigator = () => {}; initMap = () => {}; renderList = () => {};
    enableGps = () => { throw Error("неожиданный запрос GPS"); };
    startTour();
  `);
});
