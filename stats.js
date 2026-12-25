'use strict';
// Statistical randomness checks, exact small-sample inference, Markov/Ljung-Box/Entropy
// diagnostics, and leak-free walk-forward backtest for Vietlott Bingo18 & XSMT.
const Stats={
 Z95: 1.959963984540054,
 SUM_PAYOUT: {
  3:1200000, 4:400000, 5:200000, 6:120000, 7:80000, 8:55000, 9:47000, 10:44000,
  11:44000, 12:47000, 13:55000, 14:80000, 15:120000, 16:200000, 17:400000, 18:1200000
 },

 // ---- special functions (IEEE-754 double, ~1e-14 accuracy) ---------------
 lnGamma(z){
  const g=7,c=[0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
  if(z<0.5)return Math.log(Math.PI/Math.sin(Math.PI*z))-this.lnGamma(1-z);
  z-=1;let x=c[0];for(let i=1;i<g+2;i++)x+=c[i]/(z+i);const t=z+g+0.5;return 0.5*Math.log(2*Math.PI)+(z+0.5)*Math.log(t)-t+Math.log(x);
 },
 gammaQ(a,x){
  if(x<=0)return 1;if(a<=0)return 0;
  const gln=this.lnGamma(a);
  if(x<a+1){let sum=1/a,del=sum,ap=a;for(let n=0;n<500;n++){ap++;del*=x/ap;sum+=del;if(Math.abs(del)<Math.abs(sum)*1e-14)break;}return Math.max(0,Math.min(1,1-sum*Math.exp(-x+a*Math.log(x)-gln)));}
  let b=x+1-a,c=1/1e-300,d=1/b,h=d;
  for(let i=1;i<500;i++){const an=-i*(i-a);b+=2;d=an*d+b;if(Math.abs(d)<1e-300)d=1e-300;c=b+an/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const del=d*c;h*=del;if(Math.abs(del-1)<1e-14)break;}
  return Math.max(0,Math.min(1,Math.exp(-x+a*Math.log(x)-gln)*h));
 },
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
 erfc(x){const q=this.gammaQ(0.5,x*x);return x<0?2-q:q;},
 normalCdf(z){if(!z)return 0.5;const q=this.gammaQ(0.5,z*z/2);return z>0?1-0.5*q:0.5*q;},
 twoSidedP(z){return z?this.gammaQ(0.5,z*z/2):1;},
 chiSquareP(stat,df){return df>0?this.gammaQ(df/2,stat/2):null;},

 // ---- exact small-sample confidence intervals -----------------------------
 clopperPearson(k,n,alpha=0.05){
  if(!n)return [null,null];
  const half=alpha/2;
  const bisect=(fn,target)=>{let lo=0,hi=1;for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(fn(mid)<target)lo=mid;else hi=mid;if(hi-lo<1e-13)break;}return (lo+hi)/2;};
  const low=k<=0?0:bisect(p=>this.regBeta(p,k,n-k+1),half);
  const high=k>=n?1:bisect(p=>this.regBeta(p,k+1,n-k),1-half);
  return [low*100,high*100];
 },
 tCrit(df,alpha=0.05){
  if(df<1)return this.Z95;
  const tail=t=>this.regBeta(df/(df+t*t),df/2,0.5);
  let lo=0,hi=2;while(tail(hi)>alpha)hi*=2;
  for(let i=0;i<90;i++){const mid=(lo+hi)/2;if(tail(mid)>alpha)lo=mid;else hi=mid;if(hi-lo<1e-12)break;}
  return (lo+hi)/2;
 },
 meanCI(values,min=-Infinity,max=Infinity,alpha=0.05){
  const n=values.length;if(n<2)return [null,null];
  const mean=values.reduce((s,v)=>s+v,0)/n;
  const sd=Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(n-1));
  const half=this.tCrit(n-1,alpha)*sd/Math.sqrt(n);
  return [Math.max(min,mean-half),Math.min(max,mean+half)];
 },

 // ---- randomness & time-series tests --------------------------------------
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
 runs(seq){
  const n=seq.length,n1=seq.filter(Boolean).length,n2=n-n1;
  if(n<20||!n1||!n2)return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 20 kỳ có cả hai nhóm'};
  let r=1;for(let i=1;i<n;i++)if(seq[i]!==seq[i-1])r++;
  const mu=2*n1*n2/n+1,v=2*n1*n2*(2*n1*n2-n)/(n*n*(n-1));
  const diff=r-mu,adiff=Math.abs(diff),z=adiff>0.5?Math.sign(diff)*(adiff-0.5)/Math.sqrt(v):0;
  return {n,stat:z,runs:r,expected:mu,p:this.twoSidedP(z),ok:true,corrected:true};
 },
 autocorr(x,lag=1){
  const n=x.length;if(n<Math.max(30,lag+10))return {n,stat:null,p:null,ok:false,reason:'Cần ít nhất 30 kỳ liên tiếp'};
  const m=x.reduce((a,b)=>a+b,0)/n;let num=0,den=0;
  for(let i=0;i<n;i++){den+=(x[i]-m)**2;if(i>=lag)num+=(x[i]-m)*(x[i-lag]-m);}
  if(!den)return {n,stat:null,p:null,ok:false,reason:'Chuỗi không đổi'};
  const r=num/den,z=r*Math.sqrt(n);return {n,stat:r,z,p:this.twoSidedP(z),ok:true};
 },
 // Multi-lag ACF + Ljung–Box portmanteau Q(m) test against white-noise independence.
 ljungBox(x,maxLag=10){
  const n=x.length;
  if(n<Math.max(40,maxLag*4))return {n,stat:null,df:maxLag,p:null,acfs:[],ok:false,reason:`Cần ít nhất ${Math.max(40,maxLag*4)} kỳ liên tiếp`};
  const m=x.reduce((a,b)=>a+b,0)/n;let den=0;
  for(let i=0;i<n;i++)den+=(x[i]-m)**2;
  if(!den)return {n,stat:null,df:maxLag,p:null,acfs:[],ok:false,reason:'Chuỗi không đổi'};
  const acfs=[];let q=0;
  for(let lag=1;lag<=maxLag;lag++){
   let num=0;for(let i=lag;i<n;i++)num+=(x[i]-m)*(x[i-lag]-m);
   const r=num/den;acfs.push(r);
   q+=r*r/(n-lag);
  }
  const stat=n*(n+2)*q;
  return {n,stat,df:maxLag,p:this.chiSquareP(stat,maxLag),acfs,bound:this.Z95/Math.sqrt(n),ok:true};
 },
 // First-order 3x3 Markov transition matrix for Nhỏ(0) / Hòa(1) / Lớn(2) + chi-square & G-test.
 markov3(chrono){
  const n=chrono.length-1;
  const counts=[[0,0,0],[0,0,0],[0,0,0]];
  const grp=s=>s<=9?0:(s<=11?1:2);
  for(let i=0;i<n;i++)counts[grp(chrono[i].sum)][grp(chrono[i+1].sum)]++;
  const rowSum=counts.map(r=>r.reduce((a,b)=>a+b,0));
  const colSum=[0,1,2].map(j=>counts[0][j]+counts[1][j]+counts[2][j]);
  const probs=counts.map((r,i)=>r.map(v=>rowSum[i]?v/rowSum[i]:0));
  if(n<45||rowSum.some(v=>v===0)||colSum.some(v=>v===0))return {n,counts,probs,rowSum,colSum,stat:null,gStat:null,df:4,p:null,ok:false,reason:'Cần ít nhất 45 cặp kỳ liên tiếp đủ 3 nhóm'};
  let chi=0,g=0,minExp=Infinity;
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
   const e=rowSum[i]*colSum[j]/n;if(e<minExp)minExp=e;
   chi+=(counts[i][j]-e)**2/e;
   if(counts[i][j]>0)g+=2*counts[i][j]*Math.log(counts[i][j]/e);
  }
  if(minExp<5)return {n,counts,probs,rowSum,colSum,stat:null,gStat:null,df:4,p:null,ok:false,reason:'Có ô kỳ vọng < 5; cần mẫu lớn hơn'};
  return {n,counts,probs,rowSum,colSum,stat:chi,gStat:g,df:4,p:this.chiSquareP(chi,4),gP:this.chiSquareP(g,4),ok:true};
 },
 // Shannon entropy (bits) + mutual information I(G_t; G_{t-1}) with Miller-Madow note.
 entropySummary(rows){
  const n=rows.length,contiguous=this.contiguous(rows),chrono=[...rows].reverse();
  const H=counts=>{const tot=counts.reduce((a,b)=>a+b,0);if(!tot)return 0;let h=0;for(const c of counts)if(c>0){const p=c/tot;h-=p*Math.log2(p);}return h;};
  const sc=Array(16).fill(0),gc=[0,0,0];
  for(const r of rows){sc[r.sum-3]++;gc[r.sum<=9?0:r.sum<=11?1:2]++;}
  const sumObs=H(sc),groupObs=H(gc);
  const theo=typeof BingoMath!=='undefined'&&BingoMath.theoreticalEntropy?BingoMath.theoreticalEntropy():{sum:3.5992917226072716,group:1.561278124459133};
  let mi=null;
  if(contiguous&&n>=30){
   const mk=this.markov3(chrono);const tot=mk.n;
   let val=0;
   for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const c=mk.counts[i][j];if(!c)continue;
    const pxy=c/tot,px=mk.rowSum[i]/tot,py=mk.colSum[j]/tot;
    val+=pxy*Math.log2(pxy/(px*py));
   }
   mi=Math.max(0,val);
  }
  return {n,contiguous,sumObs,sumTheo:theo.sum,groupObs,groupTheo:theo.group,mi};
 },

 // ---- exact Bingo18 helpers & walk-forward backtest -----------------------
 sumProbs(){const w=Array(19).fill(0);for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++)w[a+b+c]++;return w.slice(3).map(v=>v/216);},
 orderStatProbs(){
  if(typeof BingoMath!=='undefined'&&BingoMath.orderStatProbs)return BingoMath.orderStatProbs();
  return {
   min:[91,61,37,19,7,1].map(v=>v/216),
   mid:[16,40,52,52,40,16].map(v=>v/216),
   max:[1,7,19,37,61,91].map(v=>v/216),
  };
 },
 isSortedOrder(rows){return rows.length>=20&&rows.every(r=>r.nums[0]<=r.nums[1]&&r.nums[1]<=r.nums[2]);},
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
  const payout=(typeof BingoMath!=='undefined'?BingoMath.SUM_PAYOUT:this.SUM_PAYOUT)[sum]||0;
  const out={sum:hitSum/216*100,combo:hitCombo/216*100,match:totMatch/216,sumRtp:hitSum*payout/216/100};
  this._expCache.set(key,out);return out;
 },
 // Strictly leak-free walk-forward backtest: predicts draw i using ONLY draws in [i-window, i-1].
 backtest(rows,window=30){
  const chrono=[...rows].sort((a,b)=>Number(a.id)-Number(b.id));
  if(chrono.length<=window)return {n:0,window,strategies:[]};
  const payouts=typeof BingoMath!=='undefined'?BingoMath.SUM_PAYOUT:this.SUM_PAYOUT;
  const topFaces=(hist,asc)=>{
   const cnt=Array(6).fill(0);for(const r of hist)for(const v of r.nums)cnt[v-1]++;
   return cnt.map((c,i)=>({f:i+1,c})).sort((a,b)=>(asc?a.c-b.c:b.c-a.c)||a.f-b.f).slice(0,3).map(x=>x.f);
  };
  const grp=s=>s<=9?0:(s<=11?1:2);
  const repByGroup=[[1,3,5],[2,3,5],[2,4,6]]; // sums 9 (Nhỏ), 10 (Hòa), 12 (Lớn) — highest-prob sums in each group.
  const markovPick=hist=>{
   const prevG=grp(hist[hist.length-1].sum),nextCnt=[0,0,0];
   for(let j=0;j<hist.length-1;j++)if(grp(hist[j].sum)===prevG)nextCnt[grp(hist[j+1].sum)]++;
   let best=1,bestVal=-1;for(let g=0;g<3;g++)if(nextCnt[g]>bestVal){bestVal=nextCnt[g];best=g;}
   return [...repByGroup[best]];
  };
  const defs=[
   {id:'mode10',name:'Cố định tổng 10 (bộ 2–3–5)',hint:'Chọn cố định tổ hợp có xác suất cao nhất theo lý thuyết.',pick:()=>[2,3,5]},
   {id:'hot',name:'Số nóng (3 mặt về nhiều nhất)',hint:`3 mặt xuất hiện nhiều nhất trong ${window} kỳ ngay trước đó.`,pick:hist=>topFaces(hist,false)},
   {id:'cold',name:'Số lạnh / gan (3 mặt ít về nhất)',hint:`3 mặt xuất hiện ít nhất trong ${window} kỳ ngay trước đó.`,pick:hist=>topFaces(hist,true)},
   {id:'markov',name:'Chuyển trạng thái Markov (Nhỏ/Hòa/Lớn)',hint:`Chọn nhóm hay theo sau nhóm kỳ liền trước trong ${window} kỳ trước đó.`,pick:markovPick},
   {id:'repeat',name:'Lặp lại kỳ liền trước',hint:'Dùng lại đúng 3 số của kỳ ngay trước đó.',pick:hist=>[...hist[hist.length-1].nums]}
  ];
  const strategies=defs.map(d=>{
   let sumHits=0,comboHits=0,eSum=0,eCombo=0,eMatch=0,eRtp=0,retSum=0;const matches=[];
   for(let i=window;i<chrono.length;i++){
    const hist=chrono.slice(i-window,i),pred=d.pick(hist),actual=chrono[i];
    const pSum=pred[0]+pred[1]+pred[2],m=this.matchCount(pred,actual.nums);
    if(pSum===actual.sum){sumHits++;retSum+=payouts[pSum]||0;}
    if(m===3)comboHits++;
    matches.push(m);
    const e=this.exactExpect(pred);eSum+=e.sum;eCombo+=e.combo;eMatch+=e.match;eRtp+=e.sumRtp;
   }
   const n=matches.length,mean=matches.reduce((s,v)=>s+v,0)/n;
   const pSum=sumHits/n*100,pCombo=comboHits/n*100,obsRtp=retSum/(n*10000)*100;
   const ciSum=this.clopperPearson(sumHits,n),ciCombo=this.clopperPearson(comboHits,n),ciMatch=this.meanCI(matches,0,3);
   const expSum=eSum/n,expCombo=eCombo/n,expMatch=eMatch/n,expRtp=eRtp/n;
   const diff=ciSum[0]>expSum||ciSum[1]<expSum||ciCombo[0]>expCombo||ciCombo[1]<expCombo||ciMatch[0]>expMatch||ciMatch[1]<expMatch;
   return {id:d.id,name:d.name,hint:d.hint,n,pSum,pCombo,mean,ciSum,ciCombo,ciMatch,expSum,expCombo,expMatch,obsRtp,expRtp,outsideCI:diff};
  });
  return {n:chrono.length-window,window,strategies};
 },

 // ---- Bingo18 & XSMT batteries --------------------------------------------
 bingo(rows){
  const n=rows.length,chrono=[...rows].reverse(),contiguous=this.contiguous(rows),sortedOrder=this.isSortedOrder(rows),out=[];
  const faces=Array(6).fill(0);for(const r of rows)for(const v of r.nums)faces[v-1]++;
  out.push({name:'Tần suất số 1–6 (tất cả 3 bóng)',kind:'Khi-bình phương',hint:'Mỗi số có xác suất 1/6; kiểm tra '+3*n+' lượt bóng.',...this.chiSquare(faces,Array(6).fill(1/6))});
  const ord=this.orderStatProbs();
  const posMeta=sortedOrder
   ?[{label:'Bóng nhỏ nhất X₍₁₎ (thống kê thứ tự)',probs:ord.min,hint:'Nguồn Vietlott sắp tăng dần; so với phân phối lý thuyết min(3 số) [91,61,37,19,7,1]/216.'},
     {label:'Bóng giữa X₍₂₎ (thống kê thứ tự)',probs:ord.mid,hint:'So với phân phối lý thuyết trung vị [16,40,52,52,40,16]/216.'},
     {label:'Bóng lớn nhất X₍₃₎ (thống kê thứ tự)',probs:ord.max,hint:'So với phân phối lý thuyết max(3 số) [1,7,19,37,61,91]/216.'}]
   :[{label:'Tần suất số 1–6 · vị trí 1',probs:Array(6).fill(1/6),hint:'Phát hiện lệch ở bóng quay thứ nhất.'},
     {label:'Tần suất số 1–6 · vị trí 2',probs:Array(6).fill(1/6),hint:'Phát hiện lệch ở bóng quay thứ hai.'},
     {label:'Tần suất số 1–6 · vị trí 3',probs:Array(6).fill(1/6),hint:'Phát hiện lệch ở bóng quay thứ ba.'}];
  for(let pos=0;pos<3;pos++){
   const c=Array(6).fill(0);for(const r of rows)c[r.nums[pos]-1]++;
   out.push({name:posMeta[pos].label,kind:'Khi-bình phương',hint:posMeta[pos].hint,...this.chiSquare(c,posMeta[pos].probs)});
  }
  // Pattern check: 3 distinct (120/216), pair (90/216), triple (6/216).
  const pats=[0,0,0];for(const r of rows){const u=new Set(r.nums).size;pats[u===3?0:u===2?1:2]++;}
  out.push({name:'Cấu trúc 3 khác nhau / Đôi / Tam hoa',kind:'Khi-bình phương',hint:'Kỳ vọng chính xác 120:90:6 (55,56% / 41,67% / 2,78%).',...this.chiSquare(pats,[120/216,90/216,6/216])});
  const sums=Array(16).fill(0);for(const r of rows)sums[r.sum-3]++;
  out.push({name:'Phân phối tổng 3–18',kind:'Khi-bình phương',hint:'So với 216 bộ có thứ tự; nhóm đuôi được gộp khi kỳ vọng < 5.',...this.chiSquare(sums,this.sumProbs())});
  const groups=[0,0,0];for(const r of rows)groups[r.sum<=9?0:r.sum<=11?1:2]++;
  out.push({name:'Nhỏ / Hòa / Lớn',kind:'Khi-bình phương',hint:'Kỳ vọng 37,5% / 25% / 37,5%.',...this.chiSquare(groups,[81/216,54/216,81/216])});
  const note=contiguous?'':' Mẫu thiếu mã kỳ nên chưa tính.';
  const r1=contiguous?this.runs(chrono.map(r=>r.sum>=11)):{n,ok:false,reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Chuỗi tổng ≥ 11 / ≤ 10 (runs test)',kind:'Wald–Wolfowitz (±0,5)',hint:'Kiểm tra có “cầu” bất thường: quá ít hoặc quá nhiều lần đổi nhóm.'+note,...r1});
  const r2=contiguous?this.autocorr(chrono.map(r=>r.sum),1):{n,ok:false,reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Tương quan tổng kỳ trước → kỳ sau',kind:'Tự tương quan bậc 1',hint:'Gần 0 nghĩa là tổng kỳ trước không giúp đoán tổng kỳ sau.'+note,...r2});
  const lb=contiguous?this.ljungBox(chrono.map(r=>r.sum),10):{n,ok:false,acfs:[],reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Tương quan tổng hợp 10 kỳ (Ljung–Box)',kind:'Ljung–Box Q(10)',hint:'Kiểm tra đồng thời 10 độ trễ xem có chu kỳ ngắn hay không.'+note,...lb});
  const mk=contiguous?this.markov3(chrono):{n:Math.max(0,n-1),ok:false,counts:[[0,0,0],[0,0,0],[0,0,0]],probs:[[0,0,0],[0,0,0],[0,0,0]],rowSum:[0,0,0],reason:'Cần mã kỳ liên tiếp'};
  out.push({name:'Chuyển trạng thái Markov 3×3 (Nhỏ/Hòa/Lớn)',kind:'Khi-bình phương độc lập',hint:'Kiểm tra nhóm kỳ sau có phụ thuộc nhóm kỳ trước không.'+note,...mk});
  return {n,contiguous,sortedOrder,tests:out,ljungBox:lb,markov:mk,entropy:this.entropySummary(rows)};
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
  const ordNote=result.sortedOrder?' · phát hiện 3 bóng đã sắp tăng dần → tự dùng phân phối thống kê thứ tự':'';
  document.getElementById('testMeta').textContent=`Mẫu: ${result.n} kỳ${result.n?` (#${data[data.length-1].id} → #${data[0].id})`:''}${result.contiguous?'':' · có mã kỳ bị thiếu'}${ordNote}. Đã chạy ${t.k} kiểm định; ngưỡng Bonferroni α = 0,05 / ${t.k} ≈ ${this.fmt(t.adj,4)}.${warn}`;
  this.renderDeepDiagnostics(result,data);
  this.renderBacktest(data);
 },
 renderDeepDiagnostics(result,data){
  // 1. Entropy summary cards
  const entEl=document.getElementById('entropyBox');
  if(entEl){
   const e=result.entropy;
   entEl.innerHTML=`<div class="box"><small>Entropy Tổng 3–18</small><b>${e.n?this.fmt(e.sumObs,4)+' bit':'—'}</b><small>Lý thuyết: ${this.fmt(e.sumTheo,4)} bit</small></div>`
    +`<div class="box"><small>Entropy Nhỏ / Hòa / Lớn</small><b>${e.n?this.fmt(e.groupObs,4)+' bit':'—'}</b><small>Lý thuyết: ${this.fmt(e.groupTheo,4)} bit</small></div>`
    +`<div class="box"><small>Thông tin tương hỗ I(Gₜ; Gₜ₋₁)</small><b>${e.mi!=null?this.fmt(e.mi,4)+' bit':'—'}</b><small>Độc lập hoàn toàn: 0,0000 bit</small></div>`;
  }
  // 2. Markov 3x3 transition matrix
  const mkTb=document.getElementById('markovRows'),mkMeta=document.getElementById('markovMeta');
  if(mkTb){
   const mk=result.markov,labels=['Nhỏ (3–9)','Hòa (10–11)','Lớn (12–18)'],exp=[37.5,25.0,37.5];
   if(mkMeta)mkMeta.textContent=mk.ok
    ?`Tính trên ${mk.n} cặp kỳ liên tiếp · χ² = ${this.fmt(mk.stat,2)} (p = ${this.fmtP(mk.p)}) · G-test = ${this.fmt(mk.gStat,2)} (p = ${this.fmtP(mk.gP)}). Nếu quay độc lập, mỗi hàng đều xoay quanh 37,5% / 25,0% / 37,5%.`
    :(mk.reason||'Chưa đủ kỳ liên tiếp để lập ma trận Markov.');
   mkTb.innerHTML=labels.map((lb,i)=>`<tr><td><b>${lb}</b><small style="display:block">${mk.rowSum[i]} lần</small></td>`
    +[0,1,2].map(j=>{const p=mk.probs[i][j]*100,diff=p-exp[j];return `<td><b>${mk.rowSum[i]?this.fmt(p,1)+'%':'—'}</b><small style="display:block">${mk.counts[i][j]} lần (${diff>=0?'+':''}${this.fmt(diff,1)} đ%)</small></td>`;}).join('')+'</tr>').join('');
  }
  // 3. ACF(1..10) chart
  const acfEl=document.getElementById('acfChart'),acfMeta=document.getElementById('acfMeta');
  if(acfEl){
   const lb=result.ljungBox;
   if(lb.ok&&lb.acfs.length&&typeof UI!=='undefined'&&UI.bars){
    if(acfMeta)acfMeta.textContent=`Ljung–Box Q(10) = ${this.fmt(lb.stat,2)}, p = ${this.fmtP(lb.p)} · Ngưỡng 95% độc lập: ±${this.fmt(lb.bound,3)}.`;
    UI.bars(acfEl,lb.acfs.map((r,i)=>({label:'L'+(i+1),value:Math.abs(r),expected:lb.bound,title:`Độ trễ ${i+1}: r = ${r>=0?'+':''}${r.toFixed(4)} (|r| so với ngưỡng 95% ±${lb.bound.toFixed(3)})`})),{label:'Độ lớn hệ số tự tương quan |r| bậc 1–10',unit:''});
   }else{
    if(acfMeta)acfMeta.textContent=lb.reason||'Cần ít nhất 40 kỳ liên tiếp để vẽ tự tương quan bậc 1–10.';
    acfEl.innerHTML='<p class="subtle">Chưa đủ kỳ liên tiếp.</p>';
   }
  }
  // 4. Geometric-Gap & Bayesian diagnostics table
  if(typeof BingoMath!=='undefined')BingoMath.renderDiagnostics(data);
 },
 renderBacktest(rows){
  const box=document.getElementById('backtestRows'),meta=document.getElementById('backtestMeta');if(!box||!meta)return;
  const w=Number(document.getElementById('backtestWindow')?.value||30);
  const bt=this.backtest(rows,w);
  if(!bt.n){
   meta.textContent=`Cần nhiều hơn ${w} kỳ trong mẫu để chạy backtest walk-forward (hiện có ${rows.length} kỳ).`;
   box.innerHTML='<tr><td colspan="6">Chưa đủ kỳ để backtest.</td></tr>';return;
  }
  meta.textContent=`Đã kiểm tra ${bt.n} kỳ (cửa sổ ${bt.window} kỳ ngay trước mỗi kỳ được đoán — không rò rỉ dữ liệu tương lai). Khoảng tin cậy 95%: Clopper–Pearson (tỉ lệ) và Student-t (số trùng). Cột RTP Cộng tổng đo tiền thu về / tiền bỏ ra (vé 10.000đ) theo bảng thưởng Vietlott.`;
  box.innerHTML=bt.strategies.map(s=>`<tr><td><b>${esc(s.name)}</b><small style="display:block">${esc(s.hint)}</small></td>`
   +`<td><b>${this.fmt(s.pSum,2)}%</b><small style="display:block">LT: ${this.fmt(s.expSum,2)}%</small><small style="display:block">${this.fmtCI(s.ciSum)}</small></td>`
   +`<td><b>${this.fmt(s.pCombo,2)}%</b><small style="display:block">LT: ${this.fmt(s.expCombo,2)}%</small><small style="display:block">${this.fmtCI(s.ciCombo)}</small></td>`
   +`<td><b>${this.fmt(s.mean,2)}</b><small style="display:block">LT: ${this.fmt(s.expMatch,2)}</small><small style="display:block">${this.fmtCI(s.ciMatch,'')}</small></td>`
   +`<td><b>${this.fmt(s.obsRtp,1)}%</b><small style="display:block">LT: ${this.fmt(s.expRtp,1)}%</small></td>`
   +`<td class="${s.outsideCI?'status-warn':'status-ok'}">${s.outsideCI?'Ngoài khoảng 95% — kiểm tra mẫu':'Trong khoảng ngẫu nhiên'}</td></tr>`).join('');
 },
 renderXsmt(rows){
  const box=document.getElementById('xsmtTests');if(!box)return;
  const result=this.xsmt(rows),t=this.table(result);
  box.innerHTML=t.html;
  document.getElementById('xsmtTestMeta').textContent=`${result.n} kỳ của đài đang chọn · ngưỡng Bonferroni α ≈ ${this.fmt(t.adj,4)}. ${result.n<50?'Mẫu nhỏ, kiểm định có lực yếu.':''}`;
 }
};
if(typeof module!=='undefined')module.exports=Stats;
