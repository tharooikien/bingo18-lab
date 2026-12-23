'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const ctx={document:{getElementById:()=>null},esc:x=>String(x)};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'stats.js'),'utf8')+';this.Stats=Stats',ctx);
const Stats=ctx.Stats;

// Exact known chi-square survival values (~1e-14 accuracy).
assert.ok(Math.abs(Stats.chiSquareP(0,5)-1)<1e-12);
assert.ok(Math.abs(Stats.chiSquareP(3.841458820694124,1)-0.05)<1e-10);
assert.ok(Math.abs(Stats.chiSquareP(11.070497693516049,5)-0.05)<1e-10);
assert.ok(Math.abs(Stats.chiSquareP(24.995790139728616,15)-0.05)<1e-10);

// Exact erfc / normal CDF / two-sided p via gammaQ(0.5, z^2/2).
assert.equal(Stats.twoSidedP(0),1);
assert.ok(Math.abs(Stats.twoSidedP(1.959963984540054)-0.05)<1e-10);
assert.ok(Math.abs(Stats.normalCdf(0)-0.5)<1e-14);
assert.ok(Math.abs(Stats.normalCdf(1.959963984540054)-0.975)<1e-10);
assert.ok(Math.abs(Stats.erfc(1)-0.1572992070502851)<1e-12);

// Clopper-Pearson exact 95% CIs checked against textbook/SciPy values.
const cp0=Stats.clopperPearson(0,10);
assert.equal(cp0[0],0);
assert.ok(Math.abs(cp0[1]-30.84971078187608)<1e-8);
const cp10=Stats.clopperPearson(10,10);
assert.ok(Math.abs(cp10[0]-69.15028921812392)<1e-8);
assert.equal(cp10[1],100);
const cp5=Stats.clopperPearson(5,10);
assert.ok(Math.abs(cp5[0]-18.70860284474045)<1e-8);
assert.ok(Math.abs(cp5[1]-81.29139715525955)<1e-8);
const cp2=Stats.clopperPearson(1,2);
assert.ok(Math.abs(cp2[0]-1.2579117096094933)<1e-8);
assert.ok(Math.abs(cp2[1]-98.74208829039051)<1e-8);

// Student-t two-sided critical values (alpha = 0.05).
assert.ok(Math.abs(Stats.tCrit(1)-12.706204736432095)<1e-7);
assert.ok(Math.abs(Stats.tCrit(5)-2.5705818366147395)<1e-7);
assert.ok(Math.abs(Stats.tCrit(29)-2.045229642132703)<1e-7);
assert.ok(Math.abs(Stats.tCrit(100)-1.9839715184496334)<1e-7);
assert.ok(Math.abs(Stats.tCrit(100000)-Stats.Z95)<1e-3);

// meanCI uses exact Student-t.
const mci=Stats.meanCI([1,2,3],0,3);
assert.ok(Math.abs(mci[0]-0)<1e-12); // clamped at 0 since t_2 * 1/sqrt(3) = 2.484
assert.equal(mci[1],3);

// Pearson chi-square: perfectly uniform sample has stat 0, p 1.
const uniform=Stats.chiSquare([20,20,20,20,20,20],Array(6).fill(1/6));
assert.equal(uniform.ok,true);
assert.equal(uniform.df,5);
assert.ok(Math.abs(uniform.stat)<1e-12);
assert.ok(Math.abs(uniform.p-1)<1e-12);

// Strongly biased sample yields tiny p.
const biased=Stats.chiSquare([100,4,4,4,4,4],Array(6).fill(1/6));
assert.equal(biased.ok,true);
assert.ok(biased.p<1e-10);

// Tail merging keeps bins with expected >= 5.
const sumProbs=Stats.sumProbs();
assert.ok(Math.abs(sumProbs.reduce((a,b)=>a+b,0)-1)<1e-12);
const small=Stats.chiSquare(Array(16).fill(10),sumProbs,5);
assert.equal(small.ok,true);
assert.equal(small.merged,true);

