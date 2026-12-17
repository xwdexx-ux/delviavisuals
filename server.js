// Данные лежат в Upstash Redis и не стираются при деплое и перезапуске.
// Нужны переменные окружения: UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const URL_=process.env.UPSTASH_REDIS_REST_URL,KEY=process.env.UPSTASH_REDIS_REST_TOKEN;
if(!URL_||!KEY){console.error('Не заданы UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN');process.exit(1)}
async function db(...cmd){
  const r=await fetch(URL_,{method:'POST',headers:{Authorization:'Bearer '+KEY},body:JSON.stringify(cmd),signal:AbortSignal.timeout(5000)});
  const d=await r.json();
  if(!r.ok||d.error)throw new Error(d.error||r.status);
  return d.result;
}
const ACC='delvia:accounts',TOK='delvia:tokens',IDS='delvia:users';
let users=new Set();
const seen=new Map(),tries=new Map();
setInterval(()=>tries.clear(),60000);
const hash=(p,salt)=>crypto.scryptSync(p,salt,32).toString('hex');
const pub=u=>({nick:u.nick,created:u.created,avatar:u.avatar||'',bio:u.bio||'',color:u.color||'',name:u.name||''});
const find=async k=>JSON.parse(await db('HGET',ACC,k));
const send=(res,code,d)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(d))};

