'use strict';
// Statistical randomness checks, exact small-sample inference, and leak-free walk-forward backtest.
// These tools evaluate recorded samples against a fair draw model — they never promise predictions.
const Stats={
 Z95: 1.959963984540054,

 // ---- special functions (IEEE-754 double, ~1e-14 accuracy) ---------------
 lnGamma(z){
  const g=7,c=[0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
  if(z<0.5)return Math.log(Math.PI/Math.sin(Math.PI*z))-this.lnGamma(1-z);
  z-=1;let x=c[0];for(let i=1;i<g+2;i++)x+=c[i]/(z+i);const t=z+g+0.5;return 0.5*Math.log(2*Math.PI)+(z+0.5)*Math.log(t)-t+Math.log(x);
 },
 // Regularized upper incomplete gamma Q(a,x).
 gammaQ(a,x){
  if(x<=0)return 1;if(a<=0)return 0;
  const gln=this.lnGamma(a);
  if(x<a+1){let sum=1/a,del=sum,ap=a;for(let n=0;n<500;n++){ap++;del*=x/ap;sum+=del;if(Math.abs(del)<Math.abs(sum)*1e-14)break;}return Math.max(0,Math.min(1,1-sum*Math.exp(-x+a*Math.log(x)-gln)));}
  let b=x+1-a,c=1/1e-300,d=1/b,h=d;
  for(let i=1;i<500;i++){const an=-i*(i-a);b+=2;d=an*d+b;if(Math.abs(d)<1e-300)d=1e-300;c=b+an/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const del=d*c;h*=del;if(Math.abs(del-1)<1e-14)break;}
  return Math.max(0,Math.min(1,Math.exp(-x+a*Math.log(x)-gln)*h));
 },
 // Regularized incomplete beta I_x(a,b) using Lentz continued fraction.
 _betacf(x,a,b){
  const fpmin=1e-300,qab=a+b,qap=a+1,qam=a-1;
  let c=1,d=1-qab*x/qap;if(Math.abs(d)<fpmin)d=fpmin;d=1/d;let h=d;
  for(let m=1;m<=500;m++){
   const m2=2*m;
   let aa=m*(b-m)*x/((qam+m2)*(a+m2));
   d=1+aa*d;if(Math.abs(d)<fpmin)d=fpmin;c=1+aa/c;if(Math.abs(c)<fpmin)c=fpmin;d=1/d;h*=d*c;
   aa=-(a+m)*(qab+m)*x/((a+m2)*(qap+m2));
   d=1+aa*d;if(Math.abs(d)<fpmin)d=fpmin;c=1+aa/c;if(Math.abs(c)<fpmin)c=fpmin;d=1/d;const del=d*c;h*=del;
   if(Math.abs(del-1)<1e-14)break;
  }
  return h;
 },
 regBeta(x,a,b){
  if(x<=0)return 0;if(x>=1)return 1;
  const bt=Math.exp(this.lnGamma(a+b)-this.lnGamma(a)-this.lnGamma(b)+a*Math.log(x)+b*Math.log(1-x));
  return x<(a+1)/(a+b+2)?bt*this._betacf(x,a,b)/a:1-bt*this._betacf(1-x,b,a)/b;
 },
 // Exact standard normal CDF and two-sided p-value via erfc(|z|/sqrt(2)) = Q(0.5, z^2/2).
 erfc(x){const q=this.gammaQ(0.5,x*x);return x<0?2-q:q;},
 normalCdf(z){if(!z)return 0.5;const q=this.gammaQ(0.5,z*z/2);return z>0?1-0.5*q:0.5*q;},
 twoSidedP(z){return z?this.gammaQ(0.5,z*z/2):1;},
 chiSquareP(stat,df){return df>0?this.gammaQ(df/2,stat/2):null;},

 // ---- exact small-sample confidence intervals -----------------------------
 // Clopper–Pearson exact (1-alpha) binomial CI, returned as percentages [lo, hi].
 clopperPearson(k,n,alpha=0.05){
  if(!n)return [null,null];
  const half=alpha/2;
  const bisect=(fn,target)=>{let lo=0,hi=1;for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(fn(mid)<target)lo=mid;else hi=mid;if(hi-lo<1e-13)break;}return (lo+hi)/2;};
  const low=k<=0?0:bisect(p=>this.regBeta(p,k,n-k+1),half);
  const high=k>=n?1:bisect(p=>this.regBeta(p,k+1,n-k),1-half);
  return [low*100,high*100];
 },
 // Two-sided Student-t critical value t_{df, 1-alpha/2} via regBeta inversion.
 tCrit(df,alpha=0.05){
  if(df<1)return this.Z95;
  const tail=t=>this.regBeta(df/(df+t*t),df/2,0.5);
  let lo=0,hi=2;while(tail(hi)>alpha)hi*=2;
  for(let i=0;i<90;i++){const mid=(lo+hi)/2;if(tail(mid)>alpha)lo=mid;else hi=mid;if(hi-lo<1e-12)break;}
  return (lo+hi)/2;
 },
 // Exact Student-t 95% CI for sample mean of numeric array `values`, clamped to [min, max].
 meanCI(values,min=-Infinity,max=Infinity,alpha=0.05){
  const n=values.length;if(n<2)return [null,null];
  const mean=values.reduce((s,v)=>s+v,0)/n;
  const sd=Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(n-1));
  const half=this.tCrit(n-1,alpha)*sd/Math.sqrt(n);
  return [Math.max(min,mean-half),Math.min(max,mean+half)];
 },

 // ---- randomness tests ----------------------------------------------------
 // Pearson goodness of fit. Adjacent bins are merged until every expected count >= minExpected.
 chiSquare(observed,probs,minExpected=5){
  const n=observed.reduce((a,b)=>a+b,0);
  if(!n)return {n:0,stat:null,df:0,p:null,ok:false,reason:'Chưa có dữ liệu'};
  const bins=[];let o=0,p=0;
  for(let i=0;i<observed.length;i++){o+=observed[i];p+=probs[i];if(p*n>=minExpected){bins.push([o,p]);o=0;p=0;}}
  if(p>0){if(bins.length){bins[bins.length-1][0]+=o;bins[bins.length-1][1]+=p;}else bins.push([o,p]);}
  if(bins.length<2)return {n,stat:null,df:0,p:null,ok:false,reason:'Mẫu quá nhỏ (cần tần số kỳ vọng ≥ '+minExpected+' ở ít nhất 2 nhóm)'};
  const stat=bins.reduce((s,[obs,pr])=>s+Math.pow(obs-n*pr,2)/(n*pr),0),df=bins.length-1;
  return {n,stat,df,p:this.chiSquareP(stat,df),ok:true,bins:bins.length,merged:bins.length<observed.length};
 },
 // Wald–Wolfowitz runs test with continuity correction (±0.5) on a boolean sequence (time order).
 runs(seq){
  const n=seq.length,n1=seq.filter(Boolean).length,n2=n-n1;
  if(n<20||!n1||!n2)return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 20 kỳ có cả hai nhóm'};
  let r=1;for(let i=1;i<n;i++)if(seq[i]!==seq[i-1])r++;
  const mu=2*n1*n2/n+1,v=2*n1*n2*(2*n1*n2-n)/(n*n*(n-1));
  const diff=r-mu,adiff=Math.abs(diff),z=adiff>0.5?Math.sign(diff)*(adiff-0.5)/Math.sqrt(v):0;
  return {n,stat:z,runs:r,expected:mu,p:this.twoSidedP(z),ok:true,corrected:true};
 },
 // Lag-1 autocorrelation of a numeric series; z ≈ r·√n under independence.
 autocorr(x){
  const n=x.length;if(n<30)return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 30 kỳ liên tiếp'};
  const m=x.reduce((a,b)=>a+b,0)/n;let num=0,den=0;
  for(let i=0;i<n;i++){den+=(x[i]-m)**2;if(i)num+=(x[i]-m)*(x[i-1]-m);}
  if(!den)return {n,stat:null,p:null,ok:false,reason:'Chuỗi không đổi'};
  const r=num/den,z=r*Math.sqrt(n);return {n,stat:r,z,p:this.twoSidedP(z),ok:true};
 },

 // ---- exact Bingo18 helpers & walk-forward backtest -----------------------
 sumProbs(){const w=Array(19).fill(0);for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++)w[a+b+c]++;return w.slice(3).map(v=>v/216);},
 contiguous(rows){return rows.every((r,i)=>i===0||Number(rows[i-1].id)-Number(r.id)===1);},
 matchCount(pred,actual){const a=Array(7).fill(0),b=Array(7).fill(0);pred.forEach(n=>a[n]++);actual.forEach(n=>b[n]++);return a.reduce((s,v,i)=>s+Math.min(v,b[i]),0);},
 exactExpect(triple){
  if(!this._expCache)this._expCache=new Map();
  const key=[...triple].sort((a,b)=>a-b).join(',');
  if(this._expCache.has(key))return this._expCache.get(key);
  const sum=triple[0]+triple[1]+triple[2];
  let hitSum=0,hitCombo=0,totMatch=0;
  for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++){
   if(a+b+c===sum)hitSum++;
   const m=this.matchCount(triple,[a,b,c]);totMatch+=m;if(m===3)hitCombo++;
  }
  const out={sum:hitSum/216*100,combo:hitCombo/216*100,match:totMatch/216};
  this._expCache.set(key,out);return out;
 },
 // Strictly leak-free walk-forward backtest: predicts draw i using ONLY draws in [i-window, i-1].
 backtest(rows,window=30){
  const chrono=[...rows].sort((a,b)=>Number(a.id)-Number(b.id));
  if(chrono.length<=window)return {n:0,window,strategies:[]};
  const topFaces=(hist,asc)=>{
   const cnt=Array(6).fill(0);for(const r of hist)for(const v of r.nums)cnt[v-1]++;
   return cnt.map((c,i)=>({f:i+1,c})).sort((a,b)=>(asc?a.c-b.c:b.c-a.c)||a.f-b.f).slice(0,3).map(x=>x.f);
  };
  const defs=[
   {id:'mode10',name:'Cố định tổng 10 (bộ 2–3–5)',hint:'Chọn cố định tổ hợp có xác suất cao nhất theo lý thuyết.',pick:()=>[2,3,5]},
   {id:'hot',name:'Số nóng (3 mặt về nhiều nhất)',hint:`3 mặt xuất hiện nhiều nhất trong ${window} kỳ ngay trước đó.`,pick:hist=>topFaces(hist,false)},
   {id:'cold',name:'Số lạnh / gan (3 mặt ít về nhất)',hint:`3 mặt xuất hiện ít nhất trong ${window} kỳ ngay trước đó.`,pick:hist=>topFaces(hist,true)},
   {id:'repeat',name:'Lặp lại kỳ liền trước',hint:'Dùng lại đúng 3 số của kỳ ngay trước đó.',pick:hist=>[...hist[hist.length-1].nums]}
  ];
  const strategies=defs.map(d=>{
   let sumHits=0,comboHits=0,eSum=0,eCombo=0,eMatch=0;const matches=[];
   for(let i=window;i<chrono.length;i++){
    const hist=chrono.slice(i-window,i),pred=d.pick(hist),actual=chrono[i];
    const pSum=pred[0]+pred[1]+pred[2],m=this.matchCount(pred,actual.nums);
    if(pSum===actual.sum)sumHits++;
    if(m===3)comboHits++;
    matches.push(m);
    const e=this.exactExpect(pred);eSum+=e.sum;eCombo+=e.combo;eMatch+=e.match;
   }
   const n=matches.length,mean=matches.reduce((s,v)=>s+v,0)/n;
   const pSum=sumHits/n*100,pCombo=comboHits/n*100;
   const ciSum=this.clopperPearson(sumHits,n),ciCombo=this.clopperPearson(comboHits,n),ciMatch=this.meanCI(matches,0,3);
   const expSum=eSum/n,expCombo=eCombo/n,expMatch=eMatch/n;
   const diff=ciSum[0]>expSum||ciSum[1]<expSum||ciCombo[0]>expCombo||ciCombo[1]<expCombo||ciMatch[0]>expMatch||ciMatch[1]<expMatch;
   return {id:d.id,name:d.name,hint:d.hint,n,pSum,pCombo,mean,ciSum,ciCombo,ciMatch,expSum,expCombo,expMatch,outsideCI:diff};
  });
  return {n:chrono.length-window,window,strategies};
 },

 // ---- Bingo18 & XSMT batteries --------------------------------------------
 bingo(rows){
  const n=rows.length,chrono=[...rows].reverse(),contiguous=this.contiguous(rows),out=[];
  const faces=Array(6).fill(0);for(const r of rows)for(const v of r.nums)faces[v-1]++;
  out.push({name:'Tần suất số 1–6 (tất cả vị trí)',kind:'Khi-bình phương',hint:'Mỗi số có xác suất 1/6 ở mỗi vị trí; kiểm tra '+3*n+' lượt số.',...this.chiSquare(faces,Array(6).fill(1/6))});
  for(let pos=0;pos<3;pos++){const c=Array(6).fill(0);for(const r of rows)c[r.nums[pos]-1]++;
   out.push({name:'Tần suất số 1–6 · vị trí '+(pos+1),kind:'Khi-bình phương',hint:'Phát hiện thiết bị lệch ở một vị trí bóng.',...this.chiSquare(c,Array(6).fill(1/6))});}
  const sums=Array(16).fill(0);for(const r of rows)sums[r.sum-3]++;
  out.push({name:'Phân phối tổng 3–18',kind:'Khi-bình phương',hint:'So với 216 bộ có thứ tự; nhóm đuôi được gộp khi kỳ vọng < 5.',...this.chiSquare(sums,this.sumProbs())});
  const groups=[0,0,0];for(const r of rows)groups[r.sum<=9?0:r.sum<=11?1:2]++;
  out.push({name:'Nhỏ / Hòa / Lớn',kind:'Khi-bình phương',hint:'Kỳ vọng 37,5% / 25% / 37,5%.',...this.chiSquare(groups,[81/216,54/216,81/216])});
  const note=contiguous?'':' Mẫu thiếu mã kỳ nên chưa tính.';
  const r1=contiguous?this.runs(chrono.map(r=>r.sum>=11)):{n,ok:false,reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Chuỗi tổng ≥ 11 / ≤ 10 (runs test)',kind:'Wald–Wolfowitz (±0,5)',hint:'Kiểm tra có “cầu” bất thường: quá ít hoặc quá nhiều lần đổi nhóm.'+note,...r1});
  const r2=contiguous?this.autocorr(chrono.map(r=>r.sum)):{n,ok:false,reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Tương quan tổng kỳ trước → kỳ sau',kind:'Tự tương quan bậc 1',hint:'Gần 0 nghĩa là tổng kỳ trước không giúp đoán tổng kỳ sau.'+note,...r2});
  return {n,contiguous,tests:out};
 },
 xsmt(rows){
  const out=[],digits=(get)=>{const c=Array(10).fill(0);for(const r of rows)c[get(r)]++;return c;};
  const uni10=Array(10).fill(0.1);
  out.push({name:'Giải Tám · hàng chục',kind:'Khi-bình phương',...this.chiSquare(digits(r=>Math.floor(+r.eighth/10)),uni10)});
  out.push({name:'Giải Tám · hàng đơn vị',kind:'Khi-bình phương',...this.chiSquare(digits(r=>+r.eighth%10),uni10)});
  out.push({name:'ĐB · hàng chục 2 số cuối',kind:'Khi-bình phương',...this.chiSquare(digits(r=>Math.floor(+r.tail/10)),uni10)});
  out.push({name:'ĐB · hàng đơn vị',kind:'Khi-bình phương',...this.chiSquare(digits(r=>+r.tail%10),uni10)});
  const tails=Array(100).fill(0);for(const r of rows)tails[+r.tail]++;
  const full=rows.length>=500?this.chiSquare(tails,Array(100).fill(0.01)):{n:rows.length,ok:false,reason:'Cần ≥ 500 kỳ để mỗi cặp 00–99 có kỳ vọng ≥ 5'};
  out.push({name:'Cặp 00–99 hai số cuối ĐB',kind:'Khi-bình phương',...full});
  return {n:rows.length,tests:out};
 },

 // ---- rendering -----------------------------------------------------------
 fmt(v,d=3){return v==null||!Number.isFinite(v)?'—':v.toFixed(d).replace('.',',');},
 fmtP(p){if(p==null)return '—';if(p<0.0001)return '< 0,0001';return p.toFixed(4).replace('.',',');},
 fmtCI(ci,unit='%'){return ci&&ci[0]!=null?`${this.fmt(ci[0],2)} – ${this.fmt(ci[1],2)}${unit}`:'—';},
 verdict(t,alpha){
  if(!t.ok)return {cls:'muted',text:t.reason||'Chưa tính được'};
  if(t.p<alpha)return {cls:'status-warn',text:'Có dấu hiệu lệch — kiểm tra dữ liệu/nguồn'};
  return {cls:'status-ok',text:'Không phát hiện sai lệch'};
 },
 table(result,alpha=0.05){
  const k=result.tests.filter(t=>t.ok).length||1,adj=alpha/k;
  const rows=result.tests.map(t=>{const v=this.verdict(t,adj),stat=t.kind.startsWith('Tự')?this.fmt(t.stat,3):this.fmt(t.stat,2);
   return `<tr><td><b>${esc(t.name)}</b><small style="display:block">${esc(t.kind)}${t.hint?' · '+esc(t.hint):''}</small></td><td>${t.n??'—'}</td><td>${stat}${t.df?`<small style="display:block">df = ${t.df}</small>`:''}</td><td>${this.fmtP(t.p)}</td><td class="${v.cls}">${esc(v.text)}</td></tr>`;}).join('');
  return {html:rows,k,adj};
 },
 renderBingo(rows){
  const box=document.getElementById('testRows');if(!box)return;
  const limit=document.getElementById('testLimit').value,data=limit==='all'?rows:rows.slice(0,Number(limit));
  const result=this.bingo(data),t=this.table(result);
  box.innerHTML=t.html||'<tr><td colspan="5">Chưa có dữ liệu.</td></tr>';
  const warn=result.n<100?' Mẫu dưới 100 kỳ: kiểm định có lực yếu, “không phát hiện” chưa có nghĩa là chắc chắn công bằng.':'';
  document.getElementById('testMeta').textContent=`Mẫu: ${result.n} kỳ${result.n?` (#${data[data.length-1].id} → #${data[0].id})`:''}${result.contiguous?'':' · có mã kỳ bị thiếu'}. Đã chạy ${t.k} kiểm định; dùng ngưỡng Bonferroni α = 0,05 / ${t.k} ≈ ${this.fmt(t.adj,4)} để tránh “báo động giả” khi kiểm định nhiều lần.${warn}`;
  this.renderBacktest(data);
 },
 renderBacktest(rows){
  const box=document.getElementById('backtestRows'),meta=document.getElementById('backtestMeta');if(!box||!meta)return;
  const w=Number(document.getElementById('backtestWindow')?.value||30);
  const bt=this.backtest(rows,w);
  if(!bt.n){
   meta.textContent=`Cần nhiều hơn ${w} kỳ trong mẫu để chạy backtest walk-forward (hiện có ${rows.length} kỳ).`;
   box.innerHTML='<tr><td colspan="5">Chưa đủ kỳ để backtest.</td></tr>';return;
  }
  meta.textContent=`Đã kiểm tra ${bt.n} kỳ (dùng cửa sổ ${bt.window} kỳ ngay trước mỗi kỳ được đoán — không rò rỉ dữ liệu tương lai). Khoảng tin cậy 95% dùng Clopper–Pearson chính xác (tỉ lệ) và Student-t (số trùng). Kỳ vọng lý thuyết được tính riêng cho đúng bộ số từng chiến lược chọn trên 216 khả năng công bằng.`;
  box.innerHTML=bt.strategies.map(s=>`<tr><td><b>${esc(s.name)}</b><small style="display:block">${esc(s.hint)}</small></td>`
   +`<td><b>${this.fmt(s.pSum,2)}%</b><small style="display:block">LT: ${this.fmt(s.expSum,2)}%</small><small style="display:block">${this.fmtCI(s.ciSum)}</small></td>`
   +`<td><b>${this.fmt(s.pCombo,2)}%</b><small style="display:block">LT: ${this.fmt(s.expCombo,2)}%</small><small style="display:block">${this.fmtCI(s.ciCombo)}</small></td>`
   +`<td><b>${this.fmt(s.mean,2)}</b><small style="display:block">LT: ${this.fmt(s.expMatch,2)}</small><small style="display:block">${this.fmtCI(s.ciMatch,'')}</small></td>`
   +`<td class="${s.outsideCI?'status-warn':'status-ok'}">${s.outsideCI?'Ngoài khoảng 95% — kiểm tra mẫu/cỡ mẫu':'Trong khoảng ngẫu nhiên'}</td></tr>`).join('');
 },
 renderXsmt(rows){
  const box=document.getElementById('xsmtTests');if(!box)return;
  const result=this.xsmt(rows),t=this.table(result);
  box.innerHTML=t.html;
  document.getElementById('xsmtTestMeta').textContent=`${result.n} kỳ của đài đang chọn · ngưỡng Bonferroni α ≈ ${this.fmt(t.adj,4)}. ${result.n<50?'Mẫu nhỏ, kiểm định có lực yếu.':''}`;
 }
};
if(typeof module!=='undefined')module.exports=Stats;
