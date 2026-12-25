'use strict';
// Exact probability, payout (EV/RTP/variance), discrete-convolution risk DP,
// order-statistic distributions, and geometric-gap/Bayesian diagnostics for Vietlott Bingo18.
const BingoMath={
 TICKET: 10000,
 SUM_PAYOUT: {
  3:1200000, 4:400000, 5:200000, 6:120000, 7:80000, 8:55000, 9:47000, 10:44000,
  11:44000, 12:47000, 13:55000, 14:80000, 15:120000, 16:200000, 17:400000, 18:1200000
 },
 SINGLE_PAYOUT: [0, 12000, 20000, 30000],
 PAIR_PAYOUT: 75000,
 TRIPLE_EXACT_PAYOUT: 1200000,
 TRIPLE_ANY_PAYOUT: 200000,
 GROUP_PAYOUT: {small:15000, draw:20000, big:15000},

 // ---- exact combinatorics on Omega = {1..6}^3 (216 ordered triples) -------
 sumWays(){
  if(this._sumWays)return this._sumWays;
  const w={};for(let s=3;s<=18;s++)w[s]=0;
  for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++)w[a+b+c]++;
  this._sumWays=w;return w;
 },
 // Exact distribution of order statistics X_(1) <= X_(2) <= X_(3) from 3 fair dice.
 orderStatProbs(){
  if(this._ord)return this._ord;
  const c=[[0,0,0,0,0,0],[0,0,0,0,0,0],[0,0,0,0,0,0]];
  for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let d=1;d<=6;d++){
   const s=[a,b,d].sort((x,y)=>x-y);
   c[0][s[0]-1]++;c[1][s[1]-1]++;c[2][s[2]-1]++;
  }
  this._ord={min:c[0].map(v=>v/216),mid:c[1].map(v=>v/216),max:c[2].map(v=>v/216)};
  return this._ord;
 },
 // Exact probabilities of distinct-count patterns: 3 distinct (120), pair (90), triple (6).
 patternProbs(){return {distinct:120/216,pair:90/216,triple:6/216};},
 // Detect whether recorded triples are sorted non-decreasing (as published on new vietlott.vn pages).
 isSortedOrder(rows){
  if(!rows||rows.length<20)return false;
  return rows.every(r=>r.nums[0]<=r.nums[1]&&r.nums[1]<=r.nums[2]);
 },
 // Theoretical Shannon entropy (bits) of sums, groups, and unordered 56 multisets.
 theoreticalEntropy(){
  if(this._ent)return this._ent;
  const H=ps=>-ps.reduce((s,p)=>p>0?s+p*Math.log2(p):s,0);
  const w=this.sumWays();
  const sumH=H(Object.values(w).map(v=>v/216));
  const groupH=H([81/216,54/216,81/216]);
  const mult=new Map();
  for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++){
   const k=[a,b,c].sort((x,y)=>x-y).join(',');mult.set(k,(mult.get(k)||0)+1);
  }
  const comboH=H(Array.from(mult.values(),v=>v/216));
  this._ent={sum:sumH,group:groupH,combo:comboH,ordered:Math.log2(216)};
  return this._ent;
 },

 // ---- exact market catalog (all 5 official Vietlott Bingo18 bet types) ----
 _summarize(def){
  const T=this.TICKET;
  let ev=0,ev2=0,hitWays=0,maxPayout=0;
  for(const o of def.outcomes){
   const p=o.ways/216;
   ev+=o.payout*p;ev2+=o.payout*o.payout*p;
   if(o.payout>0){hitWays+=o.ways;if(o.payout>maxPayout)maxPayout=o.payout;}
  }
  const sd=Math.sqrt(Math.max(0,ev2-ev*ev)),rtp=ev/T*100;
  return {...def,hitWays,hitProb:hitWays/216,ev,rtp,houseEdge:100-rtp,sd,maxPayout};
 },
 // Representative list of distinct markets (for EV/RTP overview and risk calculator).
 summaryMarkets(){
  if(this._sumMkts)return this._sumMkts;
  const w=this.sumWays(),list=[
   {id:'single',group:'1 số',name:'Trùng 1 số (chọn 1 số 1–6)',rule:'1 lần: 12k · 2 lần: 20k · 3 lần: 30k',
    outcomes:[{payout:0,ways:125},{payout:12000,ways:75},{payout:20000,ways:15},{payout:30000,ways:1}]},
   {id:'small_big',group:'Lớn/Hòa/Nhỏ',name:'Nhỏ (3–9) hoặc Lớn (12–18)',rule:'Tổng 3–9 hoặc 12–18: 15.000đ',
    outcomes:[{payout:0,ways:135},{payout:15000,ways:81}]},
   {id:'draw',group:'Lớn/Hòa/Nhỏ',name:'Hòa (tổng 10 hoặc 11)',rule:'Tổng 10 hoặc 11: 20.000đ',
    outcomes:[{payout:0,ways:162},{payout:20000,ways:54}]},
   {id:'pair',group:'Trùng 2 số',name:'2 số trùng nhau (chọn đôi 1–6)',rule:'Có ít nhất 2 số giống nhau: 75.000đ',
    outcomes:[{payout:0,ways:200},{payout:75000,ways:16}]},
   {id:'triple_any',group:'Trùng 3 số',name:'Ba số trùng nhau bất kỳ (Tam hoa)',rule:'Ra 111, 222, ..., hoặc 666: 200.000đ',
    outcomes:[{payout:0,ways:210},{payout:200000,ways:6}]},
   {id:'triple_exact',group:'Trùng 3 số',name:'3 số trùng nhau cụ thể (vd 6–6–6)',rule:'Ra đúng bộ ba đã chọn: 1.200.000đ',
    outcomes:[{payout:0,ways:215},{payout:1200000,ways:1}]},
  ];
  for(const s of [10,9,8,7,6,5,4,3]){
   const pairLabel=s===10?'Tổng 10 hoặc 11':`Tổng ${s} hoặc ${21-s}`;
   const pay=this.SUM_PAYOUT[s];
   list.push({id:'sum_'+s,group:'Cộng tổng',name:pairLabel,rule:`Thưởng ${pay.toLocaleString('vi-VN')}đ`,
    outcomes:[{payout:0,ways:216-w[s]},{payout:pay,ways:w[s]}]});
  }
  this._sumMkts=list.map(d=>this._summarize(d));
  return this._sumMkts;
 },

 // ---- exact N-ticket session P&L distribution via discrete convolution DP -
 _convolve(a,b){
  const out=new Float64Array(a.length+b.length-1);
  for(let i=0;i<a.length;i++){
   const ai=a[i];if(ai===0)continue;
   for(let j=0;j<b.length;j++)out[i+j]+=ai*b[j];
  }
  return out;
 },
 _powDist(base,n){
  let res=new Float64Array([1]),p=base,k=n;
  while(k>0){
   if(k&1)res=this._convolve(res,p);
   k>>=1;
   if(k>0)p=this._convolve(p,p);
  }
  return res;
 },
 // Exact distribution of total payout across `n` independent 10,000 VND tickets (1 <= n <= 500).
 sessionRisk(marketId,nTickets){
  const m=this.summaryMarkets().find(x=>x.id===marketId)||this.summaryMarkets()[0];
  const n=Math.max(1,Math.min(500,Math.floor(Number(nTickets)||1)));
  const stake=n*this.TICKET;
  const nonZero=m.outcomes.filter(o=>o.payout>0);
  let pProfit=0,pBreakEven=0,pZero=Math.pow(1-m.hitProb,n);
  let q10=0,q50=0,q90=0;
  if(nonZero.length===1){
   // Exact Binomial(n, p) — O(n) memory and exact up to n = 500+.
   const pay=nonZero[0].payout,p=nonZero[0].ways/216,q=1-p;
   const probs=new Float64Array(n+1);
   // Compute in log-space for numerical stability across any p and n.
   const lnFact=new Float64Array(n+1);
   for(let i=1;i<=n;i++)lnFact[i]=lnFact[i-1]+Math.log(i);
   const lnP=Math.log(p),lnQ=Math.log(q);
   let norm=0;
   for(let k=0;k<=n;k++){
    const lp=lnFact[n]-lnFact[k]-lnFact[n-k]+k*lnP+(n-k)*lnQ;
    probs[k]=Math.exp(lp);norm+=probs[k];
   }
   pZero=probs[0]/norm;
   let cdf=0,f10=false,f50=false,f90=false;
   for(let k=0;k<=n;k++){
    const pr=probs[k]/norm,ret=k*pay,net=ret-stake;
    if(ret>stake)pProfit+=pr;
    if(ret>=stake)pBreakEven+=pr;
    cdf+=pr;
    if(!f10&&cdf>=0.1){q10=net;f10=true;}
    if(!f50&&cdf>=0.5){q50=net;f50=true;}
    if(!f90&&cdf>=0.9){q90=net;f90=true;}
   }
  }else{
   // Multi-tier payout (Single number: 0, 12k, 20k, 30k -> GCD = 2,000 VND).
   const unit=2000,maxU=Math.max(...m.outcomes.map(o=>o.payout/unit));
   const base=new Float64Array(maxU+1);
   for(const o of m.outcomes)base[o.payout/unit]+=o.ways/216;
   const dist=this._powDist(base,n);
   pZero=dist[0];
   let cdf=0,f10=false,f50=false,f90=false;
   for(let u=0;u<dist.length;u++){
    const pr=dist[u];if(!pr)continue;
    const ret=u*unit,net=ret-stake;
    if(ret>stake)pProfit+=pr;
    if(ret>=stake)pBreakEven+=pr;
    cdf+=pr;
    if(!f10&&cdf>=0.1){q10=net;f10=true;}
    if(!f50&&cdf>=0.5){q50=net;f50=true;}
    if(!f90&&cdf>=0.9){q90=net;f90=true;}
   }
  }
  const evReturn=m.ev*n,evProfit=evReturn-stake,sd=m.sd*Math.sqrt(n);
  return {market:m,n,stake,evReturn,evProfit,rtp:m.rtp,sd,pProfit:pProfit*100,pBreakEven:pBreakEven*100,pZero:pZero*100,q10,q50,q90};
 },

 // ---- empirical Geometric-Gap & Bayesian diagnostics across all bet doors -
 _doors(category){
  const w=this.sumWays();
  if(category==='groups')return [
   {label:'Nhỏ (3–9)',p0:81/216,theoRtp:56.25,payout:r=>r.sum<=9?15000:0},
   {label:'Hòa (10–11)',p0:54/216,theoRtp:50.00,payout:r=>r.sum===10||r.sum===11?20000:0},
   {label:'Lớn (12–18)',p0:81/216,theoRtp:56.25,payout:r=>r.sum>=12?15000:0}
  ];
  if(category==='faces')return [1,2,3,4,5,6].map(f=>({
   label:`Số ${f} (có mặt ≥ 1 lần)`,p0:91/216,theoRtp:1230/216*10,
   payout:r=>this.SINGLE_PAYOUT[r.nums.filter(x=>x===f).length]
  }));
  if(category==='pairs')return [1,2,3,4,5,6].map(f=>({
   label:`Đôi ${f}${f} (≥ 2 số ${f})`,p0:16/216,theoRtp:1200/216*10,
   payout:r=>r.nums.filter(x=>x===f).length>=2?this.PAIR_PAYOUT:0
  }));
  if(category==='triples')return [
   {label:'Tam hoa bất kỳ',p0:6/216,theoRtp:1200/216*10,payout:r=>r.nums[0]===r.nums[1]&&r.nums[1]===r.nums[2]?this.TRIPLE_ANY_PAYOUT:0},
   ...[1,2,3,4,5,6].map(f=>({
    label:`Tam hoa ${f}–${f}–${f}`,p0:1/216,theoRtp:1200/216*10,
    payout:r=>r.nums.every(x=>x===f)?this.TRIPLE_EXACT_PAYOUT:0
   }))
  ];
  // Default: 16 sum doors 3..18
  return Array.from({length:16},(_,i)=>i+3).map(s=>({
   label:`Tổng ${s}`,p0:w[s]/216,theoRtp:w[s]*this.SUM_PAYOUT[s]/216/100,
   payout:r=>r.sum===s?this.SUM_PAYOUT[s]:0
  }));
 },
 marketDiagnostics(rows,category='sums',alpha0=50){
  const n=rows.length,contiguous=rows.every((r,i)=>i===0||Number(rows[i-1].id)-Number(r.id)===1);
  return {n,contiguous,alpha0,items:this._doors(category).map(d=>{
   let hits=0,ret=0,firstIdx=-1;
   for(let i=0;i<n;i++){
    const pay=d.payout(rows[i]);
    if(pay>0){hits++;ret+=pay;if(firstIdx===-1)firstIdx=i;}
   }
   const obs=n?hits/n:null;
   // Beta(alpha0*p0, alpha0*(1-p0)) conjugate posterior mean -> shrinks small samples smoothly toward p0.
   const bayes=(hits+alpha0*d.p0)/(n+alpha0);
   const z=n?(hits-n*d.p0)/Math.sqrt(n*d.p0*(1-d.p0)):null;
   const gap=contiguous?(firstIdx===-1?n:firstIdx):null;
   const gapCensored=contiguous&&firstIdx===-1;
   const gapTailP=gap!=null?Math.pow(1-d.p0,gap):null;
   const ci=typeof Stats!=='undefined'&&Stats.clopperPearson?Stats.clopperPearson(hits,n):[null,null];
   const obsRtp=n?ret/(n*this.TICKET)*100:null;
   return {label:d.label,hits,n,p0:d.p0,obs,bayes,z,ci,gap,gapCensored,expectedGap:1/d.p0,gapTailP,obsRtp,theoRtp:d.theoRtp};
  })};
 },

 // ---- DOM rendering helpers -----------------------------------------------
 fmtVnd(v){return Math.round(v).toLocaleString('vi-VN')+'đ';},
 fmtPct(v,d=2){return v==null||!Number.isFinite(v)?'—':v.toFixed(d).replace('.',',')+'%';},
 renderMarkets(){
  const tb=document.getElementById('marketRows');if(!tb)return;
  tb.innerHTML=this.summaryMarkets().map(m=>`<tr><td><b>${esc(m.name)}</b><small style="display:block">${esc(m.group)} · ${esc(m.rule)}</small></td>`
   +`<td>${this.fmtPct(m.hitProb*100)}<small style="display:block">${m.hitWays}/216</small></td>`
   +`<td>${this.fmtVnd(m.ev)}</td>`
   +`<td class="${m.rtp>=56?'status-ok':m.rtp<=51?'status-warn':''}"><b>${this.fmtPct(m.rtp)}</b></td>`
   +`<td>${this.fmtPct(m.houseEdge)}</td><td>${this.fmtVnd(m.sd)}</td></tr>`).join('');
  const sel=document.getElementById('riskMarket');
  if(sel&&!sel.options.length){
   sel.innerHTML=this.summaryMarkets().map(m=>`<option value="${m.id}">${esc(m.name)} (RTP ${this.fmtPct(m.rtp)})</option>`).join('');
  }
  this.renderRisk();
 },
 renderRisk(){
  const box=document.getElementById('riskOutput'),sel=document.getElementById('riskMarket'),inp=document.getElementById('riskCount');
  if(!box||!sel||!inp)return;
  const r=this.sessionRisk(sel.value,Number(inp.value)||30);
  const sign=v=>(v>0?'+':'')+this.fmtVnd(v);
  box.innerHTML=`<div class="three">`
   +`<div class="box"><small>Tổng vốn (${r.n} vé)</small><b>${this.fmtVnd(r.stake)}</b><small>Kỳ vọng thu về: ${this.fmtVnd(r.evReturn)}</small></div>`
   +`<div class="box"><small>Lãi/lỗ kỳ vọng</small><b class="status-warn">${sign(r.evProfit)}</b><small>Độ lệch chuẩn: ±${this.fmtVnd(r.sd)}</small></div>`
   +`<div class="box"><small>Xác suất có lãi (&gt; 0đ)</small><b class="${r.pProfit<10?'status-warn':''}">${this.fmtPct(r.pProfit)}</b><small>Hòa vốn trở lên: ${this.fmtPct(r.pBreakEven)} · Mất trắng: ${this.fmtPct(r.pZero)}</small></div>`
   +`</div><p class="subtle" style="margin-top:8px">Phân vị lãi/lỗ chính xác sau ${r.n} vé (quy hoạch động tích chập rời rạc): 10% xấu nhất ≤ <b>${sign(r.q10)}</b> · Trung vị (50%): <b>${sign(r.q50)}</b> · 10% may mắn nhất ≥ <b>${sign(r.q90)}</b>. Khi tăng số vé N, xác suất có lãi hội tụ về 0% do kỳ vọng mỗi vé luôn âm (RTP ${this.fmtPct(r.rtp)}).</p>`;
 },
 renderDiagnostics(rows){
  const tb=document.getElementById('diagRows'),meta=document.getElementById('diagMeta'),sel=document.getElementById('diagCategory');
  if(!tb||!sel)return;
  const d=this.marketDiagnostics(rows,sel.value,50);
  if(meta)meta.textContent=`Mẫu ${d.n} kỳ${d.contiguous?' (liên tiếp)':' (thiếu mã kỳ — không tính gan)'}. Ước lượng Bayes hậu nghiệm dùng tiên nghiệm α₀ = ${d.alpha0} quanh xác suất lý thuyết p₀. Xác suất đuôi hình học P(gan ≥ g) = (1 − p₀)^g chỉ đo độ hiếm của chuỗi gan đã xảy ra; theo tính vô nhớ, xác suất kỳ tới vẫn đúng bằng p₀.`;
  tb.innerHTML=d.items.map(it=>{
   const zStr=it.z==null?'—':(it.z>=0?'+':'')+it.z.toFixed(2).replace('.',',');
   const gapStr=it.gap==null?'—':(it.gapCensored?'≥ ':'')+it.gap+' kỳ';
   const tailStr=it.gapTailP==null?'—':(it.gapTailP<0.0001?'< 0,01%':this.fmtPct(it.gapTailP*100));
   const zCls=it.z!=null&&Math.abs(it.z)>=2.5?'status-warn':'';
   return `<tr><td><b>${esc(it.label)}</b><small style="display:block">Lý thuyết: ${this.fmtPct(it.p0*100)} · TB ${it.expectedGap.toFixed(1).replace('.',',')} kỳ/lần</small></td>`
    +`<td>${it.hits}/${it.n}<small style="display:block">${this.fmtPct(it.obs!=null?it.obs*100:null)}</small></td>`
    +`<td>${this.fmtPct(it.bayes*100)}<small style="display:block" class="${zCls}">Z = ${zStr}</small></td>`
    +`<td>${gapStr}<small style="display:block">P(gan ≥ g): ${tailStr}</small></td>`
    +`<td>${this.fmtPct(it.obsRtp)}<small style="display:block">LT: ${this.fmtPct(it.theoRtp)}</small></td></tr>`;
  }).join('')||'<tr><td colspan="5">Chưa có dữ liệu.</td></tr>';
 }
};
if(typeof module!=='undefined')module.exports=BingoMath;
