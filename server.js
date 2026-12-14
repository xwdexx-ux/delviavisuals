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
const pub=u=>({nick:u.nick,created:u.created,avatar:u.avatar||'',bio:u.bio||'',color:u.color||''});
const find=async k=>JSON.parse(await db('HGET',ACC,k));
const send=(res,code,d)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(d))};

// Баланс, подарки и OP. Владелец задаётся переменной OWNER (ник)
const BAL='delvia:balance',OPEN='delvia:opened',OWNER='u:'+(process.env.OWNER||'nexide').toLowerCase();
async function extra(res,action,b){
  const k=b.token&&await db('HGET',TOK,String(b.token));
  if(!k)return send(res,401,{error:'wrong'});
  const dk='delvia:day:'+k+':'+new Date(Date.now()+3*36e5).toISOString().slice(0,10);
  const info=async extraData=>{
    const n=+(await db('HGET',OPEN,k)||0),claimed=!!await db('EXISTS',dk);
    send(res,200,{balance:+(await db('HGET',BAL,k)||0),op:k===OWNER,claimed,opened:claimed&&n%3===0?3:n%3,...extraData});
  };
  if(action==='account')return info();
  if(action==='gift'){
    if(!await db('SET',dk,'1','NX','EX',172800))return info();
    const win=crypto.randomInt(1,11);
    await db('HINCRBY',OPEN,k,1);await db('HINCRBY',BAL,k,win);
    return info({win});
  }
  if(k!==OWNER)return send(res,403,{error:'forbidden'});
  if(action==='opfind'){
    const q=String(b.q||'').toLowerCase();
    const keys=(await db('HKEYS',ACC)).filter(x=>x.slice(2).includes(q)).slice(0,20);
    if(!keys.length)return send(res,200,{list:[]});
    const acc=await db('HMGET',ACC,...keys),bal=await db('HMGET',BAL,...keys);
    return send(res,200,{list:acc.map((a,i)=>({...pub(JSON.parse(a)),balance:+(bal[i]||0)}))});
  }
  const t='u:'+String(b.nick||'').toLowerCase(),sum=Number(b.sum);
  if(!Number.isInteger(sum)||!sum||Math.abs(sum)>100000||!await db('HEXISTS',ACC,t))return send(res,400,{error:'bad'});
  if(await db('HINCRBY',BAL,t,sum)<0)await db('HSET',BAL,t,0);
  send(res,200,{balance:+await db('HGET',BAL,t)});
}

async function auth(req,res,action,raw){
  let b;try{b=JSON.parse(raw)||{}}catch{return send(res,400,{error:'bad'})}
  const t=String(b.token||'');
  if(['account','gift','opfind','opgive'].includes(action))return extra(res,action,b);
  if(action==='me'){
    const k=t&&await db('HGET',TOK,t),u=k&&await find(k);
    return u?send(res,200,{user:pub(u)}):send(res,401,{error:'wrong'});
  }
  if(action==='profile'){
    const k=t&&await db('HGET',TOK,t),u=k&&await find(k);
    if(!u)return send(res,401,{error:'wrong'});
    const bio=String(b.bio||'').trim().slice(0,120),color=String(b.color||''),av=b.avatar?String(b.avatar):'';
    if(color&&!/^#[0-9a-f]{6}$/i.test(color)||av&&!(av.length<=30000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(av)))return send(res,400,{error:'bad'});
    u.bio=bio;u.color=color;u.avatar=av;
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
  const token=crypto.randomBytes(32).toString('hex');
  await db('HSET',TOK,token,key);
  send(res,200,{token,user:pub(u)});
}

async function stats(res,id){
  const now=Date.now();
  if(/^[a-z0-9]{8,24}$/.test(id)){
    seen.set(id,now);
    if(!users.has(id)){
      users.add(id);
      try{await db('SADD',IDS,id)}catch(e){users.delete(id);console.error(e.message)}
    }
  }
  for(const[k,t]of seen)if(now-t>40000)seen.delete(k);
  send(res,200,{online:seen.size,total:users.size});
}

const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  const a=/^\/api\/(register|login|logout|me|profile|account|gift|opfind|opgive)$/.exec(u.pathname);
  if(a&&req.method==='POST'){
    let raw='';
    req.on('data',c=>{raw+=c;if(raw.length>(a[1]==='profile'?40000:1000))req.destroy()});
    req.on('end',()=>auth(req,res,a[1],raw).catch(e=>{console.error(e.message);send(res,500,{error:'server'})}));
    return;
  }
  if(u.pathname==='/health'){res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});return res.end('ok')}
  if(u.pathname==='/api/stats')return stats(res,u.searchParams.get('id')||'');
  if(u.pathname==='/'||u.pathname==='/index.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);
  }
  res.writeHead(404);res.end();
});

// Сначала читаем базу, потом принимаем посетителей
db('SMEMBERS',IDS).then(ids=>{users=new Set(ids);server.listen(process.env.PORT||3000)})
  .catch(e=>{console.error('База недоступна:',e.message);process.exit(1)});
