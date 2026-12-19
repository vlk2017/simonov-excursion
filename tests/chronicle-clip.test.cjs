const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const consumer = fs.readFileSync(path.join(__dirname,"../moscow/chronicle-clip.js"),"utf8");
const doc = fs.readFileSync(path.join(__dirname,"../moscow/marfo-mariinskaya.html"),"utf8");

test("плеер открывается только по нажатию и запрашивает паузу после нужных кадров", () => {
  const elements={}, handlers={}, commands=[];
  function button(id){return elements[id] ||= {addEventListener(key,fn){this[key]=fn;}};}
  const postMessage=(s,o)=>commands.push([JSON.parse(s),o]);
  elements["film-slot"]={replaceChildren(f){this.frame=f;}};
  vm.runInNewContext(consumer,{
    document:{getElementById:button,createElement:n=>({tagName:n,contentWindow:{postMessage},focus(){}})},
    window:{addEventListener:(key,fn)=>handlers[key]=fn}
  });
  const slot = elements["film-slot"];
  assert.equal(slot.frame,undefined);
  elements["load-film"].click();
  const first=slot.frame;
  assert.equal(first.src,"https://rutube.ru/play/embed/6ffc770cd597f93d5e08cdc9b8d21c87/?t=63");
  function time(time, source=first.contentWindow, origin="https://rutube.ru"){
    handlers.message({source,origin,data:JSON.stringify({type:"player:currentTime",data:{time}})});
  }
  time(59);time(67.1);time(68,{});time(68,first.contentWindow,"https://example.invalid");
  assert.equal(commands.length,0);
  time(67.25);time(68);
  assert.deepEqual(commands,[[{type:"player:pause",data:{}},"https://rutube.ru"]]);
  elements["restart-film"].click();
  assert.notEqual(slot.frame,first);
  assert.equal(slot.frame.src,first.src);
  time(70);assert.equal(commands.length,1);
});
test("на странице нет автоматической загрузки чужого плеера и чужих медиафайлов",()=>{
  assert.doesNotMatch(doc,/<iframe|autoplay|<video/);
  assert.match(doc,/РГАКФФД, № 30759/);
  assert.match(doc,/01:03–01:07/);
  assert.match(doc,/id="soviet"/);
  assert.match(doc,/Большая Ордынка, 34/);
});
