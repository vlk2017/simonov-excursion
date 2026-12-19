const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const dir=path.join(__dirname,'..','moscow');
const read=f=>fs.readFileSync(path.join(dir,f),'utf8');

test('шесть остановок доступны как прямые ссылки, в порядке прогулки',()=>{
 const html=read('novospassky-chronicle.html');
 const ids=['square','belltower','cathedral','znamenskaya','nikolskaya','soviet'];
 const destinations=[...html.matchAll(/<section class="stop" id="([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(destinations,ids);
 const nav=html.match(/<nav class="stopnav"[\s\S]*?<\/nav>/)[0];
 assert.deepEqual([...nav.matchAll(/href="#([^"]+)"/g)].map(m=>m[1]),ids);
 for(const id of ['film','photos','stops']) assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(html,/Записанной озвучки пока нет/);
 assert.doesNotMatch(html,/<iframe|<audio\b/i);
});

test('каталог, Марфо и Новоспасский имеют один знак; маршрут не назван аудио',()=>{
 for(const page of ['index.html','marfo-mariinskaya.html','novospassky-chronicle.html']){
  const html=read(page);
  assert.match(html,/href="brand\.v1\.css"/);
  assert.match(html,/<a [^>]*class="hm-brand"[^>]*><img src="brand-mark\.v1\.svg" alt=""[^>]*>Храмы Москвы<\/a>/);
 }
 const html=read('index.html');
 assert.match(html,/novospassky-chronicle\.html">Открыть текстовый маршрут/);
 assert.doesNotMatch(html,/novospassky-chronicle\.html">Открыть аудиопрогулку/);
 assert.match(html,/\.\.\/ordynka\/#point=xx-vek/);
});
