// Run node browser.cjs from Cutline/. Publish dist/ only.
const fs=require('node:fs')
const read=p=>fs.readFileSync(p,'utf8')
fs.mkdirSync('dist',{recursive:true})
fs.cpSync('static','dist/static',{recursive:true})
const styles=['Reference','Cinematic','Fast cuts','Minimal','Travel','Social','Emotional']
const effects=['cut','dissolve','flash','fade','slide left','slide right','zoom in','zoom out']
const html=read('templates/index.html')
.replace(/{% if user %}([\s\S]*?){% else %}[\s\S]*?{% endif %}/,'$1')
.replace(/{% if not user %}[\s\S]*?{% else %}([\s\S]*?){% endif %}/,'$1')
.replace(/{% for item in (\w+) %}([\s\S]*?){% endfor %}/g,(_,list,t)=>(list==='styles'?styles:effects).map(x=>t.replaceAll('{{item}}',x)).join(''))
.replace(/{{ 'editing.*?}}/,'editing atHome').replace('{{csrf}}','local')
.replace('Welcome, <em>{{user|capitalize}}</em>','My <em>projects</em>').replace('{{user[0]|upper}}','C').replace('{{user}}','this browser')
.replace('Saved on this server','Only in this browser').replace('PERSONAL WORKSPACE','SAVED IN THIS BROWSER')
.replace(/<details><summary>AI tools[\s\S]*?<\/details>/,'<p>Browser edition · Visual scene matching. Keep this tab open during export.</p>')
.replace('Export MP4','Export video')
.replace('512 MB per batch','Stored on this device')
.replace('<div>Local storage<p>Only in this browser</p></div>','<div id="localInfo">Local storage<p>Only in this browser</p></div>')
.replaceAll('?v=5','?v=cloud1')
if(html.includes('{%')||html.includes('{{'))throw Error('Unresolved template')
fs.writeFileSync('dist/index.html',html)
fs.writeFileSync('dist/static/studio.js',read('static/studio.js')
.replace(/const result = await fetch\("\/api\/"[\s\S]*?throw Error\(next.error\);/,'const next = await api("/api/"+key+"/rename",{title:input.value.trim()});')
.replace('"url(/files/" + item.id + "/" + item.cover + ")"','"url(" + item.cover + ")"')
.replace('"MP4  /  H.264"','outputType().startsWith("video/mp4")?"MP4":"WebM"')
.replaceAll('Export MP4','Export video'))
fs.writeFileSync('dist/static/editor.js',read('static/editor.js')
.replace(/async function api[\s\S]*?else init\(\);/,'')
.replace('return "/files/" + row.id + "/" + file;', 'return localURL(row,file);')
.replace('url(file) + "?download"','url(file)').replace('file.slice(0, 6) + ".mp4"','file')
.replaceAll('btn("Sign out", signOut),','').replace('on this server','in this browser')
.replace('$("account").onclick = account;', '$("account").onclick = workspace;')
.replace('document.title = row.title + " · Cutline 5";','document.title = row.title + " · Cutline 5"; if(member && missing(row).length)relink(row);')
.replace('$("saved").textContent = "Saved";', '$("saved").textContent = member?"Cloud saved":"Saved";')
.replace('Uploading and checking','Reading').replace('"AAC"','"Audio"')
+'\n'+browserStudio.toString().split('\n').slice(1,-1).join('\n')+'\nboot().catch(error);\n')

function browserStudio(){
let member=null,guestDB
async function cloud(action,data={}){
  const res=await fetch("/api/cloud",{method:"POST",headers:{"Content-Type":"application/json","X-Cutline":"1"},
    body:JSON.stringify({action,owner:member?.id,...data})})
  const out=await res.json()
  if(!res.ok)throw Error(out.error||"Cloud saving unavailable")
  return out
}
function metadata(r){
  const {settings,timeline,profile,ref,music,assets}=r.state
  return {id:r.id,title:r.title,revision:r.revision,state:{settings,timeline,profile,ref,music,assets}}
}
function merge(remote,local){
  if(local?.revision===remote.revision)return local
  return {...remote,files:local?.files||{},rev:remote.revision,status:"",progress:0,
    state:{...remote.state,current:null,history:local?.state.history||[]}}
}
function missing(r){
  return [r.state.ref,r.state.music,...r.state.assets].filter(a=>a&&!r.files[a.file])
}
async function dbOp(op,key){
  if(!member)return localOp(op,key)
  if(op==="getAll"){
    const rows=await cloud("list")
    return Promise.all(rows.items.map(async x=>merge(x,await localOp("get",x.id))))
  }
  if(op==="get"){
    const r=merge(await cloud("get",{id:key}),await localOp("get",key))
    await localOp("put",r)
    return r
  }
  if(op==="delete"){
    const cached=await localOp("get",key)
    await cloud("delete",{id:key,revision:cached?.revision})
    return localOp("delete",key)
  }
  const result=await cloud("save",metadata(key))
  key.revision=result.revision
  await localOp("put",key)
}
function relink(r){
  const files=missing(r)
  if(!files.length)return
  const c=dialog("Relink local media")
  c.append(node("p","Your timeline is saved. Select original files by name and size on this device to preview or export."))
  for(const a of files)c.append(node("p",a.name))
  const input=node("input");input.type="file";input.multiple=true
  input.onchange=async()=>{
    const available=Array.from(input.files)
    for(const a of files){
      const f=available.find(x=>x.name===a.name&&x.size===a.size)
      if(!f)continue
      const fresh=await inspectFile(r,f,a.role)
      r.files[a.file]=f
      if(a.kind!=="audio")r.files[a.id+".jpg.thumb.jpg"]=r.files[fresh.id+".jpg.thumb.jpg"]
      delete r.files[fresh.file];delete r.files[fresh.id+".jpg.thumb.jpg"];release(fresh.file)
    }
    await localOp("put",r)
    $("modal").close();await openProject(r.id)
  }
  c.append(input)
}
function restart(){
  sessionStorage.removeItem("openEdit");location.reload()
}
async function workspace(){
  if(member){
    const c=dialog("Cloud workspace")
    c.append(node("p","Signed in as "+member.username),node("p","Projects and timelines sync. Keep your original files and exported versions on this device. Sign out to return to local projects."),
      btn("Sign out",async()=>{await cloud("logout");restart()}))
    if(!document.body.classList.contains("atHome")){
      if(missing(row).length)c.append(btn("Relink media",()=>relink(row)))
      c.append(btn("Project settings",account))
    }
    const guest=await new Promise((ok,no)=>{
      const q=guestDB.transaction("projects").objectStore("projects").getAll()
      q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)
    })
    if(guest.length){
      c.append(node("h3","Copy a local project"))
      for(const r of guest)c.append(btn(r.title,async e=>{
        e.currentTarget.disabled=true
        const copy={...r,id:uid(),revision:null,updated:Date.now()/1000}
        await dbOp("put",copy);$("modal").close();await refresh(copy.id)
      }))
    }
    return
  }
  const c=dialog("Sign in to Cutline")
  c.append(node("p","Sync project names, media details, settings and timelines. Videos, photos, audio and exports stay in this browser."))
  const form=node("form"),name=node("input"),pw=node("input"),message=node("p")
  name.placeholder="Username";name.autocomplete="username";name.required=true
  name.setAttribute("aria-label","Username");pw.type="password";pw.required=true
  pw.placeholder="Password · 12 or more characters";pw.autocomplete="current-password";pw.setAttribute("aria-label","Password")
  const go=node("button","Sign in","primary"),toggle=node("button","Create account")
  toggle.type="button";let register=false
  toggle.onclick=()=>{
    register=!register;c.querySelector("h2").textContent=register?"Create your account":"Sign in to Cutline"
    go.textContent=register?"Create account":"Sign in"
    toggle.textContent=register?"Back to sign in":"Create account"
    pw.autocomplete=register?"new-password":"current-password"
    message.textContent=register?"Choose a unique username and keep your password safe. Password recovery is unavailable.":""
  }
  form.style.cssText="display:grid;gap:10px"
  form.append(name,pw,go,toggle,message);c.append(form)
  if(!document.body.classList.contains("atHome"))c.append(btn("Local project settings",account))
  form.onsubmit=async e=>{
    e.preventDefault();go.disabled=toggle.disabled=true;message.textContent="Connecting…"
    try{await cloud(register?"register":"login",{username:name.value,password:pw.value});restart()}
    catch(err){message.textContent=err.message;go.disabled=toggle.disabled=false}
  }
  name.focus()
}
async function boot(){
  guestDB=await dbReady
  try{member=(await cloud("session")).user}
  catch{error("Cloud unavailable. Showing local projects only.")}
  if(member){
    dbReady=openStorage("CutlineUser-"+member.id)
    document.querySelector(".welcomeRow .eyebrow").textContent="CLOUD WORKSPACE · "+member.username
    $("localInfo").textContent="Cloud projects · Local media"
  }
  const badge=$("account")
  badge.textContent=member?member.username.slice(0,2).toUpperCase():"Sign in"
  badge.title=member?"Cloud account and project settings":"Sign in or create an account"
  badge.setAttribute("aria-label",badge.title)
  badge.style.cssText="width:auto;min-width:44px;padding:0 14px;font-size:14px;border-radius:22px"
  await init()
  badge.onclick=workspace
}

let dbReady=openStorage('CutlineBrowser5')
function openStorage(name){return new Promise((resolve,reject)=>{
  const req=indexedDB.open(name,1)
  req.onupgradeneeded=()=>req.result.createObjectStore("projects",{keyPath:"id"})
  req.onerror=()=>reject(req.error)
  req.onsuccess=()=>resolve(req.result)
})}
async function localOp(op,key){
  const db=await dbReady
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("projects",op.startsWith("get")?"readonly":"readwrite")
    const r=tx.objectStore("projects")[op](key)
    tx.oncomplete=()=>resolve(r.result)
    tx.onabort=()=>reject(tx.error||Error("Could not save project. Check browser storage."))
  })
}
const uid=()=>crypto.randomUUID(),urls=new Map()
function localURL(r,key){
  if(!r.files[key]) return "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="
  if(!urls.has(key))urls.set(key,URL.createObjectURL(r.files[key]))
  return urls.get(key)
}
function release(key){
  if(urls.has(key))URL.revokeObjectURL(urls.get(key))
  urls.delete(key)
}
function progress(text,n){
  if(cancelled)throw Error("Cancelled")
  $("message").textContent=text+" · "+Math.round(n)+"%"
  document.querySelector("progress").value=n
}
let cancelled=false
async function api(path,body){
  const [,,id,op]=path.split("/")
  if(op==="cancel"){cancelled=true;return}
  if(id==="projects"&&!body){
    const rows=await dbOp("getAll",undefined)
    return {items:rows.sort((a,b)=>b.updated-a.updated).map(r=>{
      const s=r.state,a=s.assets[0]||s.ref
      return {id:r.id,title:r.title,updated:r.updated,versions:s.history.length,shots:s.timeline.length,
        seconds:s.timeline.reduce((v,x)=>v+x.duration,0),format:s.settings.format,cover:a&&localURL(r,a.id+".jpg.thumb.jpg")}
    })}
  }
  if(op==="delete"){
    await dbOp("delete",id)
    sessionStorage.removeItem("openEdit")
    return
  }
  const r=id==="projects"?{id:uid(),title:body.title,files:{},state:{assets:[],ref:null,music:null,timeline:[],history:[],profile:{},current:null,
    settings:{style:"Reference",format:"Portrait",resolution:720,strength:90,grade:25,volume:90,audio:"Reference",sync:true}}}:await dbOp("get",id)
  if(!r)throw Error("This project no longer exists.")
  if(!body)return r
  if(member&&row?.id===r.id&&row.revision!==r.revision&&op!=="rename")throw Error("Project changed elsewhere. Reopen it before editing.")
  if(missing(r).length&&["auto","plan","preview","export","variants"].includes(op))throw Error("Relink original media from the account menu first.")
  const s=r.state
  r.progress=0;r.status=""
  if(op==="rename")r.title=body.title
  if(op==="save"){
    s.settings=body.settings;s.timeline=body.timeline;s.current=null
    for(const c of s.timeline){
      c.duration=Math.min(60,Math.max(.15,c.duration||.15))
      c.start=Math.max(0,c.start||0)
    }
  }
  if(["ref","music","asset"].includes(op)){
    const files=body.getAll("files")
    if(op==="asset"&&files.length+s.assets.length>60)throw Error("Up to 60 media items per project.")
    for(const f of op==="asset"?files:files.slice(0,1)){
      const a=await inspectFile(r,f,op)
      if(op==="asset")s.assets.push(a)
      else {s[op]=a;s.current=null;if(op==="ref"){s.timeline=[];s.profile={}}}
    }
  }
  if(op==="remove"){
    s.assets=s.assets.filter(a=>a.id!==body.id)
    s.timeline=s.timeline.filter(c=>c.asset!==body.id);s.current=null
  }
  if(op==="restore"){
    const h=s.history.find(h=>h.file===body.file)
    Object.assign(s,structuredClone(h.snapshot));s.current=h.file
  }
  if(["plan","variants","preview","auto","export"].includes(op)){
    cancelled=false;$("cancel").hidden=false
    const original=s.settings.style
    for(const style of op==="variants"?["Cinematic","Fast cuts",original]:[original]){
      s.settings.style=style
      if(["plan","variants","auto"].includes(op))await planEdit(r)
      if(op!=="plan")await recordEdit(r,op!=="export")
    }
    r.progress=100
  }
  const keep=new Set(s.history.map(h=>h.file))
  for(const snap of [s,...s.history.map(h=>h.snapshot)]){
    for(const a of [snap.ref,snap.music,...snap.assets].filter(Boolean)){
      keep.add(a.file);keep.add(a.id+".jpg.thumb.jpg")
    }
  }
  for(const k of Object.keys(r.files))if(!keep.has(k)){release(k);delete r.files[k]}
  r.rev=uid();r.updated=Date.now()/1000
  await dbOp("put",r)
  return r
}
function waitMedia(el,event){
  return new Promise((resolve,reject)=>{
    const done=e=>{clearTimeout(timer);el.removeEventListener(event,done);el.removeEventListener("error",done)
      if(e?.type===event)resolve();else reject(Error("Cannot decode this file. Try H.264 MP4, JPEG or PNG."))}
    const timer=setTimeout(done,15000)
    el.addEventListener(event,done);el.addEventListener("error",done)
  })
}
async function loadMedia(r,a){
  const el=document.createElement(a.kind==="image"?"img":a.kind)
  el.muted=true;el.playsInline=true;el.preload="auto"
  const ready=waitMedia(el,a.kind==="image"?"load":"loadeddata")
  el.src=localURL(r,a.file);await ready
  return el
}
async function seek(el,t){
  if(!el.videoWidth)return
  const target=Math.max(0,Math.min(el.duration-.04,t))
  if(Math.abs(el.currentTime-target)<.005)return
  const done=waitMedia(el,"seeked");el.currentTime=target;await done
}
function canvas(w,h){
  const cv=document.createElement("canvas");cv.width=w;cv.height=h;return cv
}
function signature(el){
  const x=canvas(6,4).getContext("2d")
  x.drawImage(el,0,0,6,4)
  return Array.from(x.getImageData(0,0,6,4).data).filter((v,i)=>i%4!==3)
}
const diff=(a,b)=>a.reduce((v,x,i)=>v+Math.abs(x-b[i]),0)/a.length
async function inspectFile(r,f,role){
  const id=uid(),kind=f.type.startsWith("image/")?"image":f.type.startsWith("audio/")?"audio":"video"
  if((role==="ref"&&kind!=="video")||(role==="asset"&&kind==="audio")||(role==="music"&&kind!=="audio"))throw Error("Choose the indicated media type.")
  const a={id,file:id,name:f.name,role,kind,size:f.size}
  r.files[id]=f
  const el=await loadMedia(r,a)
  a.duration=kind==="image"?0:el.duration
  if(!Number.isFinite(a.duration))throw Error("Use a file with a known duration.")
  if(kind!=="audio"){
    await seek(el,a.duration*.15);a.sig=signature(el)
    const cv=canvas(240,150);cv.getContext("2d").drawImage(el,0,0,240,150)
    r.files[id+".jpg.thumb.jpg"]=await new Promise(ok=>cv.toBlob(ok,"image/jpeg",.8))
  }
  return a
}

async function soundData(r){
  const s=r.state,a=s.settings.audio==="Music"?s.music:s.settings.audio==="Reference"?s.ref:null
  if(!a)return null
  if(a.size>150*1024*1024)throw Error("Use a smaller audio source or choose Mute for files above 150 MB.")
  try{return await new OfflineAudioContext(2,1,44100).decodeAudioData(await r.files[a.file].arrayBuffer())}
  catch {if(a===s.music)throw Error("Choose MP3 or WAV audio.");return null}
}
async function planEdit(r){
  const s=r.state,opt=s.settings
  if(!s.ref||!s.assets.length)throw Error("Add a reference video and footage first.")
  const ref=await loadMedia(r,s.ref),duration=Math.min(ref.duration,180)
  const count=Math.min(300,Math.max(1,Math.ceil(duration*5))),samples=[],cuts=[]
  for(let i=0;i<count;i++){
    progress("Finding visual cuts",i/count*35)
    const t=i*duration/count;await seek(ref,t)
    const sig=signature(ref)
    if(i)cuts.push({t,d:diff(sig,samples[i-1])})
    samples.push(sig)
  }
  const profile={style:opt.style,wave:[],beats:[],changes:[],lengths:[]}
  const audio=await soundData(r)
  if(audio){
    const data=audio.getChannelData(0),step=Math.floor(audio.sampleRate*.05)
    for(let i=0;i<Math.min(data.length,audio.sampleRate*duration);i+=step){
      let peak=0
      for(let j=i;j<Math.min(i+step,data.length);j+=8)peak=Math.max(peak,Math.abs(data[j]))
      profile.wave.push(peak)
      if(peak>.15&&peak>1.3*(profile.wave.at(-2)||0))profile.beats.push(i/audio.sampleRate)
    }
  }
  const factor={Reference:1,Cinematic:1.28,"Fast cuts":.7,Minimal:1.08,Travel:.9,Social:.8,Emotional:1.35}[opt.style]||1
  const times=[0,duration]
  for(const c of cuts.sort((a,b)=>b.d-a.d)){
    if(c.d<25||times.length>60)break
    if(times.every(t=>Math.abs(t-c.t)>.65*factor))times.push(c.t)
  }
  times.sort((a,b)=>a-b)
  if(times.length===2||factor<1){
    const n=Math.max(1,Math.min(60,Math.round(duration/(2*factor))))
    if(times.length===2)for(let j=1;j<n;j++)times.push(duration*j/n)
    else for(let j=1;j<n;j++)if(times.every(t=>Math.abs(t-duration*j/n)>.8))times.push(duration*j/n)
  }
  times.sort((a,b)=>a-b)
  if(opt.sync)for(let j=1;j<times.length-1;j++){
    const near=profile.beats.filter(t=>Math.abs(t-times[j])<.16)
    if(near.length)times[j]=near.reduce((a,b)=>Math.abs(a-times[j])<Math.abs(b-times[j])?a:b)
  }
  const used=new Map()
  s.timeline=times.slice(1).map((end,i)=>{
    const start=times[i],sig=samples[Math.floor((start+end)/2/Math.min(ref.duration,180)*count)]
    const score=a=>diff(a.sig,sig)*opt.strength/100+(used.get(a.id)||0)*120
    const a=[...s.assets].sort((a,b)=>score(a)-score(b))[0]
    used.set(a.id,(used.get(a.id)||0)+1)
    const effect=i&&factor>1?"dissolve":"cut",duration=+(end-start).toFixed(3)
    profile.changes.push(effect);profile.lengths.push(duration)
    const tint=[0,1,2].map(k=>sig.reduce((v,x,j)=>v+(j%3===k?x:0),0)/24)
    return {asset:a.id,start:0,duration,effect,blend:.35,text:"",motion:a.kind==="image"&&opt.style!=="Minimal"?"push":"still",tint,reason:"Visual match · color and composition"}
  })
  s.profile=profile;s.current=null
}
function outputType(audio=false){
  if(!window.MediaRecorder)throw Error("Use a modern desktop browser with video recording support.")
  const list=audio?["video/mp4;codecs=avc1.42E028,mp4a.40.2","video/mp4","video/webm;codecs=vp8,opus","video/webm"]:["video/mp4;codecs=avc1.42E028","video/mp4","video/webm;codecs=vp8","video/webm"]
  const type=list.find(x=>MediaRecorder.isTypeSupported(x))
  if(!type)throw Error("Video recording is unavailable in this browser.")
  return type
}
async function recordEdit(r,preview){
  const s=r.state,opt=s.settings,clips=s.timeline
  if(!clips.length)throw Error("Add a shot before rendering.")
  const total=clips.reduce((v,c)=>v+c.duration,0)
  if(total>180.1)throw Error("Keep the browser timeline under three minutes.")
  const short=preview?360:+opt.resolution,long=Math.round(short*8/9)*2
  const w=opt.format==="Landscape"?long:short,h=opt.format==="Portrait"?long:short
  const cv=canvas(w,h),ctx=cv.getContext("2d"),last=canvas(w,h),media=new Map()
  const audio=await soundData(r)
  let ac,source,stream,rec
  try{
    for(const id of new Set(clips.map(c=>c.asset))){
      const a=s.assets.find(a=>a.id===id);media.set(id,await loadMedia(r,a))
    }
    stream=cv.captureStream(30)
    if(audio){
      ac=new AudioContext()
      if(ac.state==="suspended")await ac.resume()
      const dest=ac.createMediaStreamDestination(),vol=ac.createGain()
      vol.gain.value=opt.volume/100
      source=ac.createBufferSource();source.buffer=audio;source.loop=opt.audio==="Music"
      source.connect(vol).connect(dest);stream.addTrack(dest.stream.getAudioTracks()[0])
    }
    const type=outputType(!!audio),chunks=[]
    rec=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:preview?1500000:Math.round(w*h*5)})
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
    let failed
    rec.onerror=e=>{failed=e.error||Error("Video encoder failed")}
    const stopped=new Promise(ok=>rec.onstop=ok)
    let elapsed=0
    for(const c of clips){
      const el=media.get(c.asset),video=!!el.videoWidth
      if(video){await seek(el,c.start);await el.play()}
      if(elapsed)last.getContext("2d").drawImage(cv,0,0)
      const iw=el.videoWidth||el.naturalWidth,ih=el.videoHeight||el.naturalHeight
      const begin=performance.now()
      while(true){
        if(failed)throw failed
        const sec=(performance.now()-begin)/1000,t=Math.min(1,sec/c.duration)
        const mix=elapsed?Math.min(1,sec/Math.max(.05,c.blend)):1
        const z=Math.max(w/iw,h/ih)*(c.motion==="push"?1+.12*t:c.motion==="still"?1:1.14)*
          (c.effect==="zoom in"?1+.4*(1-mix):c.effect==="zoom out"?1+.3*mix:1)
        const x=(w-iw*z)*(c.motion==="left"?t:c.motion==="right"?1-t:.5)
        ctx.drawImage(last,0,0)
        ctx.save()
        if(c.effect==="dissolve")ctx.globalAlpha=mix
        if(c.effect.startsWith("slide"))ctx.translate((1-mix)*w*(c.effect==="slide left"?1:-1),0)
        ctx.drawImage(el,x,(h-ih*z)/2,iw*z,ih*z)
        if(opt.grade&&c.tint?.some(Boolean)){
          ctx.fillStyle="rgba("+c.tint.map(Math.round).join(",")+","+opt.grade/450+")";ctx.fillRect(0,0,w,h)
        }
        ctx.restore()
        if(mix<1&&["flash","fade"].includes(c.effect)){
          ctx.globalAlpha=1-mix;ctx.fillStyle=c.effect==="fade"?"black":"white";ctx.fillRect(0,0,w,h);ctx.globalAlpha=1
        }
        if(c.text){
          ctx.save();ctx.textAlign="center";ctx.font="bold "+Math.round(short*.06)+"px sans-serif"
          ctx.fillStyle="white";ctx.shadowBlur=8;ctx.shadowColor="black";ctx.fillText(c.text,w/2,h*.82,w*.9);ctx.restore()
        }
        if(!elapsed&&rec.state==="inactive"){rec.start();source?.start()}
        progress("Rendering · keep tab active",35+64*(elapsed+Math.min(sec,c.duration))/total)
        if(t>=1)break
        await new Promise(ok=>setTimeout(ok,25))
      }
      if(video)el.pause()
      elapsed+=c.duration
    }
    rec.stop();await stopped
    if(failed||!chunks.length)throw failed||Error("No video frames recorded.")
    const file=uid()+(type.startsWith("video/mp4")?".mp4":".webm")
    const blob=new Blob(chunks,{type:type.split(";")[0]})
    r.files[file]=blob;s.current=file
    const {settings,profile,timeline,assets,ref,music}=s
    s.history.unshift({file,width:w,height:h,preview,seconds:+total.toFixed(2),date:Date.now()/1000,
      size:blob.size,style:opt.style,audio:!!audio,snapshot:structuredClone({settings,profile,timeline,assets,ref,music})})
  }finally{
    if(rec?.state==="recording")rec.stop()
    for(const el of media.values())el.pause?.()
    stream?.getTracks().forEach(t=>t.stop());ac?.close()
  }
}
}

if(process.env.VERCEL_ENV==='production')require('node:child_process').execFileSync(process.execPath,['cloud-test.cjs'],{stdio:'inherit'})
