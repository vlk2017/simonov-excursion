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

test('Новоспасский не ведёт во двор без доступа: есть укороченный и домашний варианты',()=>{
 const html=read('novospassky-chronicle.html');
 const mode=html.match(/<section class="route-modes"[\s\S]*?<\/section>/)[0];
 assert.match(mode,/На месте, двор открыт/);
 assert.match(mode,/Если двор закрыт/);
 assert.match(mode,/Из дома/);
 assert.match(mode,/href="#square">Начать короткий маршрут/);
 assert.match(mode,/href="#stops">Выбрать остановку/);
 assert.match(html.match(/<section class="stop" id="belltower"[\s\S]*?<\/section>/)[0],/href="#soviet"/);
});

test('у ворот обе ветки доступны равноценными кнопками с условиями доступа',()=>{
 const html=read('novospassky-chronicle.html');
 const part=html.match(/<section class="stop" id="belltower"[\s\S]*?<\/section>/)[0];
 const choice=part.match(/<nav class="route-choice"[\s\S]*?<\/nav>/)[0];
 const links=[...choice.matchAll(/<a class="route-choice-link" href="(#[a-z]+)"><strong>([^<]+)<\/strong>/g)].map(m=>m.slice(1));
 assert.deepEqual(links,[['#soviet','Двор закрыт'],['#cathedral','Двор открыт']]);
 assert.doesNotMatch(part,/<a class="step-next"/);
});
