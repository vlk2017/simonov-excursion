const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const moduleSource=app.slice(app.indexOf("const FILM_ORIGIN"),app.indexOf("function openPoint("));
const expected="https://rutube.ru";

function fixture(clip){
  const events=[],nodes={},commands=[];
  function $(id) {
    if (!nodes[id]) nodes[id]={classList:{add(){},remove(){}},focus(){},append(frame){this.frame=frame;}};
    return nodes[id];
  }
  const doc = {createElement:()=>({
    contentWindow:{postMessage:(payload,origin)=>commands.push([JSON.parse(payload),origin])},
    focus(){},remove(){events.push("remove");}
  })};
  const ctx=vm.createContext({$, document:doc, currentPoint:()=>({archivalFilm:{title:"Архив",clip}}),
    stopNarrationNow:()=>events.push("pause audio")});
  vm.runInContext(moduleSource,ctx);
  return {nodes,commands,events,go:(s)=>vm.runInContext(s,ctx),ctx};
}
test("плеер открывается по действию, ставит звук на паузу и удаляется при закрытии",()=>{
  const f=fixture({id:"6ffc770cd597f93d5e08cdc9b8d21c87",start:80,end:95});
  assert.equal(f.nodes["#film-player"],undefined);
  f.go("openFilmClip()");
  const frame=f.nodes["#film-player"].frame;
  assert.equal(frame.src,expected+"/play/embed/6ffc770cd597f93d5e08cdc9b8d21c87/?t=80&stopTime=95");
  assert.deepEqual(f.events,["pause audio"]);
  f.go("closeFilmClip()");
  assert.deepEqual(f.events,["pause audio","remove"]);
});
test("принимается только таймкод от размещённого плеера; пауза отправляется один раз",()=>{
  const f=fixture({id:"6ffc770cd597f93d5e08cdc9b8d21c87",start:80,end:95});
  f.go("openFilmClip()");
  const win=f.nodes["#film-player"].frame.contentWindow;
  function msg(time,origin=expected,source=win) {
    f.ctx.sample={origin,source,data:JSON.stringify({type:"player:currentTime",data:{time}})};
    f.go("onFilmTime(sample)");
  }
  msg(94);msg(100,"https://other.invalid");msg(100,expected,{});msg("100");
  assert.equal(f.commands.length,0);
  msg(95);msg(96);
  assert.deepEqual(f.commands,[[{type:"player:pause",data:{}},expected]]);
});
test("некорректный архивный ID и диапазон не загружают видео",()=>{
  for(const clip of [{id:"https://other.invalid",start:0,end:10},
                     {id:"6ffc770cd597f93d5e08cdc9b8d21c87",start:80,end:79},
                     {id:"6ffc770cd597f93d5e08cdc9b8d21c87",start:0,end:500}]){
    const f=fixture(clip);f.go("openFilmClip()");assert.equal(f.nodes["#film-player"],undefined);
  }
});