// Баланс, подарки и OP. Владелец задаётся переменной OWNER (ник)
const BAL='delvia:balance',OWNER='u:'+(process.env.OWNER||'nexide').toLowerCase();
const ADM='delvia:admins',BANS='delvia:bans';
// ключ аккаунта по токену; забаненные не проходят
async function session(t){const k=t&&await db('HGET',TOK,t);return k&&!await db('SISMEMBER',BANS,k)?k:null}
// история операций: последние 100
async function log(k,sum,title,note){const key='delvia:tx:'+k;await db('LPUSH',key,JSON.stringify({t:Date.now(),sum,title,note}));await db('LTRIM',key,0,99)}
// косметика, друзья, ключи
// вся косметика описана здесь: сайт и игра берут рисунки отсюда
const ITEMS={
  cape:{n:'Плащ «Комета»',t:'cape',p:149,nw:1,c:{a:'#1b1440',b:'#8a7bff',c:'#ffd35a'},r:['aaaaaaaa','aaaaaaca','aaaaaccc','aaaaacca','aaaabaaa','aaabbaaa','aabbaaaa','abbaaaaa','abaaaaaa','aaaaaaaa','bbbbbbbb','aaaaaaaa']},
  cape2:{n:'Плащ «Закат»',t:'cape',p:199,nw:1,c:{a:'#3a1636',b:'#a32e4a',c:'#ff7a30',d:'#ffd35a'},r:['aaaaaaaa','aaaaaaaa','bbbbbbbb','bbddddbb','bddddddb','cddddddc','dddddddd','cccccccc','aaaaaaaa','cccccccc','aaaaaaaa','aaaaaaaa']},
  wings:{n:'Крылья «Закат»',t:'wings',p:249,c:{a:'#ff7a30',b:'#ffb03a',c:'#ffd35a'},r:['......aa','....aaaa','..aaabbb','aaabbbc.','abbbcc..','bbcc.c..','cc......']},
  wings2:{n:'Крылья «Полночь»',t:'wings',p:299,nw:1,c:{a:'#4b3fbf',b:'#7b6cff',c:'#bfe4ff'},r:['.....aaa','..aaabba','aabbbbba','abbcbbca','ab.ab.aa','a..a...a']},
  halo:{n:'Нимб «Орбита»',t:'halo',p:99,c:{a:'#ffd35a'}},
  halo2:{n:'Нимб «Лёд»',t:'halo',p:129,nw:1,c:{a:'#9fe6ff'}},
  w_angel:{n:'Крылья «Ангел»',t:'wings',p:399,nw:1,c:{a:'#eef2ff'}},
  w_raven:{n:'Крылья «Ворон»',t:'wings',p:349,nw:1,c:{a:'#3a3458'}},
  w_phoenix:{n:'Крылья «Феникс»',t:'wings',p:449,nw:1,c:{a:'#ff8a10'}},
  w_demon:{n:'Крылья «Демон»',t:'wings',p:379,nw:1,c:{a:'#c01820'}},
  w_dragon:{n:'Крылья «Дракон»',t:'wings',p:429,nw:1,c:{a:'#2ea050'}},
  w_void:{n:'Крылья «Бездна»',t:'wings',p:399,nw:1,c:{a:'#7a20c0'}},
  w_crystal:{n:'Крылья «Кристалл»',t:'wings',p:459,nw:1,c:{a:'#a0ecff'}},
  w_ruby:{n:'Крылья «Рубин»',t:'wings',p:459,nw:1,c:{a:'#ff5a8a'}},
  w_monarch:{n:'Крылья «Монарх»',t:'wings',p:329,nw:1,c:{a:'#ffc040'}},
  w_fairy:{n:'Крылья «Фея»',t:'wings',p:329,nw:1,c:{a:'#a0e8ff'}},
  c_sakura:{n:'Плащ «Сакура»',t:'cape',p:199,nw:1,c:{a:'#ff70a8'}},
  c_bolt:{n:'Плащ «Молния»',t:'cape',p:229,nw:1,c:{a:'#ffb000'}},
  c_clover:{n:'Плащ «Клевер»',t:'cape',p:179,nw:1,c:{a:'#80d040'}},
  c_moon:{n:'Плащ «Луна»',t:'cape',p:249,nw:1,c:{a:'#b0c0ff'}},
  c_flame:{n:'Плащ «Пламя»',t:'cape',p:219,nw:1,c:{a:'#ff3808'}},
  c_wave:{n:'Плащ «Волна»',t:'cape',p:189,nw:1,c:{a:'#20a0d0'}},
  c_royal:{n:'Плащ «Корона»',t:'cape',p:349,nw:1,c:{a:'#c88810'}},
  c_matrix:{n:'Плащ «Матрица»',t:'cape',p:199,nw:1,c:{a:'#10802c'}},
  c_heart:{n:'Плащ «Сердце»',t:'cape',p:169,nw:1,c:{a:'#d01040'}},
  c_portal:{n:'Плащ «Портал»',t:'cape',p:279,nw:1,c:{a:'#6010c0'}},
  h_fire:{n:'Нимб «Огонь»',t:'halo',p:159,nw:1,c:{a:'#ff6a10'}},
  h_thorn:{n:'Нимб «Тьма»',t:'halo',p:179,nw:1,c:{a:'#4a1878'}},
  h_rune:{n:'Нимб «Руны»',t:'halo',p:149,nw:1,c:{a:'#30e8c0'}},
  h_blood:{n:'Нимб «Кровь»',t:'halo',p:139,nw:1,c:{a:'#c01020'}},
  h_saturn:{n:'Нимб «Сатурн»',t:'halo',p:169,nw:1,c:{a:'#e0b880'}},
  h_neon:{n:'Нимб «Неон»',t:'halo',p:189,nw:1,c:{a:'#8040ff'}},
  h_vine:{n:'Нимб «Лоза»',t:'halo',p:129,nw:1,c:{a:'#40b030'}},
  h_sea:{n:'Нимб «Прибой»',t:'halo',p:129,nw:1,c:{a:'#2090e0'}},
  h_emerald:{n:'Нимб «Изумруд»',t:'halo',p:219,nw:1,c:{a:'#18d060'}},
  h_gold:{n:'Нимб «Королевский»',t:'halo',p:249,nw:1,c:{a:'#f0b020'}}
},OWN='delvia:own',ON='delvia:on',KEYS='delvia:keys',MKT='delvia:market';
const onOf=async k=>String(await db('HGET',ON,k)||'').split(',').filter(x=>Object.hasOwn(ITEMS,x));
const listings=async()=>{const a=await db('HGETALL',MKT),l=[];for(let i=0;i<a.length;i+=2){const[key,id]=a[i].split('|');l.push({key,id,...JSON.parse(a[i+1])})}return l};
const cosOf=async k=>{const ids=Object.keys(ITEMS),o=await db('HMGET',OWN,...ids.map(i=>k+'|'+i));return{own:ids.filter((_,n)=>o[n]),on:await onOf(k),sale:(await listings()).filter(x=>x.key===k).map(x=>x.id),items:ITEMS}};
// открытый запрос для игры: что надето на этих никах
async function wear(res,b){
  const n=(Array.isArray(b.nicks)?b.nicks:[]).slice(0,40).map(x=>String(x).toLowerCase()),worn={};
  if(n.length)(await db('HMGET',ON,...n.map(x=>'u:'+x))).forEach((v,i)=>{if(v)worn[n[i]]=v});
  const art={};
  for(const v of Object.values(worn))for(const id of v.split(','))if(ITEMS[id])art[id]=ITEMS[id];
  // кто сейчас в игре с Delvia: для значка у ника
  const me=String(b.me||'').toLowerCase(),users=[];
  if(/^[a-z0-9_]{3,16}$/.test(me))await db('HSET','delvia:seen',me,Date.now());
  const seen=await db('HGETALL','delvia:seen');
  for(let i=0;i<seen.length;i+=2)if(Date.now()-seen[i+1]<90000)users.push(seen[i]);
  send(res,200,{worn,art,users});
}
async function extra(res,action,b){
  const k=await session(String(b.token||''));
  if(!k)return send(res,401,{error:'wrong'});
  // подарок раз в 24 часа; в GIFTS битами отмечены открытые из трёх
  const cd='delvia:cd:'+k,GIFTS='delvia:gifts';
  const info=async extraData=>{
    const wait=Math.max(await db('TTL',cd),0);
    let mask=+(await db('HGET',GIFTS,k)||0);if(mask===7&&!wait)mask=0;
    send(res,200,{balance:+(await db('HGET',BAL,k)||0),owner:k===OWNER,op:k===OWNER||!!await db('SISMEMBER',ADM,k),wait,mask,...extraData});
  };
  if(action==='account')return info();
  if(action==='cos'){
    const id=String(b.id||'');
    if(Object.hasOwn(ITEMS,id)){
      const price=ITEMS[id].p;
      if(b.buy&&await db('HSETNX',OWN,k+'|'+id,1)){
        if(await db('HINCRBY',BAL,k,-price)<0){await db('HINCRBY',BAL,k,price);await db('HDEL',OWN,k+'|'+id);return send(res,400,{error:'money'})}
        await log(k,-price,'Покупка косметики','Магазин');
      }
      const c=await cosOf(k);
      // на каждый вид по одной вещи; выставленную на продажу надеть нельзя
      if(!b.buy&&c.own.includes(id)&&!c.sale.includes(id))await db('HSET',ON,k,(c.on.includes(id)?c.on.filter(x=>x!==id):[...c.on.filter(x=>ITEMS[x].t!==ITEMS[id].t),id]).join(','));
    }
    return send(res,200,await cosOf(k));
  }
  if(action==='market'){
    const id=String(b.id||''),known=Object.hasOwn(ITEMS,id);
    const unwear=async who=>db('HSET',ON,who,(await onOf(who)).filter(x=>x!==id).join(','));
    if(known&&b.op==='sell'){
      const price=Number(b.price);
      if(!Number.isInteger(price)||price<1||price>100000||!await db('HEXISTS',OWN,k+'|'+id))return send(res,400,{error:'bad'});
      await db('HSET',MKT,k+'|'+id,JSON.stringify({price,nick:(await find(k)).nick}));await unwear(k);
    }
    if(known&&b.op==='cancel')await db('HDEL',MKT,k+'|'+id);
    if(known&&b.op==='buy'){
      const seller='u:'+String(b.seller||'').toLowerCase(),field=seller+'|'+id,v=await db('HGET',MKT,field),price=v&&JSON.parse(v).price;
      if(!v||seller===k||price!==b.price)return send(res,404,{error:'gone'});
      if(!await db('HSETNX',OWN,k+'|'+id,1))return send(res,400,{error:'have'});
      const undo=async error=>{await db('HDEL',OWN,k+'|'+id);send(res,400,{error})};
      if(!await db('HDEL',MKT,field))return undo('gone');
      if(await db('HINCRBY',BAL,k,-price)<0){await db('HINCRBY',BAL,k,price);await db('HSET',MKT,field,v);return undo('money')}
      await db('HDEL',OWN,field);await unwear(seller);await db('HINCRBY',BAL,seller,price);
      await log(k,-price,'Покупка на площадке',ITEMS[id].n);await log(seller,price,'Продажа на площадке',ITEMS[id].n);
    }
    return send(res,200,{list:(await listings()).map(x=>({seller:x.nick,id:x.id,price:x.price,mine:x.key===k})),items:ITEMS});
  }
  if(action==='friends'){
    const F='delvia:fr:'+k,t='u:'+String(b.nick||'').toLowerCase();
    if(b.del)await db('SREM',F,t);
    else if(b.nick){if(t===k||!await db('HEXISTS',ACC,t))return send(res,404,{error:'bad'});await db('SADD',F,t)}
    const ids=await db('SMEMBERS',F),acc=ids.length?await db('HMGET',ACC,...ids):[];
    return send(res,200,{list:acc.filter(Boolean).map(a=>pub(JSON.parse(a)))});
  }
  if(action==='key'){
    const code=String(b.code||'').trim().toUpperCase(),sum=+(await db('HGET',KEYS,code)||0);
    if(!sum||!await db('HDEL',KEYS,code))return send(res,404,{error:'bad'});
    await db('HINCRBY',BAL,k,sum);await log(k,sum,'Активация ключа','Ключ');
    return send(res,200,{sum});
  }
  if(action==='opkey'){
    const sum=Number(b.sum);
    if(k!==OWNER||!Number.isInteger(sum)||sum<1||sum>100000)return send(res,403,{error:'forbidden'});
    const code=crypto.randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
    await db('HSET',KEYS,code,sum);return send(res,200,{code});
  }
  if(action==='history')return send(res,200,{list:(await db('LRANGE','delvia:tx:'+k,0,99)).map(x=>JSON.parse(x))});
  if(action==='password'){
    const n=(tries.get(k)||0)+1,u=await find(k),p=String(b.pass||'');tries.set(k,n);
    if(n>5)return send(res,429,{error:'slow'});
    if(p.length<6||p.length>64)return send(res,400,{error:'bad'});
    if(hash(String(b.old||'').slice(0,64),u.salt)!==u.hash)return send(res,403,{error:'old'});
    u.salt=crypto.randomBytes(16).toString('hex');u.hash=hash(p,u.salt);
    await db('HSET',ACC,k,JSON.stringify(u));
    // выходим на всех остальных устройствах
    const all=await db('HGETALL',TOK);
    for(let i=0;i<all.length;i+=2)if(all[i+1]===k&&all[i]!==b.token)await db('HDEL',TOK,all[i]);
    return send(res,200,{});
  }
  if(action==='gift'){
    const i=Number(b.i);if(![0,1,2].includes(i))return send(res,400,{error:'bad'});
    let mask=+(await db('HGET',GIFTS,k)||0);if(mask===7)mask=0;
    if(mask>>i&1||!await db('SET',cd,'1','NX','EX',86400))return info();
    const win=crypto.randomInt(1,11);
    await db('HSET',GIFTS,k,mask|1<<i);await db('HINCRBY',BAL,k,win);
    await log(k,win,'Открытие подарка','Ежедневный бонус');
    return info({win});
  }
  const owner=k===OWNER;
  if(!owner&&!await db('SISMEMBER',ADM,k))return send(res,403,{error:'forbidden'});
  if(action==='opfind'){
    const q=String(b.q||'').toLowerCase();
    const keys=(await db('HKEYS',ACC)).filter(x=>x.slice(2).includes(q)).slice(0,20);
    if(!keys.length)return send(res,200,{list:[]});
    const acc=await db('HMGET',ACC,...keys),bal=await db('HMGET',BAL,...keys);
    const list=await Promise.all(acc.map(async(a,i)=>({...pub(JSON.parse(a)),balance:+(bal[i]||0),owner:keys[i]===OWNER,admin:!!await db('SISMEMBER',ADM,keys[i]),banned:!!await db('SISMEMBER',BANS,keys[i])})));
    return send(res,200,{list});
  }
  const t='u:'+String(b.nick||'').toLowerCase(),sum=Number(b.sum);
  if(!await db('HEXISTS',ACC,t))return send(res,400,{error:'bad'});
  if(action==='opadmin'||action==='opban'){
    // админов назначает только владелец; админ не может банить админов
    if(t===OWNER||!owner&&(action==='opadmin'||await db('SISMEMBER',ADM,t)))return send(res,403,{error:'forbidden'});
    await db(b.on?'SADD':'SREM',action==='opadmin'?ADM:BANS,t);
    return send(res,200,{});
  }
  if(!owner)return send(res,403,{error:'forbidden'});
  if(!Number.isInteger(sum)||!sum||Math.abs(sum)>100000)return send(res,400,{error:'bad'});
  const now=await db('HINCRBY',BAL,t,sum);if(now<0)await db('HSET',BAL,t,0);
  const delta=sum-Math.min(now,0);if(delta)await log(t,delta,delta>0?'Начисление':'Списание','От администрации');
  send(res,200,{balance:+await db('HGET',BAL,t)});
}

