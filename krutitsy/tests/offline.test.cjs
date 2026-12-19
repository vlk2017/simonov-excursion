const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(process.env.TEST_SW || path.join(__dirname,'..','sw.js'),'utf8');
const scope = 'https://test.invalid/simonov/krutitsy/';
const href = (x) => new URL(x?.url || x,scope).href;
function fixture(){
  const files = new Map(), events={}, requests=[];
  let offline=false, quota=false;
  const cache = {async match(k) {return files.get(href(k))?.clone()}, async put(k,v){if(quota) throw Error("quota");files.set(href(k),v.clone())}, async delete(k){return files.delete(href(k))}};
  const ctx=vm.createContext({URL,Request,Response,caches:{open:async(name)=>{assert.equal(name,'krutitsy-v2');return cache}},
    fetch:async req=>{const key=href(req);requests.push(key);if(offline) throw Error('offline');return new Response('fresh')},
    self:{registration:{scope},clients:{claim:async()=>{}},addEventListener:(n,fn)=>events[n]=fn}});
  vm.runInContext(src,ctx);
  async function message(files, progress=true){const signals=[]; let p;events.message({data:{type:'precache',files,progress},ports:[{postMessage:x=>signals.push(x)}],waitUntil:x=>p=x});await p;return signals.at(-1);}
  function request(url, headers={}, mode='cors'){let p;events.fetch({request:{method:'GET',url:href(url),headers:new Headers(headers),mode},respondWith:x=>p=x});return p}
  return {files,requests,message,request,range:ctx.rangeFrom,goOffline(){offline=true},quotaFull(){quota=true},events};
}
const marker=href('offline-bundle-v1');
const eight=Array.from({length:8},(_,i)=>'audio/'+i+'.mp3');
test('archive assets cached only when bundle requested; existing audio retained',async()=>{
  const f=fixture();f.files.set(href(eight[0]),new Response('prior-track'));
  assert.equal((await f.message(['data/points.json'],false)).ok,true);
  assert(!f.files.has(marker));
  assert.equal((await f.message(eight)).ok,true);
  assert.equal(await f.files.get(href(eight[0])).text(),'prior-track');
  assert(f.files.has(href('archive.html')));assert(f.files.has(href('img/now/terem-gate-2026.jpg')));assert(f.files.has(marker));
  assert.equal(f.requests.filter(x=>x===href(eight[0])).length,0);
});
test('incomplete bundle does not produce marker; denies outside scope even on same origin',async()=>{
  const f=fixture();assert.equal((await f.message(eight.slice(1))).ok,false);assert(!f.files.has(marker));
  assert.equal((await f.message(['../audio/a.mp3','https://foreign.invalid/img/a.jpg'],false)).ok,false);
  assert(!f.requests.some(u=>u.includes('foreign.invalid')||u.endsWith('/simonov/audio/a.mp3')));
  assert.equal(f.request('../audio/a.mp3'),undefined);
  assert.equal(f.request('https://foreign.invalid/a.mp3'),undefined);
});
test('offline archive navigation gets its own fallback, not tour HTML; unknown request not intercepted',async()=>{
  const f=fixture();f.goOffline();f.files.set(href('index.html'),new Response('tour'));
  const r=await f.request('archive.html',{},'navigate');assert.equal(r.status,503);assert.match(await r.text(),/Фотоархив/);
  assert.equal(f.request('unknown.css'),undefined);
});
test('range handles bounded, clamp and suffix and reports 416 for impossible values',async()=>{
  const f=fixture(), make=()=>new Response('0123456789',{headers:{'Content-Type':'audio/mpeg'}});
  for(const [req,want] of [['bytes=0-1','01'],['bytes=8-99','89'],['bytes=5-','56789'],['bytes=-30','0123456789'],['bytes=-3','789']]){
    const r=await f.range(make(),req);assert.equal(r.status,206);assert.equal(Number(r.headers.get('content-length')),want.length);assert.equal(await r.text(),want);
  }
  for(const req of ['bytes=10-','bytes=6-2','bytes=-0','bytes=9007199254740993000-']){
    const r=await f.range(make(),req);assert.equal(r.status,416);assert.equal(r.headers.get('content-range'),'bytes */10');
  }
  for(const req of ['bits=0-1','bytes=-','bytes=0-1,4-5','bytes=0-1garbage']) assert.equal((await f.range(make(),req)).status,200);
});
test('failed bundle attempt clears obsolete marker if a track is missing',async()=>{
  const f=fixture();assert.equal((await f.message(eight)).ok,true);f.files.delete(href(eight[0]));f.goOffline();
  assert.equal((await f.message(eight)).ok,false);assert(!f.files.has(marker));
});

test('online page remains usable when cache quota is exhausted',async()=>{
  const f=fixture();f.quotaFull();assert.equal(await (await f.request('archive.html')).text(),'fresh');
  assert.equal(await (await f.request('img/now/terem-gate-2026.jpg')).text(),'fresh');
});

test('retry replaces a legacy cached partial response and sets the marker',async()=>{
  const f=fixture();f.files.set(href(eight[0]),new Response('partial',{status:206,headers:{'Content-Range':'bytes 0-3/10'}}));
  const result=await f.message(eight); assert.equal(result.ok,true); assert.equal(result.failed.length,0);
  assert.equal(f.files.get(href(eight[0])).status,200);assert(f.files.has(marker));
});
test('failed network is reported by asset and no success marker is issued',async()=>{
  const f=fixture();f.goOffline();const result=await f.message(eight);
  assert.equal(result.ok,false);assert(result.failed.some(x=>x.file===eight[0]&&x.reason==='network'));assert(!f.files.has(marker));
});
