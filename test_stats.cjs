'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const ctx={document:{getElementById:()=>null},esc:x=>String(x)};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'bingo_math.js'),'utf8')+';this.BingoMath=BingoMath',ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'stats.js'),'utf8')+';this.Stats=Stats',ctx);
const BingoMath=ctx.BingoMath, Stats=ctx.Stats;

// ---- 1. Special functions (~1e-14 accuracy) --------------------------------
assert.ok(Math.abs(Stats.chiSquareP(0,5)-1)<1e-12);
assert.ok(Math.abs(Stats.chiSquareP(3.841458820694124,1)-0.05)<1e-10);
assert.ok(Math.abs(Stats.chiSquareP(11.070497693516049,5)-0.05)<1e-10);
assert.ok(Math.abs(Stats.chiSquareP(24.995790139728616,15)-0.05)<1e-10);
assert.equal(Stats.twoSidedP(0),1);
assert.ok(Math.abs(Stats.twoSidedP(1.959963984540054)-0.05)<1e-10);
assert.ok(Math.abs(Stats.normalCdf(0)-0.5)<1e-14);
assert.ok(Math.abs(Stats.normalCdf(1.959963984540054)-0.975)<1e-10);
assert.ok(Math.abs(Stats.erfc(1)-0.1572992070502851)<1e-12);

// ---- 2. Clopper-Pearson & Student-t ----------------------------------------
const cp0=Stats.clopperPearson(0,10);
assert.equal(cp0[0],0);assert.ok(Math.abs(cp0[1]-30.84971078187608)<1e-8);
const cp5=Stats.clopperPearson(5,10);
assert.ok(Math.abs(cp5[0]-18.70860284474045)<1e-8);assert.ok(Math.abs(cp5[1]-81.29139715525955)<1e-8);
assert.ok(Math.abs(Stats.tCrit(1)-12.706204736432095)<1e-7);
assert.ok(Math.abs(Stats.tCrit(29)-2.045229642132703)<1e-7);

// ---- 3. BingoMath exact combinatorics, EV/RTP & Order Statistics -----------
const ord=BingoMath.orderStatProbs();
assert.deepEqual(Array.from(ord.min,p=>Math.round(p*216)),[91,61,37,19,7,1]);
assert.deepEqual(Array.from(ord.mid,p=>Math.round(p*216)),[16,40,52,52,40,16]);
assert.deepEqual(Array.from(ord.max,p=>Math.round(p*216)),[1,7,19,37,61,91]);

const mkts=Object.fromEntries(BingoMath.summaryMarkets().map(m=>[m.id,m]));
// Single number: EV = (75*12000 + 15*20000 + 1*30000)/216 = 1230000/216 -> RTP = 56.9444...%
assert.ok(Math.abs(mkts.single.hitProb-91/216)<1e-14);
assert.ok(Math.abs(mkts.single.ev-1230000/216)<1e-10);
assert.ok(Math.abs(mkts.single.rtp-12300/216)<1e-10);
// Small/Big: 81/216 * 15000 = 5625 -> RTP = 56.25%
assert.ok(Math.abs(mkts.small_big.rtp-56.25)<1e-12);
// Draw: 54/216 * 20000 = 5000 -> RTP = 50.00% (lowest!)
assert.ok(Math.abs(mkts.draw.rtp-50.0)<1e-12);
// Pair: 16/216 * 75000 = 1200000/216 -> RTP = 55.5555...%
assert.ok(Math.abs(mkts.pair.rtp-12000/216)<1e-10);
// Triple any: 6/216 * 200000 = 1200000/216 -> RTP = 55.5555...%
assert.ok(Math.abs(mkts.triple_any.rtp-12000/216)<1e-10);
// Sum 10: 27/216 * 44000 = 5500 -> RTP = 55.00%
assert.ok(Math.abs(mkts.sum_10.rtp-55.0)<1e-12);
// Sum 8: 21/216 * 55000 = 5347.222... -> RTP = 53.4722...%
assert.ok(Math.abs(mkts.sum_8.rtp-(21*55000/216/100))<1e-10);

