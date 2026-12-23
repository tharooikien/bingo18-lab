'use strict';
// Server archive sync: backfill history and share locked suggestions between
// devices through a private sync code (the device's random 128-bit client id).
const Sync={
 busy:false, storage:null, autoDone:false,
 $(id){return document.getElementById(id)},
 say(msg,warn){const el=this.$('syncMessage');if(el){el.textContent=msg;el.className=warn?'warning':'subtle';}if(window.UI)UI.toast(msg,warn);},
 label(s){
  if(!s)return 'Chưa rõ kho máy chủ.';
  const name={postgres:'PostgreSQL (bền vững)',sqlite:'SQLite trên máy chủ',memory:'Bộ nhớ tạm',none:'Chưa có'}[s.backend]||s.backend;
  return 'Kho máy chủ: '+name+(s.durable?' — dữ liệu còn sau khi máy chủ ngủ hoặc khởi động lại.':' — có thể mất khi Render Free khởi động lại; cấu hình DATABASE_URL để lưu bền vững.')+(s.ok?'':' Lỗi kho: '+(s.error||'không rõ'));
 },
 async fetchJson(url,opts={}){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),65000);
  try{const res=await fetch(url,{cache:'no-store',...opts,signal:ctrl.signal});const data=await res.json().catch(()=>({}));if(!res.ok)throw Error(data.error||'HTTP '+res.status);return data;}
  finally{clearTimeout(timer)}
 },
 // Pull archive pages (newest first) until a page adds nothing new or `pages` is reached.
 async pullHistory({pages=20,quiet=false}={}){
  if(this.busy||!navigator.onLine||!Lab10.persistent)return;
  this.busy=true;this.render();let before='',added=0,read=0,conflicts=0;
  try{
   for(let i=0;i<pages;i++){
    const data=await this.fetchJson('/api/history?limit=1000'+(before?'&before='+encodeURIComponent(before):''));
    this.storage=data.storage||this.storage;
    const rows=(data.rows||[]).map(r=>({...r,source:r.source||'Kho máy chủ'}));read+=rows.length;
    if(!rows.length)break;
    const rep=await Lab10.merge(rows,'server');added+=rep.added;conflicts+=rep.conflicts;
    if(!data.next_before||(quiet&&rep.added===0))break;
    before=data.next_before;
   }
   current=await Lab10.read();render();
   if(!quiet||added)this.say(`Đã đọc ${read} kỳ từ kho máy chủ: thêm ${added} kỳ mới${conflicts?`, giữ nguyên ${conflicts} kỳ mâu thuẫn`:''}.`);
  }catch(e){if(!quiet)this.say('Chưa tải được lịch sử máy chủ: '+(e.name==='AbortError'?'quá thời gian':e.message),true);}
  finally{this.busy=false;this.render();}
 },
 validReceipt(r){return r&&/^\d{7,10}$/.test(r.target_id)&&/^\d{7,10}$/.test(r.base_id)&&Number(r.target_id)===Number(r.base_id)+1&&Array.isArray(r.nums)&&r.nums.length===3&&r.nums.every(n=>Number.isInteger(n)&&n>=1&&n<=6)&&r.sum===r.nums.reduce((a,b)=>a+b,0)&&Number.isFinite(Date.parse(r.saved_at));},
 async pullReceipts({quiet=false}={}){
  if(this.busy||!navigator.onLine||!Lab10.persistent||!Lab10.clientId)return;
  this.busy=true;this.render();
  try{
   const data=await this.fetchJson('/api/receipts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_id:Lab10.clientId})});
   this.storage=data.storage||this.storage;
   const list=(data.receipts||[]).filter(r=>this.validReceipt(r));let added=0;
   await new Promise((resolve,reject)=>{const tx=Lab10.db.transaction('receipts','readwrite'),s=tx.objectStore('receipts');
    for(const r of list){const q=s.get(r.target_id);q.onsuccess=()=>{if(!q.result){s.add({target_id:r.target_id,base_id:r.base_id,nums:[...r.nums],sum:r.sum,saved_at:r.saved_at,source_checked_at:r.source_checked_at||null,source_url:r.source_url||null,fingerprint:String(r.fingerprint||'').slice(0,64),nonce:r.nonce,timing_status:'unverified',synced:true});added++;}}}
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Không lưu được gợi ý'));});
   await Lab10.read();Lab10.render();
   if(!quiet||added)this.say(`Máy chủ có ${list.length} gợi ý khóa của mã này; đã thêm ${added} gợi ý chưa có trên thiết bị.`);
  }catch(e){if(!quiet)this.say('Chưa đồng bộ được gợi ý: '+(e.name==='AbortError'?'quá thời gian':e.message),true);}
  finally{this.busy=false;this.render();}
 },
 async adopt(code){
  code=String(code||'').trim().toLowerCase().replace(/[^a-f0-9]/g,'');
  if(!/^[a-f0-9]{32}$/.test(code))return this.say('Mã đồng bộ gồm 32 ký tự 0–9, a–f. Sao chép từ thiết bị cũ.',true);
  if(code===Lab10.clientId)return this.say('Thiết bị này đang dùng mã đó.');
  if(!confirm('Dùng mã đồng bộ mới cho thiết bị này? Các gợi ý đã có trên thiết bị vẫn được giữ; gợi ý khóa sau này sẽ gắn với mã mới.'))return;
  await Lab10.setMeta('clientId',code);Lab10.clientId=code;this.render();
  await this.pullReceipts();
 },
 async copy(){
  try{await navigator.clipboard.writeText(Lab10.clientId);this.say('Đã sao chép mã đồng bộ. Giữ bí mật: ai có mã này đều xem được gợi ý khóa của bạn.');}
  catch{this.$('syncCode').hidden=false;this.$('syncCode').textContent=Lab10.clientId;this.say('Trình duyệt chặn sao chép; mã đang hiển thị để bạn tự chép.',true);}
 },
 render(){
  const st=this.$('syncStorage');if(!st)return;
  this.storage=Lab10.feed?.storage||this.storage;
  st.textContent=this.label(this.storage);
  for(const id of ['syncHistory','syncReceipts','syncAdopt'])this.$(id).disabled=this.busy||!Lab10.persistent||!navigator.onLine;
  this.$('syncHistory').textContent=this.busy?'Đang đồng bộ…':'⇣ Tải lịch sử từ máy chủ';
  const code=Lab10.clientId||'';this.$('syncMasked').textContent=code?code.slice(0,4)+'…'+code.slice(-4):'—';
 },
 // After a successful sync: fill local gaps once per session, quietly.
 async auto(){
  if(this.autoDone||!Lab10.persistent||!navigator.onLine)return;
  this.autoDone=true;
  const gaps=Lab10.gaps(current).count;
  if(current.length<500||gaps>0)await this.pullHistory({pages:3,quiet:true});
  await this.pullReceipts({quiet:true});
 },
 init(){
  this.$('syncHistory').onclick=()=>this.pullHistory();
  this.$('syncReceipts').onclick=()=>this.pullReceipts();
  this.$('syncCopy').onclick=()=>this.copy();
  this.$('syncAdopt').onclick=()=>this.adopt(this.$('syncInput').value).then(()=>{this.$('syncInput').value=''});
  this.render();
 }
};
