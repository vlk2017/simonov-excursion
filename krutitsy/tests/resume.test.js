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
    EventTarget, console, setTimeout, clearTimeout, window: { scrollTo() {} },
    NavCore: { createOffRouteTracker: () => ({}) },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    document: { querySelector: id => {
      if (!elements.has(id)) elements.set(id, { classList: { toggle() {} }, setAttribute() {}, focus() { this.focused = true; }, scrollIntoView() {} });
      return elements.get(id);
    } }
  });
  const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").split("\nmain().catch")[0];
  const run = script => vm.runInContext(script, scope);
  run(source);
  run('state.data = { points:[{id:"gate",num:1,title:"Вход"},{id:"tower",num:2,title:"Теремок"}] };');
  return { run, audio, storage, elements };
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

test("переход к соседней остановке не включает звук и не меняет счёт", () => {
  const { run } = app();
  const result = run(`
    state.currentId = "gate";
    let visitedPoint;
    stopNarrationNow = stopCamera = updateNavigator = () => {};
    openPoint = (id, play) => { visitedPoint = [id, play]; };
    gotoNeighbor(1);
    JSON.stringify([visitedPoint, state.visited]);
  `);
  assert.equal(result, '[["tower",false],{}]');
});

test("финал оставляет под списком правдивый итог и переводит фокус к нему", () => {
  const { run } = app();
  const actual = run(`
    state.currentId = "tower";
    state.visited.gate = true;
    stopNarrationNow = stopCamera = startTour = () => {};
    gotoNeighbor(1);
    JSON.stringify([state.currentId, $("#walk-result").hidden, $("#walk-result").focused, $("#walk-result").textContent]);
  `);
  assert.equal(actual, '[null,false,true,"Пройдено 1 из 2. К непройденным остановкам можно вернуться из списка."]');
});

test("при смене записи сохраняется остановка, но не чужая секунда", () => {
  const { run, storage } = app();
  run('state.data.points[1].audioEdition = "voice-r2";');
  const restore = candidate => JSON.parse(run("JSON.stringify(readCheckpoint(" + JSON.stringify(candidate) + ", state.data.points, state.visited))"));
  assert.deepEqual(restore('{"id":"tower","seconds":18}'), {id:"tower",edition:"voice-r2",seconds:0});
  assert.deepEqual(restore('{"id":"tower","edition":"voice-r1","seconds":18}'), {id:"tower",edition:"voice-r2",seconds:0});
  assert.deepEqual(restore('{"id":"tower","edition":"voice-r2","seconds":18}'), {id:"tower",edition:"voice-r2",seconds:18});
  run('rememberPosition("tower", 9);');
  assert.deepEqual(JSON.parse(storage.get("krutitsy-resume-v1")), {id:"tower",edition:"voice-r2",seconds:9});
});

test("новая дорожка требует версионные MP3 и текст; старый HeyGen не кандидат", () => {
  const { run } = app();
  run(`
    Object.assign(state.data.points[1], { audioEdition:"voice-r2", audioLocal:"audio/voice-r2/tower.mp3",
      script:"scripts/voice-r2-tower.txt", audio:"https://example.test/old-heygen.mp3" });
  `);
  assert.equal(run("JSON.stringify(narrationSources(state.data.points[1]))"), '["audio/voice-r2/tower.mp3"]');
  assert.equal(run("JSON.stringify(audioFiles())"), '["audio/voice-r2/tower.mp3"]');
  run('state.data.points[1].script = "scripts/tower.txt";');
  assert.equal(run("JSON.stringify(narrationSources(state.data.points[1]))"), "[]");
  assert.equal(run("JSON.stringify(audioFiles())"), "[]");
  run('delete state.data.points[1].audioEdition; state.data.points[1].audioLocal = "audio/legacy.mp3";');
  assert.equal(run("JSON.stringify(narrationSources(state.data.points[1]))"), '["audio/legacy.mp3","https://example.test/old-heygen.mp3"]');
});

test("при ошибке новой дорожки повтор загружает именно её, а не старый голос", async () => {
  const { run, audio, elements } = app();
  let src = "", tries = [];
  audio.paused = true;
  audio.classList = { toggle() {} };
  Object.defineProperty(audio, "src", { get: () => src, set: v => { src = v; } });
  audio.getAttribute = () => src;
  audio.load = () => {};
  audio.pause = () => { audio.paused = true; };
  audio.removeAttribute = () => { src = ""; };
  audio.play = () => { tries.push(src); return Promise.reject({name:"NotSupportedError"}); };
  run(`
    toast = () => {};
    state.currentId = "tower";
    Object.assign(state.data.points[1], { audioEdition:"voice-r2", audioLocal:"audio/voice-r2/tower.mp3",
      script:"scripts/voice-r2-tower.txt", audio:"https://example.test/old-heygen.mp3" });
    loadNarration(state.data.points[1]);
    onNarrationError();
  `);
  assert.equal(elements.get("#btn-play").textContent, "Повторить попытку");
  assert.equal(audio.src, "audio/voice-r2/tower.mp3");
  run("startNarration();");
  await Promise.resolve();
  assert.equal(run("narr.failed"), true);
  assert.deepEqual(tries, ["audio/voice-r2/tower.mp3"]);
  assert.equal(audio.src, "audio/voice-r2/tower.mp3");
});

test("зависшая новая запись сообщает об ошибке, не загружая другой голос", () => {
  const { run, audio, elements } = app();
  audio.pause = () => { audio.paused = true; };
  run(`
    toast = () => {};
    let watchdog;
    setTimeout = cb => { watchdog = cb; return 42; };
    narr.versioned = true;
    narr.sources = ["audio/voice-r2/tower.mp3"];
    narr.wantPlay = true;
    armStartWatchdog();
    watchdog();
  `);
  assert.equal(run("narr.failed"), true);
  assert.equal(run("narr.idx"), 0);
  assert.equal(elements.get("#btn-play").textContent, "Повторить попытку");
});