// ---- 4. Exact Discrete-Convolution Risk DP ---------------------------------
// For n=1 single ticket: hitProb = 91/216 = P(return >= 12000 > 10000) = P(profit > 0).
const r1=BingoMath.sessionRisk('single',1);
assert.ok(Math.abs(r1.pProfit-91/216*100)<1e-10);
assert.ok(Math.abs(r1.pZero-125/216*100)<1e-10);
// For n=2 single tickets: stake = 20,000. Profit > 0 iff return >= 24,000.
// Return = 0: (125/216)^2; Return = 12k: 2*(125*75)/216^2; Return = 20k: 2*(125*15)/216^2.
const r2=BingoMath.sessionRisk('single',2);
const pLe20k=(125*125+2*125*75+2*125*15)/(216*216);
assert.ok(Math.abs(r2.pProfit-(1-pLe20k)*100)<1e-10);
// For n=100 small_big tickets: stake = 1,000,000, payout = 15,000 -> need >= 67 hits out of 100 (expected 37.5).
const r100=BingoMath.sessionRisk('small_big',100);
assert.ok(r100.pProfit<1e-6);
assert.ok(Math.abs(r100.evProfit-(-437500))<1e-6);

// ---- 5. Randomness, Markov, Ljung-Box, Entropy, Order-Stat auto-detect -----
const uniform=Stats.chiSquare([20,20,20,20,20,20],Array(6).fill(1/6));
assert.equal(uniform.ok,true);assert.ok(Math.abs(uniform.p-1)<1e-12);
const altRes=Stats.runs(Array.from({length:40},(_,i)=>i%2===0));
assert.equal(altRes.corrected,true);assert.ok(altRes.p<1e-6);
const ac=Stats.autocorr(Array.from({length:60},(_,i)=>i%2?1:-1));
assert.ok(ac.stat<-0.9&&ac.p<1e-6);
const lbAlt=Stats.ljungBox(Array.from({length:80},(_,i)=>i%2?1:-1),10);
assert.equal(lbAlt.ok,true);assert.ok(lbAlt.p<1e-10);

// Synthetic fair draws (unsorted & sorted versions)
let seed=42;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/0x100000000};
const rows=Array.from({length:400},(_,i)=>{
 const nums=[1+Math.floor(rand()*6),1+Math.floor(rand()*6),1+Math.floor(rand()*6)];
 return {id:String(1000400-i).padStart(7,'0'),date:'25/12/2026',nums,sum:nums[0]+nums[1]+nums[2]};
});
const sortedRows=rows.map(r=>({...r,nums:[...r.nums].sort((a,b)=>a-b)}));

const resUnsorted=Stats.bingo(rows);
assert.equal(resUnsorted.sortedOrder,false);
assert.equal(resUnsorted.tests.length,11);
assert.ok(resUnsorted.tests.every(t=>t.ok&&t.p>=0&&t.p<=1));

const resSorted=Stats.bingo(sortedRows);
assert.equal(resSorted.sortedOrder,true);
// Order-statistic auto-detection must NOT falsely flag fair sorted draws!
assert.ok(resSorted.tests[1].p>0.01&&resSorted.tests[2].p>0.01&&resSorted.tests[3].p>0.01);
assert.ok(resSorted.entropy.sumObs>3.4&&resSorted.entropy.sumTheo>3.59);
assert.ok(resSorted.markov.ok&&resSorted.markov.p>0.01);
assert.ok(resSorted.ljungBox.ok&&resSorted.ljungBox.p>0.01);

// Walk-forward backtest: 5 strategies including Markov, RTP computed, strictly leak-free.
const bt=Stats.backtest(rows,30);
assert.equal(bt.n,370);assert.equal(bt.strategies.length,5);
const mode10=bt.strategies.find(s=>s.id==='mode10');
assert.ok(Math.abs(mode10.expSum-12.5)<1e-12);
assert.ok(Math.abs(mode10.expRtp-55.0)<1e-12);
const rows2=rows.map((r,i)=>i===0?{...r,nums:[6,6,6],sum:18}:r);
const bt2=Stats.backtest(rows2,30);
for(const id of ['hot','cold','markov']){
 const a=bt.strategies.find(s=>s.id===id),b=bt2.strategies.find(s=>s.id===id);
 assert.equal(a.expSum,b.expSum);assert.equal(a.expRtp,b.expRtp);
}

// Geometric-gap & Bayesian diagnostics
const diag=BingoMath.marketDiagnostics(rows,'groups',50);
assert.equal(diag.items.length,3);
assert.ok(diag.items.every(it=>it.bayes>0&&it.bayes<1&&it.gapTailP>0&&it.gapTailP<=1));

console.log('Bingo18 LAB 13.0 math & statistics suite (EV/RTP, DP risk, order-stats, Markov, Ljung-Box, Entropy, Bayes, backtest): OK');
