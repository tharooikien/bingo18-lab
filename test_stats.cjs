'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const ctx={document:{getElementById:()=>null},esc:x=>String(x)};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'stats.js'),'utf8')+';this.Stats=Stats',ctx);
const Stats=ctx.Stats;

// Exact known chi-square survival values.
assert.ok(Math.abs(Stats.chiSquareP(0,5)-1)<1e-12);
assert.ok(Math.abs(Stats.chiSquareP(3.841458820694124,1)-0.05)<1e-4);
assert.ok(Math.abs(Stats.chiSquareP(11.070497693516049,5)-0.05)<1e-4);
assert.ok(Math.abs(Stats.chiSquareP(24.995790139728616,15)-0.05)<1e-4);

// Normal CDF / two-sided p.
assert.ok(Math.abs(Stats.twoSidedP(1.959963984540054)-0.05)<1e-4);
assert.equal(Stats.twoSidedP(0),1);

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

// Runs test: alternating sequence has too many runs -> small p.
const alt=Array.from({length:40},(_,i)=>i%2===0);
const altRes=Stats.runs(alt);
assert.equal(altRes.ok,true);
assert.equal(altRes.runs,40);
assert.ok(altRes.stat>0&&altRes.p<1e-6);

// Runs test rejects too-short sample.
assert.equal(Stats.runs([true,false,true]).ok,false);

// Lag-1 autocorrelation: strictly alternating ±1 has negative correlation.
const ac=Stats.autocorr(Array.from({length:60},(_,i)=>i%2?1:-1));
assert.equal(ac.ok,true);
assert.ok(ac.stat<-0.9&&ac.p<1e-6);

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

console.log('Statistical tests (chi-square, runs, autocorr, Bingo18, XSMT): OK');
