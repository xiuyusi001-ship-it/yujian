// Yujian Icons - R2 PNG Support
const MAX = 262144;
const H = {'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'X-Icon-Status, Retry-After','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'cross-origin'};
const allowed = new Set(['icons.duckduckgo.com','www.google.com','t0.gstatic.com','t1.gstatic.com','t2.gstatic.com','t3.gstatic.com','encrypted-tbn0.gstatic.com','api.iowen.cn','favicon.cccyun.cc','a.favicon.im','favicon.im','icons.bitwarden.net']);
const reply=(body,status=200,extra={})=>new Response(body,{status,headers:{...H,...extra}});
const validHost=h=>typeof h==='string' && h.length<=253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(h) && !/\.(local|localhost|internal|test|invalid|onion)$/.test(h);
const key=h=>'icons/'+h, jobKey=h=>'jobs-v10/'+h;
function imageType(b){if(b.length<12)return null;if([137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v))return 'image/png';if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';if(String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP')return 'image/webp';if(b[0]===0&&b[1]===0&&b[2]===1&&b[3]===0)return 'image/x-icon';return null;}
async function fetchIcon(source){
 const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),5000);
 try{let url=new URL(source);for(let i=0;i<5;i++){
  if(url.protocol!=='https:'||url.port||url.username||url.password||!allowed.has(url.hostname))throw Error('redirect not allowed');
  const r=await fetch(url,{signal:controller.signal,redirect:'manual'});
  if([301,302,303,307,308].includes(r.status)){const next=r.headers.get('location');await r.body?.cancel();if(!next)throw Error('missing redirect');url=new URL(next,url);continue;}
  if(!r.ok||!r.body||Number(r.headers.get('content-length'))>MAX){await r.body?.cancel();const e=Error('HTTP '+r.status);e.status=r.status;throw e;}
  const reader=r.body.getReader();let n=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>MAX){await reader.cancel();throw Error('too large');}chunks.push(value);}
  const bytes=new Uint8Array(n);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  const type=imageType(bytes);if(!type)throw Error('unsupported image');return {body:bytes,type};
 }throw Error('too many redirects');}finally{clearTimeout(timer);}
}
async function acquire(host,env){
 const h=encodeURIComponent(host);const urls=[`https://icons.duckduckgo.com/ip3/${h}.ico`,`https://www.google.com/s2/favicons?domain=${h}&sz=64`,`https://api.iowen.cn/favicon/${h}.png`,`https://favicon.cccyun.cc/${h}`,`https://a.favicon.im/${h}?throw-error-on-404=true`,`https://icons.bitwarden.net/${h}/icon.png`];
 if(host.startsWith('www.') && validHost(host.slice(4))){const p=encodeURIComponent(host.slice(4));urls.push(`https://icons.duckduckgo.com/ip3/${p}.ico`,`https://www.google.com/s2/favicons?domain=${p}&sz=64`,`https://a.favicon.im/${p}?throw-error-on-404=true`,`https://icons.bitwarden.net/${p}/icon.png`);}
 let errors=[];
 for(let i=0;i<urls.length;i+=2){
  // Settle both requests before starting another wave; avoid orphaned fetches.
  const wave=await Promise.allSettled(urls.slice(i,i+2).map(fetchIcon));
  const found=wave.find(x=>x.status==='fulfilled');if(found){const result=found.value;await env.ICONS.put(key(host),result.body,{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:result.type}});return 'ready';}
  errors.push(...wave.map(x=>x.reason));
 }
 console.warn('icon sources exhausted',host,errors.map(e=>String(e)).join('; '));
 return errors.every(e=>e.status===404||e.status===410)?'missing':'temporary';
}
function status(state,seconds){return reply(state,state==='missing'?404:state==='pending'?202:503,{'Cache-Control':'no-store','X-Icon-Status':state,'Retry-After':String(seconds)});}
function remaining(obj){return Math.max(0,Math.ceil((Number(obj?.customMetadata?.until||0)-Date.now())/1000));}
async function mark(env,host,old,state,seconds,token){return env.ICONS.put(jobKey(host),crypto.randomUUID(),{onlyIf:new Headers(old?{'If-Match':old.httpEtag}:{'If-None-Match':'*'}),customMetadata:{state,until:String(Date.now()+seconds*1000),token}});}
// Manual uploads take precedence; old extensionless objects remain compatible.
const extensions=['.png','.ico','.webp','.jpg','.jpeg'];
function iconKeys(host){
 const hosts=[host]; if(host.startsWith('www.')&&validHost(host.slice(4)))hosts.push(host.slice(4));
 return [...hosts.flatMap(h=>extensions.map(ext=>key(h)+ext)),...hosts.map(key)];
}
async function storedIcon(host,env){
 // List by exact domain prefix, then select only known object keys (no arbitrary matches).
 const candidates=iconKeys(host), prefixes=[key(host)];
 if(host.startsWith('www.')&&validHost(host.slice(4)))prefixes.push(key(host.slice(4)));
 const available=new Set();
 await Promise.all(prefixes.map(async prefix=>{
  let cursor; do {const page=await env.ICONS.list({prefix,limit:1000,...(cursor?{cursor}:{})});
   for(const obj of page.objects)if(candidates.includes(obj.key))available.add(obj.key);
   cursor=page.truncated?page.cursor:undefined;
  }while(cursor);
 }));
 for(const name of candidates){
  if(!available.has(name))continue;
  const obj=await env.ICONS.get(name);if(!obj)continue;
  if(!obj.size||obj.size>MAX){await obj.body?.cancel();continue;}
  const body=new Uint8Array(await obj.arrayBuffer()),type=imageType(body);
  if(type)return {body,type};
 }
 return null;
}
async function lookup(host,env){
 const old=await storedIcon(host,env);if(old)return {old};
 const job=await env.ICONS.head(jobKey(host));const seconds=remaining(job);if(seconds)return {state:job.customMetadata.state,seconds};return {job};
}
async function enqueue(host,env,job,ip){
 if(!env.ICON_QUEUE||!env.ICON_RATE)return status('temporary',30);
 const {success}=await env.ICON_RATE.limit({key:ip});if(!success)return reply('Rate limited',429,{'Cache-Control':'no-store','Retry-After':'30'});
 const token=crypto.randomUUID();const lease=await mark(env,host,job,'pending',600,token);
 if(!lease)return status('pending',2);
 try{await env.ICON_QUEUE.send({host,token});}catch(e){await mark(env,host,lease,'temporary',30,token);throw e;}
 return status('pending',2);
}
async function serve(host,request,env,ctx){
 const u=new URL(request.url);const cacheKey=new Request(u.origin+'/favicon?domain='+encodeURIComponent(host)+'&cacheVersion=4');const cache=caches.default;
 const hit=await cache.match(cacheKey);if(hit){const hh=new Headers(hit.headers);for(const [k,v] of Object.entries(H))hh.set(k,v);return new Response(hit.body,{status:hit.status,headers:hh});}
 const result=await lookup(host,env);
 if(result.old){const res=reply(result.old.body,200,{'Content-Type':result.old.type,'Cache-Control':'public, max-age=300'});ctx.waitUntil(cache.put(cacheKey,res.clone()).catch(()=>{}));return res;}
 if(u.searchParams.get('cacheOnly')==='1')return reply(null,204,{'Cache-Control':'no-store'});
 if(result.state)return status(result.state,result.state==='pending'?2:result.seconds);
 return enqueue(host,env,result.job,request.headers.get('CF-Connecting-IP')||'unknown');
}
export default {
 async fetch(request,env,ctx){try{
  const u=new URL(request.url);if(request.method==='OPTIONS')return reply(null,204,{'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type'});
  if(request.method!=='GET')return reply('Method not allowed',405);
  if(u.pathname==='/health'){const ok=!!(env.ICONS&&env.ICON_RATE&&env.ICON_QUEUE);return reply(JSON.stringify({ICONS:!!env.ICONS,ICON_RATE:!!env.ICON_RATE,ICON_QUEUE:!!env.ICON_QUEUE}),ok?200:503,{'Content-Type':'application/json','Cache-Control':'no-store'});}
  if(u.pathname!=='/favicon')return reply('Not found',404);
  const host=(u.searchParams.get('domain')||'').toLowerCase();if(!validHost(host))return reply('Invalid domain',400);if(!env.ICONS)return status('temporary',30);
  return await serve(host,request,env,ctx);
 }catch(e){console.error('icon worker error',String(e));return status('temporary',30);}},
 async queue(batch,env){
  // Sequential within a batch; dashboard concurrency controls total workers.
  for(const msg of batch.messages){try{
   const {host,token}=msg.body||{};if(!validHost(host)||typeof token!=='string'){msg.ack();continue;}
   const job=await env.ICONS.head(jobKey(host));if(!job||job.customMetadata?.token!==token||job.customMetadata?.state!=='pending'){msg.ack();continue;}
   if(await storedIcon(host,env)){msg.ack();continue;}
   const result=await acquire(host,env);
   if(result==='ready'){msg.ack();continue;}
   if(result==='temporary'&&msg.attempts<3){const delay=msg.attempts<=1?3:10;const lease=await mark(env,host,job,'pending',600,token);if(lease)msg.retry({delaySeconds:delay});else msg.ack();continue;}
   await mark(env,host,job,result,result==='missing'?300:60,token);msg.ack();
  }catch(e){console.error('icon queue error',String(e));msg.retry({delaySeconds:30});}}
 }
};