async function auth(req,res,action,raw){
  let b;try{b=JSON.parse(raw)||{}}catch{return send(res,400,{error:'bad'})}
  const t=String(b.token||'');
  if(action==='wear')return wear(res,b);
  if(['account','gift','opfind','opgive','opadmin','opban','history','password','cos','friends','key','opkey','market'].includes(action))return extra(res,action,b);
  if(action==='me'){
    const k=t&&await session(t),u=k&&await find(k);
    return u?send(res,200,{user:pub(u)}):send(res,401,{error:'wrong'});
  }
  if(action==='profile'){
    const k=t&&await session(t),u=k&&await find(k);
    if(!u)return send(res,401,{error:'wrong'});
    const bio=String(b.bio||'').trim().slice(0,120),color=String(b.color||''),av=b.avatar?String(b.avatar):'';
    if(color&&!/^#[0-9a-f]{6}$/i.test(color)||av&&!(av.length<=30000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(av)))return send(res,400,{error:'bad'});
    u.bio=bio;u.color=color;u.avatar=av;
    if(b.name!==undefined)u.name=String(b.name).trim().slice(0,24);
    await db('HSET',ACC,k,JSON.stringify(u));
    return send(res,200,{user:pub(u)});
  }
  if(action==='logout'){if(t)await db('HDEL',TOK,t);return send(res,200,{})}
  const ip=req.socket.remoteAddress,n=(tries.get(ip)||0)+1;tries.set(ip,n);
  if(n>10)return send(res,429,{error:'slow'});
  const nick=String(b.nick||''),pass=String(b.pass||''),key='u:'+nick.toLowerCase();
  if(!/^[A-Za-zА-Яа-яЁё0-9_]{3,16}$/.test(nick)||pass.length<6||pass.length>64)return send(res,400,{error:'bad'});
  let u;
  if(action==='register'){
    const salt=crypto.randomBytes(16).toString('hex');
    u={nick,salt,hash:hash(pass,salt),created:Date.now()};
    if(!await db('HSETNX',ACC,key,JSON.stringify(u)))return send(res,409,{error:'taken'});
  }else{
    u=await find(key);
    if(!u||!crypto.timingSafeEqual(Buffer.from(u.hash),Buffer.from(hash(pass,u.salt))))return send(res,401,{error:'wrong'});
  }
  if(await db('SISMEMBER',BANS,key))return send(res,403,{error:'banned'});
  const token=crypto.randomBytes(32).toString('hex');
  await db('HSET',TOK,token,key);
  send(res,200,{token,user:pub(u)});
}

async function stats(res,id,bye){
  const now=Date.now();
  if(bye){seen.delete(id);return send(res,200,{})}
  if(/^[a-z0-9]{8,24}$/.test(id)){
    seen.set(id,now);
    if(!users.has(id)){
      users.add(id);
      try{await db('SADD',IDS,id)}catch(e){users.delete(id);console.error(e.message)}
    }
  }
  for(const[k,t]of seen)if(now-t>100000)seen.delete(k);
  send(res,200,{online:seen.size,total:users.size});
}

const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  const a=/^\/api\/(register|login|logout|me|profile|account|gift|opfind|opgive|opadmin|opban|history|password|cos|friends|key|opkey|wear|market)$/.exec(u.pathname);
  if(a&&req.method==='POST'){
    let raw='';
    req.on('data',c=>{raw+=c;if(raw.length>(a[1]==='profile'?40000:1000))req.destroy()});
    req.on('end',()=>auth(req,res,a[1],raw).catch(e=>{console.error(e.message);send(res,500,{error:'server'})}));
    return;
  }
  if(u.pathname==='/health'){res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});return res.end('ok')}
  if(u.pathname==='/api/stats')return stats(res,u.searchParams.get('id')||'',u.searchParams.has('bye'));
  if(u.pathname==='/'||u.pathname==='/index.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);
  }
  res.writeHead(404);res.end();
});

// Сначала читаем базу, потом принимаем посетителей
db('SMEMBERS',IDS).then(ids=>{users=new Set(ids);server.listen(process.env.PORT||3000)})
  .catch(e=>{console.error('База недоступна:',e.message);process.exit(1)});
