const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8")
  .split("/* Сохранение полноценного пакета")[1]
  .split("/* offline: service worker")[0];
const code = "/* Сохранение полноценного пакета"+src;

function ui({files=["audio/a.mp3"], cached=[], mode="download"}={}) {
  const local = new Set(cached);
  const el={textContent:""}, btn={disabled:false}, msgs=[];
  const base="https://example.test/krutitsy/";
  let portCount=0, calls=0;
  let channel;
  const worker={postMessage(data) {
    calls++;
    assert.equal(data.type,"precache");
    assert.equal(data.progress,true);
    if(mode==="download"){
      data.files.forEach(f=>local.add(f));
      local.add("offline-bundle-v1");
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
    $: s=>s==="#offline-audio-status"?el:btn,
    window:{caches:{}},
    caches:{ match: async f=>local.has(f.replace(base,"")) },
    navigator:{serviceWorker:{ready: mode==="notReady"?new Promise(()=>{}):Promise.resolve({active:worker})}},
    location:{href:base,protocol:"https:"},
    URL,
    toast:m=>msgs.push(m),
    state:{data:{points:files.map(audioLocal=>({audioLocal}))}},
    MessageChannel: class {constructor(){this.port1={close(){portCount++;}};this.port2={}; channel=this;}},
    setTimeout: (f,ms)=>setTimeout(f,Math.min(ms,10)), clearTimeout,
  });
  vm.runInContext(code,ctx);
  return {el,btn,msgs,run:expr=>vm.runInContext(expr,ctx),closed:()=>portCount,calls:()=>calls};
}
test("a v2 audio-only download remains available and offers archive upgrade", async()=>{
  const d=ui({cached:["audio/a.mp3"]});
  assert.equal(await d.run("updateOfflineAudioStatus()"),false);
  assert.match(d.el.textContent,/добавить архив/);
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
