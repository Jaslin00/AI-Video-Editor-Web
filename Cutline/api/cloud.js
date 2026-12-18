// Vercel Node function. Only the server receives the Neon credentials.
const {scrypt,randomBytes,createHash,timingSafeEqual}=require('node:crypto')
const derive=require('node:util').promisify(scrypt)
const hash=value=>createHash('sha256').update(value).digest('hex')
async function query(sql,...params){
  const url=process.env.CUTLINE_DB
  const host=new URL(url).hostname
  if(!host.endsWith('.neon.tech'))throw Error('Database configuration')
  const response=await fetch('https://'+host+'/sql',{method:'POST',
    headers:{'Content-Type':'application/json','Neon-Connection-String':url,'Neon-Raw-Text-Output':'true'},
    body:JSON.stringify({query:sql,params}),signal:AbortSignal.timeout(12000)})
  if(!response.ok){console.error('Cutline database',response.status,(await response.json().catch(()=>({}))).code);throw Error('Database error')}
  return (await response.json()).rows
}
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store')
  const send=(data,status=200)=>res.status(status).json(data)
  const fail=(message,status=400)=>send({error:message},status)
  const cookie='__Host-cutline'
  const setSession=(value,age)=>res.setHeader('Set-Cookie',cookie+'='+value+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+age)
  if(req.method!=='POST'||req.headers['x-cutline']!=='1'||req.headers.origin!=='https://'+req.headers.host||
    !req.headers['content-type']?.startsWith('application/json'))return fail('Invalid request',403)
  if(!process.env.CUTLINE_DB)return fail('Cloud saving is unavailable.',503)
  try{
    const b=req.body||{},op=b.action
    const token=req.headers.cookie?.match(/(?:^|; )__Host-cutline=([a-f0-9]{64})(?:;|$)/)?.[1]
    if(op==='logout'){
      if(token)await query('delete from cutline.sessions where token=$1',hash(token))
      setSession('',0);return send({})
    }
    if(op==='login'||op==='register'){
      const username=String(b.username||'').trim().toLowerCase(),pw=b.password
      if(!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)||typeof pw!=='string'||pw.length<12||pw.length>128)
        return fail('Use a 3–32 character username and a 12–128 character password.')
      const ip=String(req.headers['x-vercel-forwarded-for']||req.headers['x-real-ip']||'unknown').split(',')[0]
      const [limit]=await query("insert into cutline.attempts values($1,1,now()+interval '10 minutes') on conflict(key) do update set hits=case when attempts.expires<now() then 1 else attempts.hits+1 end,expires=case when attempts.expires<now() then excluded.expires else attempts.expires end returning hits",hash(ip))
      if(+limit.hits>20)return fail('Too many attempts. Try again in 10 minutes.',429)
      let [acct]=await query('select id,password_hash from cutline.accounts where username=$1',username)
      const [salt,digest]=(acct?.password_hash||randomBytes(16).toString('hex')).split(':')
      const key=await derive(pw,salt,64,{N:32768,r:8,p:2,maxmem:67108864})
      if(op==='register'){
        if(acct)return fail('Choose another username.',409)
        ;[acct]=await query('insert into cutline.accounts(username,password_hash) values($1,$2) on conflict do nothing returning id',username,salt+':'+key.toString('hex'))
        if(!acct)return fail('Choose another username.',409)
      }else if(!acct||!timingSafeEqual(key,Buffer.from(digest,'hex')))return fail('Invalid username or password.',401)
      const secret=randomBytes(32).toString('hex')
      await query("with stale as (delete from cutline.sessions where expires<now() or token=$3), old as (delete from cutline.attempts where expires<now()) insert into cutline.sessions values($1,$2,now()+interval '14 days')",hash(secret),acct.id,hash(token||''))
      setSession(secret,1209600);return send({id:acct.id,username})
    }
    const [user]=token?await query('select a.id,a.username from cutline.accounts a join cutline.sessions s on a.id=s.owner where s.token=$1 and s.expires>now()',hash(token)):[]
    if(op==='session')return send({user:user||null})
    if(!user||user.id!==b.owner)return fail('Session changed. Reload and sign in again.',401)
    const select='select id,title,revision,extract(epoch from modified) as updated,state from cutline.projects where owner=$1'
    const unpack=r=>({...r,updated:+r.updated,state:typeof r.state==='string'?JSON.parse(r.state):r.state})
    if(op==='list')return send({items:(await query(select+' order by modified desc',user.id)).map(unpack)})
    const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
    if(!uuid(b.id)||(b.revision&&!uuid(b.revision)))return fail('Invalid project')
    if(op==='get'){
      const [r]=await query(select+' and id=$2',user.id,b.id)
      return r?send(unpack(r)):fail('Project unavailable.',404)
    }
    const conflict=()=>fail('Project changed elsewhere. Reopen it before editing.',409)
    if(op==='delete'){
      const rows=await query('delete from cutline.projects where owner=$1 and id=$2 and revision=$3 returning id',user.id,b.id,b.revision)
      return rows.length?send({}):conflict()
    }
    if(op!=='save')return fail('Unknown action')
    const s=b.state
    if(typeof b.title!=='string'||!b.title.trim()||b.title.length>80||!Array.isArray(s?.assets)||s.assets.length>60||
      !Array.isArray(s.timeline)||s.timeline.length>1000||!s.settings||!s.profile||'files' in s||'history' in s)return fail('Invalid project')
    const data=JSON.stringify(s)
    if(Buffer.byteLength(data)>460000)return fail('This timeline is too large for cloud saving.')
    const params=[user.id,b.id,b.title.trim(),data]
    const [saved]=b.revision?await query('update cutline.projects set title=$3,state=$4,revision=gen_random_uuid(),modified=now() where owner=$1 and id=$2 and revision=$5 returning revision',...params,b.revision):
      await query('insert into cutline.projects(owner,id,title,state) values($1,$2,$3,$4) on conflict do nothing returning revision',...params)
    return saved?send(saved):conflict()
  }catch(e){console.error('Cutline request failed',e.name);return fail('Cloud unavailable. Please try again.',503)}
}
