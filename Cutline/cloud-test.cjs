// Optional integration test for an empty test workspace. Uses disposable randomized accounts.
const handle=require('./api/cloud.js')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
async function run(){
 const ids=[]
 async function call(session,action,params={},status=200){
   let result,code
   await handle({method:'POST',headers:{'x-cutline':'1',origin:'https://test.local',host:'test.local','content-type':'application/json',cookie:session.cookie},body:{action,owner:session.id,...params}},
     {setHeader(k,v){if(k==='Set-Cookie')session.cookie=v.split(';')[0]},status(c){code=c;return this},json(d){result=d}})
   if(code!==status)throw Error(action+' got '+code+' expected '+status)
   return result
 }
 const url=process.env.CUTLINE_DB
 const a={},b={},other={},credentials=()=>({username:'qa'+randomUUID().slice(0,17),password:randomUUID()})
 const first=credentials(),second=credentials()
 try{
   Object.assign(a,await call(a,'register',first));ids.push(a.id)
   Object.assign(b,await call(b,'register',second));ids.push(b.id)
   const id=randomUUID(),state={timeline:[{asset:'demo',duration:2}],assets:[],settings:{format:'Portrait'},profile:{}}
   const data={id,state,title:'Sample'},save=await call(a,'save',data)
   Object.assign(other,await call(other,'login',first))
   assert.equal((await call(other,'session')).user.id,a.id)
   assert.equal((await call(other,'get',{id})).state.timeline[0].duration,2)
   assert.equal((await call(b,'list')).items.length,0)
   await call(b,'get',{id},404)
   await call(b,'get',{id,owner:a.id},401)
   const update=await call(other,'save',{...data,...save,title:'Updated'})
   await call(a,'save',{...data,...save},409)
   await call(a,'delete',{id,...update})
   await call(a,'logout')
   assert.equal((await call(a,'session')).user,null)
   console.log('Cutline cloud tests passed')
 }finally{
   for(const id of ids){
     const res=await fetch('https://'+new URL(url).hostname+'/sql',{method:'POST',headers:{'Content-Type':'application/json','Neon-Connection-String':url},body:JSON.stringify({query:"delete from cutline.accounts where id=$1 and username in ($2,$3)",params:[id,first.username,second.username]})})
     if(!res.ok)throw Error('Test cleanup failed')
   }
 }
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1})