// Runs test with continuity correction: alternating sequence has too many runs -> small p.
const alt=Array.from({length:40},(_,i)=>i%2===0);
const altRes=Stats.runs(alt);
assert.equal(altRes.ok,true);
assert.equal(altRes.corrected,true);
assert.equal(altRes.runs,40);
// Expected mu = 21, var = (2*20*20*(800-40))/(1600*39) = 380/39, |diff|=19, cc=18.5
const expZ=18.5/Math.sqrt(380/39);
assert.ok(Math.abs(altRes.stat-expZ)<1e-12);
assert.ok(altRes.p<1e-6);

// Runs test rejects too-short sample.
assert.equal(Stats.runs([true,false,true]).ok,false);

// Lag-1 autocorrelation: strictly alternating ±1 has negative correlation.
const ac=Stats.autocorr(Array.from({length:60},(_,i)=>i%2?1:-1));
assert.equal(ac.ok,true);
assert.ok(ac.stat<-0.9&&ac.p<1e-6);

// Exact expectation for fixed mode [2,3,5] (sum 10, 3 distinct faces).
// Each distinct face matches with probability 1 - (5/6)^3 = 91/216, so E[match] = 3 * 91 / 216.
const e235=Stats.exactExpect([2,3,5]);
assert.ok(Math.abs(e235.sum-12.5)<1e-12);
assert.ok(Math.abs(e235.combo-(6/216*100))<1e-12);
assert.ok(Math.abs(e235.match-(273/216))<1e-12);

// Bingo18 battery on contiguous synthetic draws (deterministic PRNG).
let seed=42;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/0x100000000};
const rows=Array.from({length:300},(_,i)=>{
 const nums=[1+Math.floor(rand()*6),1+Math.floor(rand()*6),1+Math.floor(rand()*6)];
 return {id:String(1000300-i).padStart(7,'0'),date:'01/12/2026',nums,sum:nums[0]+nums[1]+nums[2]};
});
const res=Stats.bingo(rows);
assert.equal(res.n,300);
assert.equal(res.contiguous,true);
assert.equal(res.tests.length,8);
assert.ok(res.tests.every(t=>t.ok&&t.p>=0&&t.p<=1));

// Walk-forward backtest: 4 strategies, exact benchmarks, and strictly no data leakage.
const bt=Stats.backtest(rows,30);
assert.equal(bt.n,270);
assert.equal(bt.strategies.length,4);
const mode10=bt.strategies.find(s=>s.id==='mode10');
assert.ok(Math.abs(mode10.expSum-12.5)<1e-12);
assert.ok(Math.abs(mode10.expCombo-(6/216*100))<1e-12);
assert.ok(Math.abs(mode10.expMatch-(273/216))<1e-12);

// Leakage check: changing the final (newest) draw changes only its own hit, never expected sums of earlier draws.
const rows2=rows.map((r,i)=>i===0?{...r,nums:[6,6,6],sum:18}:r);
const bt2=Stats.backtest(rows2,30);
const hot1=bt.strategies.find(s=>s.id==='hot'),hot2=bt2.strategies.find(s=>s.id==='hot');
assert.equal(hot1.expSum,hot2.expSum);
assert.equal(hot1.expCombo,hot2.expCombo);
assert.equal(hot1.expMatch,hot2.expMatch);

// Non-contiguous rows disable runs test and autocorrelation.
const gapped=rows.filter((_,i)=>i!==5);
const gapRes=Stats.bingo(gapped);
assert.equal(gapRes.contiguous,false);
assert.equal(gapRes.tests[6].ok,false);
assert.equal(gapRes.tests[7].ok,false);

// XSMT battery: digit checks run at n=100; 00-99 check requires >=500.
const xrows=Array.from({length:100},(_,i)=>({eighth:String((i*37)%100).padStart(2,'0'),tail:String((i*53)%100).padStart(2,'0')}));
const xres=Stats.xsmt(xrows);
assert.equal(xres.tests.length,5);
assert.ok(xres.tests.slice(0,4).every(t=>t.ok));
assert.equal(xres.tests[4].ok,false);

console.log('High-accuracy stats (regBeta, Clopper-Pearson, Student-t, erfc, runs ±0.5, backtest): OK');
