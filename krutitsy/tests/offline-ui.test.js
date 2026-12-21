const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const declarations = [
  app.slice(app.indexOf("function isVersionedAudio("), app.indexOf("function readCheckpoint(")),
  app.slice(app.indexOf("function narrationSources("), app.indexOf("function loadNarration("))
].join("\n");
const src = app
  .split("/* Сохранение полноценного пакета")[1]
  .split("/* offline: service worker")[0];
const code = declarations + "\n/* Сохранение полноценного пакета"+src;

const tracks=Array.from({length:8},(_,i)=>`audio/${i}.mp3`);
function ui({files=tracks, cached=[], mode="download"}={}) {
  const local = new Set(cached);
  const el={textContent:""}, btn={disabled:false}, coverStatus={textContent:""}, coverButton={disabled:false}, msgs=[];
  const base="https://example.test/krutitsy/";
  let portCount=0, calls=0, required=null;
  let channel;
  const worker={postMessage(data) {
    calls++;
    assert.equal(data.type,"precache");
    assert.equal(data.progress,true);
    assert.ok(data.routeFiles.includes("data/points.json"));
    assert.ok(data.routeFiles.includes("img/thumbs/then.jpg"));
    if(mode==="download"){
      required=[...data.files,...data.routeFiles,"archive.html","./"];
      required.forEach(f=>local.add(f));
      local.add("offline-bundle-v2");
      channel.port1.onmessage({data:{progress:1,total:2}});
      channel.port1.onmessage({data:{ok:true,done:true}});
    } else if(mode==="oldWorker"){
      data.files.forEach(f=>local.add(f));
      channel.port1.onmessage({data:{ok:true,done:true}});
    } else {
      channel.port1.onmessage({data:{ok:false,done:true}});
    }
  }};
  let ctx=vm.createContext({
    $: s=>({"#offline-audio-status":el,"#btn-offline-audio":btn,"#cover-offline-status":coverStatus,"#btn-cover-offline":coverButton})[s],
    window:{caches:{}},
    caches:{match: async f=>local.has(f.replace(base,"") || "./") ? {status:200,headers:{has:()=>false},json:async()=>required} : null},
    navigator:{serviceWorker:{ready: mode==="notReady"?new Promise(()=>{}):Promise.resolve({active:worker})}},
    location:{href:base,protocol:"https:"},
    URL,
    thumbOf: s=>s.replace("img/then/","img/thumbs/"),
    toast:m=>msgs.push(m),
    state:{data:{points:files.map((audioLocal,i)=>({audioLocal,script:`scripts/${i}.txt`,photos:[{src:"img/then/then.jpg"}]}))}},
    MessageChannel: class {constructor(){this.port1={close(){portCount++;}};this.port2={}; channel=this;}},
    setTimeout: (f,ms)=>setTimeout(f,Math.min(ms,10)), clearTimeout,
  });
  vm.runInContext(code,ctx);
  return {el,btn,coverStatus,coverButton,msgs,local,run:expr=>vm.runInContext(expr,ctx),closed:()=>portCount,calls:()=>calls};
}
test("a v2 audio-only download remains available and offers archive upgrade", async()=>{
  const d=ui({cached:tracks});
  assert.equal(await d.run("updateOfflineAudioStatus()"),false);
  assert.match(d.el.textContent,/сохранить фото, тексты/);
  assert.equal(d.btn.disabled,false);
});
test("confirmed bundle preserves the map/external links caveat", async()=>{
  const d=ui();
  await d.run("downloadAudioOffline()");
  assert.match(d.el.textContent,/Карта и внешние ссылки требуют интернет/);
  assert.equal(d.btn.disabled,true);
  assert.equal(d.closed(),1);
  assert.equal(d.calls(),1);
});
test("a stale worker cannot report archive ready on an audio-only acknowledgement",async()=>{
  const d=ui({mode:"oldWorker"});
  await d.run("downloadAudioOffline()");
  assert.equal(d.btn.disabled,false);
  assert.equal(d.msgs.length,0);
  assert.match(d.el.textContent,/не подтвердилось/);
});
test("failed or never-ready worker allows retry, not a permanently disabled button",async()=>{
  for(const mode of ["failed","notReady"]){
    const d=ui({mode}); await d.run("downloadAudioOffline()");
    assert.equal(d.btn.disabled,false);
    assert.match(d.el.textContent,/повторите/);
    assert.equal(d.calls(),mode==="notReady"?0:1);
  }
});
test("an empty track list is never presented as available offline",async()=>{
  const d=ui({files:[],cached:["offline-bundle-v1"]});
  assert.equal(await d.run("updateOfflineAudioStatus()"),false);
  assert.equal(d.btn.disabled,true);
});


test("обложка и маршрут показывают одну загрузку, одинаковый успех и повтор при сбое", async()=>{
  for (const mode of ["download","failed"]) {
    const d=ui({mode});
    await Promise.all([d.run("downloadAudioOffline()"),d.run("downloadAudioOffline()")]);
    assert.equal(d.calls(),1);
    assert.equal(d.coverStatus.textContent,d.el.textContent);
    assert.equal(d.coverButton.disabled,mode==="download");
    assert.equal(d.coverButton.disabled,d.btn.disabled);
  }
});


test("удалённый текст или снимок снимает статус готовности даже при наличии маркера", async()=>{
  for (const lost of ["scripts/0.txt","img/thumbs/then.jpg","archive.html"]) {
    const d=ui();
    await d.run("downloadAudioOffline()");
    assert.equal(d.btn.disabled,true);
    d.local.delete(lost);
    assert.equal(await d.run("updateOfflineAudioStatus()"),false);
    assert.equal(d.coverButton.disabled,false);
  }
});

test("a new recording invalidates the old bundle while keeping unchanged tracks", async () => {
  const d = ui();
  await d.run("downloadAudioOffline()");
  assert.equal(await d.run("updateOfflineAudioStatus()"), true);
  d.run(`Object.assign(state.data.points[0], {
    id: "gate", audioEdition: "voice-v2",
    audioLocal: "audio/voice-v2/gate.mp3", script: "scripts/voice-v2-gate.txt",
    audio: "https://old.example/old.mp3"
  })`);
  assert.equal(await d.run("updateOfflineAudioStatus()"), false);
  assert.match(d.el.textContent, /7 из 8/);
  assert.equal(d.btn.disabled, false);
  await d.run("downloadAudioOffline()");
  assert.equal(await d.run("updateOfflineAudioStatus()"), true);
  for (const file of ["audio/voice-v2/gate.mp3", "scripts/voice-v2-gate.txt", ...tracks.slice(1)]) {
    assert.equal(d.local.has(file), true, file);
  }
  assert.equal(d.local.has("https://old.example/old.mp3"), false);
});
