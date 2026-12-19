const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(process.env.TEST_SW || path.join(__dirname,'..','sw.js'),'utf8');
const scope = 'https://test.invalid/simonov/krutitsy/';
const href = (x) => new URL(x?.url || x,scope).href;
function fixture(network){
  const files = new Map(), events={}, requests=[];
  let offline=false, quota=false;
  const cache = {async match(k) {return files.get(href(k))?.clone()}, async put(k,v){if(quota) throw Error("quota");files.set(href(k),v.clone())}, async delete(k){return files.delete(href(k))}};
  const ctx=vm.createContext({URL,Request,Response,caches:{open:async(name)=>{assert.equal(name,'krutitsy-v2');return cache}},
    fetch:async req=>{const key=href(req);requests.push(key);if(offline) throw Error('offline');return network ? network(key) : new Response('fresh')},
    self:{registration:{scope},clients:{claim:async()=>{}},addEventListener:(n,fn)=>events[n]=fn}});
  vm.runInContext(src,ctx);
  async function message(files, progress=true, routeFiles){const signals=[]; let p;events.message({data:{type:'precache',files,progress,...(routeFiles === undefined ? {} : {routeFiles})},ports:[{postMessage:x=>signals.push(x)}],waitUntil:x=>p=x});await p;return signals.at(-1);}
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

const markerV2=href('offline-bundle-v2');
const routeFiles=['data/points.json',...Array.from({length:8},(_,i)=>'scripts/'+i+'.txt'),'tts/test.txt','img/then/test.jpg'];
test('v2 confirms a complete route, audio, photo archive and offline shell in its manifest',async()=>{
  const f=fixture();
  const result=await f.message(eight,true,routeFiles);
  assert.equal(result.ok,true);
  assert(!f.files.has(marker),'new install does not double-mark v1');
  const manifest=await f.files.get(markerV2).json();
  assert.equal(new Set(manifest).size,manifest.length);
  for(const name of ['./','index.html','js/app.js','archive.html','img/now/terem-gate-2026.jpg',...eight,...routeFiles]){
    assert(manifest.includes(name),name);
    assert.equal(f.files.get(href(name))?.status,200,name);
  }
  f.goOffline();
  assert.equal((await f.request('./',{},'navigate')).status,200);
  assert.equal((await f.request('archive.html',{},'navigate')).status,200);
  assert.equal((await f.request(routeFiles[2])).status,200);
  assert.equal((await f.request(eight[2],{range:'bytes=0-1'})).status,206);
});
test('failed v2 retry invalidates only v2 if a route transcript was lost',async()=>{
  const f=fixture();
  await f.message(eight);
  assert(f.files.has(marker));
  assert.equal((await f.message(eight,true,routeFiles)).ok,true);
  f.files.delete(href(routeFiles[2]));
  f.goOffline();
  const failed=await f.message(eight,true,routeFiles);
  assert.equal(failed.ok,false);
  assert(failed.failed.some(x=>x.file===routeFiles[2]&&x.reason==='network'));
  assert(!f.files.has(markerV2));assert(f.files.has(marker));
});
test('legacy audio manifest is not v2; incomplete or malformed route manifests are refused without fetching',async()=>{
  const f=fixture();
  assert.equal((await f.message(eight,true)).ok,true);
  assert(!f.files.has(markerV2));
  f.requests.length=0;
  for(const invalid of [[],routeFiles.slice(1),[...routeFiles,routeFiles[0]],[...routeFiles,'https://foreign.invalid/img/o.jpg'],[...routeFiles,'img/photo.jpg?alt=1'],[...routeFiles,'audio/extra.mp3'],[...routeFiles,'img/../img/alias.jpg']]){
    assert.equal((await f.message(eight,true,invalid)).ok,false);
  }
  assert.equal((await f.message([...eight,eight[0]],true,routeFiles)).ok,false);
  assert.equal(f.requests.length,0);
  assert(!f.files.has(markerV2));
});


test('пакет из настоящих файлов заново открывается при недоступном источнике',async()=>{
  const root=path.join(__dirname,'..');
  const points=JSON.parse(fs.readFileSync(path.join(root,'data','points.json'),'utf8')).points;
  const appSrc=fs.readFileSync(path.join(root,'js','app.js'),'utf8');
  const coreSource=appSrc.slice(appSrc.indexOf('function thumbOf('),appSrc.indexOf('function shortAuthor('));
  const routeSource=appSrc.slice(appSrc.indexOf('function routeAssets('),appSrc.indexOf('function offlineState('));
  const route=vm.runInNewContext(coreSource+routeSource+'routeAssets()', {state:{data:{points}}});
  const audio=points.map(point=>point.audioLocal);
  const served=[];
  const f=fixture(key=>{
    const rel=new URL(key).pathname.slice(new URL(scope).pathname.length) || 'index.html';
    const file=path.join(root,rel);
    const bytes=fs.readFileSync(file);
    assert.ok(bytes.byteLength>0,rel);
    served.push(rel);
    return new Response(bytes);
  });
  assert.equal((await f.message(audio,true,route)).ok,true);
  const manifest=await f.files.get(href('offline-bundle-v2')).json();
  assert(manifest.includes('css/route-brand.v1.css'), 'единый дизайн входит в офлайн-пакет');
  assert.deepEqual([...served].sort(), Array.from(manifest, name=>name === './' ? 'index.html' : name).sort()); // '/' и 'index.html' читают один файл
  f.goOffline();
  assert.match(await (await f.request('./',{},'navigate')).text(), /btn-cover-offline/);
  const archiveHtml=await (await f.request('archive.html',{},'navigate')).text();
  assert.match(archiveHtml, /id="compare"/);
  assert.match(archiveHtml, /class="tour-brand" href="\.\.\/moscow\/"/);
  assert.equal((await f.request('css/route-brand.v1.css')).status,200);
  for(const name of route) assert.equal((await f.request(name)).status,200,name);
  for(const name of audio) {
    const file=fs.readFileSync(path.join(root,name));
    const r=await f.request(name,{range:'bytes=4096-5119'});
    assert.equal(r.status,206,name);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),file.subarray(4096,5120),name);
  }
});
