'use strict';
// Statistical randomness checks. Pure functions + small render helpers.
// These tests ask "does the recorded sample look like a fair draw?" — they never
// produce a prediction. A small p-value usually means data problems or chance.
const Stats={
 // ---- special functions ---------------------------------------------------
 lnGamma(z){const g=7,c=[0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
  if(z<0.5)return Math.log(Math.PI/Math.sin(Math.PI*z))-this.lnGamma(1-z);
  z-=1;let x=c[0];for(let i=1;i<g+2;i++)x+=c[i]/(z+i);const t=z+g+0.5;return 0.5*Math.log(2*Math.PI)+(z+0.5)*Math.log(t)-t+Math.log(x);},
 // Regularized upper incomplete gamma Q(a,x).
 gammaQ(a,x){
  if(x<=0)return 1;if(a<=0)return 0;
  const gln=this.lnGamma(a);
  if(x<a+1){let sum=1/a,del=sum,ap=a;for(let n=0;n<500;n++){ap++;del*=x/ap;sum+=del;if(Math.abs(del)<Math.abs(sum)*1e-14)break;}return Math.max(0,Math.min(1,1-sum*Math.exp(-x+a*Math.log(x)-gln)));}
  let b=x+1-a,c=1/1e-300,d=1/b,h=d;
  for(let i=1;i<500;i++){const an=-i*(i-a);b+=2;d=an*d+b;if(Math.abs(d)<1e-300)d=1e-300;c=b+an/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const del=d*c;h*=del;if(Math.abs(del-1)<1e-14)break;}
  return Math.max(0,Math.min(1,Math.exp(-x+a*Math.log(x)-gln)*h));
 },
 chiSquareP(stat,df){return df>0?this.gammaQ(df/2,stat/2):null;},
 normalCdf(z){// Abramowitz–Stegun 7.1.26 via erf
  const t=1/(1+0.3275911*Math.abs(z)/Math.SQRT2),y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-z*z/2);
  return z>=0?(1+y)/2:(1-y)/2;},
 twoSidedP(z){if(!z)return 1;return 2*(1-this.normalCdf(Math.abs(z)));},

 // ---- tests ---------------------------------------------------------------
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
 // Wald–Wolfowitz runs test on a boolean sequence (in time order).
 runs(seq){
  const n=seq.length,n1=seq.filter(Boolean).length,n2=n-n1;
  if(n<20||!n1||!n2)return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 20 kỳ có cả hai nhóm'};
  let r=1;for(let i=1;i<n;i++)if(seq[i]!==seq[i-1])r++;
  const mu=2*n1*n2/n+1,v=2*n1*n2*(2*n1*n2-n)/(n*n*(n-1)),z=(r-mu)/Math.sqrt(v);
  return {n,stat:z,runs:r,expected:mu,p:this.twoSidedP(z),ok:true};
 },
 // Lag-1 autocorrelation of a numeric series; z ≈ r·√n under independence.
 autocorr(x){
  const n=x.length;if(n<30)return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 30 kỳ liên tiếp'};
  const m=x.reduce((a,b)=>a+b,0)/n;let num=0,den=0;
  for(let i=0;i<n;i++){den+=(x[i]-m)**2;if(i)num+=(x[i]-m)*(x[i-1]-m);}
  if(!den)return {n,stat:null,p:null,ok:false,reason:'Chuỗi không đổi'};
  const r=num/den,z=r*Math.sqrt(n);return {n,stat:r,z,p:this.twoSidedP(z),ok:true};
 },

 // ---- Bingo18 battery -----------------------------------------------------
 sumProbs(){const w=Array(19).fill(0);for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++)w[a+b+c]++;return w.slice(3).map(v=>v/216);},
 contiguous(rows){return rows.every((r,i)=>i===0||Number(rows[i-1].id)-Number(r.id)===1);},
 bingo(rows){
  // rows newest first, as stored. Tests use chronological order where it matters.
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
  out.push({name:'Chuỗi tổng ≥ 11 / ≤ 10 (runs test)',kind:'Wald–Wolfowitz',hint:'Kiểm tra có “cầu” bất thường: quá ít hoặc quá nhiều lần đổi nhóm.'+note,...r1});
  const r2=contiguous?this.autocorr(chrono.map(r=>r.sum)):{n,ok:false,reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Tương quan tổng kỳ trước → kỳ sau',kind:'Tự tương quan bậc 1',hint:'Gần 0 nghĩa là tổng kỳ trước không giúp đoán tổng kỳ sau.'+note,...r2});
  return {n,contiguous,tests:out};
 },
 // ---- XSMT battery --------------------------------------------------------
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
 },
 renderXsmt(rows){
  const box=document.getElementById('xsmtTests');if(!box)return;
  const result=this.xsmt(rows),t=this.table(result);
  box.innerHTML=t.html;
  document.getElementById('xsmtTestMeta').textContent=`${result.n} kỳ của đài đang chọn · ngưỡng Bonferroni α ≈ ${this.fmt(t.adj,4)}. ${result.n<50?'Mẫu nhỏ, kiểm định có lực yếu.':''}`;
 }
};
if(typeof module!=='undefined')module.exports=Stats;
