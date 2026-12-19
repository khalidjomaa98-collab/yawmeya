import {createClient} from 'npm:@supabase/supabase-js@2.45.4';
const URL_=Deno.env.get('SUPABASE_URL')!,SRK=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db=createClient(URL_,SRK,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info,x-push-secret'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json'}});
const must=(r:any)=>{if(r.error)throw Error('database: '+(r.error.message||r.error));return r.data;};
// The backup is several MB. It is kept as raw text end to end (never JSON.parse'd
// here), so the function stays far below the Edge memory and CPU limits.
async function rpcText(name:string,body:string){
 const res=await fetch(`${URL_}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:SRK,Authorization:`Bearer ${SRK}`,'Content-Type':'application/json',Accept:'application/json'},body});
 const text=await res.text();if(!res.ok)throw Error(`${name} ${res.status}: ${text.slice(0,300)}`);return text;
}
async function owner(req:Request){
 const token=(req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'');if(!token)return false;
 const {data,error}=await db.auth.getUser(token);if(error||!data.user)return false;
 const profile=await db.from('profiles').select('role,active').eq('id',data.user.id).maybeSingle();return profile.data?.role==='admin'&&profile.data.active===true;
}
async function digest(text:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(v=>v.toString(16).padStart(2,'0')).join('');}
async function readRaw(id:string){
 const row=must(await db.from('hcash_backups').select('*').eq('id',id).single());if(row.status!=='ready'||!row.path)throw Error('not_ready');
 const blob=must(await db.storage.from('hcash-backups').download(row.path));const raw=await blob.text();if(await digest(raw)!==row.sha256)throw Error('checksum');
 return {row,raw};
}
Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});if(req.method!=='POST')return reply({error:'method'},405);
 let jobId:string|null=null;
 try{
  const body=await req.json();let scheduled=false;
  if(body.action==='scheduled'){
   const secret=req.headers.get('x-push-secret');if(!secret)return reply({error:'forbidden'},403);
   const check=await db.rpc('push_secret_ok',{p_secret:secret});if(check.error||check.data!==true)return reply({error:'forbidden'},403);scheduled=true;
  }
  if(!scheduled&&!await owner(req))return reply({error:'forbidden'},403);
  if(body.action==='create'||body.action==='pre_wipe'||scheduled){
   const row=must(await db.from('hcash_backups').insert({status:'working'}).select('id').single());jobId=row.id;
   // Snapshot + isolated restore check both run inside Postgres; a backup that
   // cannot be rebuilt raises there and never becomes "ready".
   const raw=await rpcText('hcash_backup_export',JSON.stringify({p_job:jobId}));
   const sha256=await digest(raw),bytes=new TextEncoder().encode(raw).length,path=`daily/${new Date().toISOString().slice(0,10)}/${jobId}.json`;
   must(await db.storage.from('hcash-backups').upload(path,new Blob([raw],{type:'application/json'}),{contentType:'application/json',upsert:false}));
   const saved=must(await db.from('hcash_backups').update({status:'ready',path,sha256,bytes,checked_at:new Date().toISOString()}).eq('id',jobId).select('row_counts').single());
   const head={id:jobId,status:'ready',checked:true,counts:saved.row_counts};
   if(body.action!=='pre_wipe')return reply(head);
   // The wipe needs the snapshot itself: splice the raw text in without parsing it.
   return new Response(JSON.stringify(head).slice(0,-1)+',"snapshot":'+raw+'}',{headers:{...cors,'Content-Type':'application/json'}});
  }
  if(body.action==='list')return reply({backups:must(await db.from('hcash_backups').select('id,created_at,status,bytes,checked_at,row_counts').order('created_at',{ascending:false}).limit(30))});
  if(body.action==='check'||body.action==='download'){
   if(typeof body.id!=='string'||!/^[-a-f0-9]{36}$/i.test(body.id))return reply({error:'id'},400);
   if(body.action==='download'){
    const row=must(await db.from('hcash_backups').select('*').eq('id',body.id).single());if(row.status!=='ready'||!row.path)throw Error('not_ready');
    const signed=must(await db.storage.from('hcash-backups').createSignedUrl(row.path,60,{download:'H-Cash-backup.json'}));return reply({url:signed.signedUrl,expires_in:60});
   }
   const {raw}=await readRaw(body.id);
   const validation=await rpcText('hcash_check_backup','{"p_doc":'+raw+'}');
   must(await db.from('hcash_backups').update({checked_at:new Date().toISOString()}).eq('id',body.id));
   return new Response(validation,{headers:{...cors,'Content-Type':'application/json'}});
  }
  return reply({error:'action'},400);
 }catch(e){
  console.error('hcash-backup',String((e as Error)?.message||e));
  if(jobId)await db.from('hcash_backups').update({status:'failed',error:'backup_failed: '+String((e as Error)?.message||e).slice(0,300)}).eq('id',jobId);
  return reply({error:'backup_failed'},500);
 }
});
