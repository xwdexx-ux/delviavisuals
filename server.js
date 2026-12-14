// Запуск: node server.js  ->  http://localhost:3000
const http=require('http'),fs=require('fs'),path=require('path');
const DB=path.join(__dirname,'users.json');
let users=new Set();try{users=new Set(JSON.parse(fs.readFileSync(DB)))}catch{}
const seen=new Map();
const crypto=require('crypto'),AF=path.join(__dirname,'accounts.json');
let acc={users:{},tokens:{}};try{acc=JSON.parse(fs.readFileSync(AF))}catch{}
const tries=new Map();setInterval(()=>tries.clear(),60000);
const hash=(p,salt)=>crypto.scryptSync(p,salt,32).toString('hex');
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function auth(req,res,action){
  let raw='';req.on('data',c=>{raw+=c;if(raw.length>1000)req.destroy()});
  req.on('end',()=>{
    const send=(code,d)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(d))};
    let b;try{b=JSON.parse(raw)||{}}catch{return send(400,{error:'bad'})}
    const t=String(b.token||''),user=k=>({nick:acc.users[k].nick,created:acc.users[k].created});
    if(action==='me')return has(acc.tokens,t)?send(200,{user:user(acc.tokens[t])}):send(401,{error:'wrong'});
    if(action==='logout'){delete acc.tokens[t];fs.writeFileSync(AF,JSON.stringify(acc));return send(200,{})}
    const ip=req.socket.remoteAddress,n=(tries.get(ip)||0)+1;tries.set(ip,n);
    if(n>10)return send(429,{error:'slow'});
    const nick=String(b.nick||''),pass=String(b.pass||''),key='u:'+nick.toLowerCase();
    if(!/^[A-Za-zА-Яа-яЁё0-9_]{3,16}$/.test(nick)||pass.length<6||pass.length>64)return send(400,{error:'bad'});
    if(action==='register'){
      if(has(acc.users,key))return send(409,{error:'taken'});
      const salt=crypto.randomBytes(16).toString('hex');
      acc.users[key]={nick,salt,hash:hash(pass,salt),created:Date.now()};
    }else{
      const u=has(acc.users,key)&&acc.users[key];
      if(!u||!crypto.timingSafeEqual(Buffer.from(u.hash),Buffer.from(hash(pass,u.salt))))return send(401,{error:'wrong'});
    }
    const token=crypto.randomBytes(32).toString('hex');acc.tokens[token]=key;
    fs.writeFileSync(AF,JSON.stringify(acc));send(200,{token,user:user(key)});
  });
}
http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  const a=/^\/api\/(register|login|logout|me)$/.exec(u.pathname);
  if(a&&req.method==='POST')return auth(req,res,a[1]);
  if(u.pathname==='/api/stats'){
    const id=u.searchParams.get('id')||'',now=Date.now();
    if(/^[a-z0-9]{8,24}$/.test(id)){
      seen.set(id,now);
      if(!users.has(id)){users.add(id);fs.writeFileSync(DB,JSON.stringify([...users]))}
    }
    for(const[k,t]of seen)if(now-t>40000)seen.delete(k);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify({online:seen.size,total:users.size}));
  }
  if(u.pathname==='/'||u.pathname==='/index.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);
  }
  res.writeHead(404);res.end();
}).listen(process.env.PORT||3000);
