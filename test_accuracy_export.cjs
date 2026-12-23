'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const dir=__dirname;
const elements={accuracyRows:{innerHTML:''},accuracyStatus:{textContent:''}};
const ways={};
for(let a=1;a<=6;a++)for(let b=1;b<=6;b++)for(let c=1;c<=6;c++)ways[a+b+c]=(ways[a+b+c]||0)+1;
const context={Blob,TextEncoder,document:{getElementById:id=>elements[id]},esc:x=>String(x),T:Array.from({length:16},(_,i)=>i+3),ways,type:()=>''};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(dir,'stats.js'),'utf8')+';this.Stats=Stats',context);
vm.runInContext(fs.readFileSync(path.join(dir,'lab10.js'),'utf8')+';this.lab=Lab10',context);
vm.runInContext(fs.readFileSync(path.join(dir,'exports.js'),'utf8')+';this.exports=Export11',context);
const lab=context.lab, exporter=context.exports;
lab.issues=[];lab.feed={conflicts:[]};

const base=lab.baseline();
assert.ok(Math.abs(base.sum-9.284979423868316)<1e-10);
assert.ok(Math.abs(base.combo-2.1347736625514417)<1e-10);
assert.ok(Math.abs(base.match-1.0979938271604943)<1e-10);
const draws=[{id:'1234568',date:'01/12/2026',nums:[1,2,2],sum:5},
 {id:'1234569',date:'01/12/2026',nums:[3,2,1],sum:6}];
const receipts=[{target_id:'1234568',base_id:'1234567',nums:[1,1,2],sum:4,saved_at:'2026-12-01T00:00:00Z'},
 {target_id:'1234569',base_id:'1234568',nums:[1,2,3],sum:6,saved_at:'2026-12-01T00:01:00Z'},
 {target_id:'1234570',base_id:'1234569',nums:[4,5,6],sum:15,saved_at:'2026-12-01T00:02:00Z'}];
const a=lab.accuracy(draws,receipts);
assert.equal(a.n,2);assert.equal(a.total,1);assert.equal(a.combo,1);assert.equal(a.mean,2.5);
assert.equal(a.ciMethod,'Clopper–Pearson chính xác / Student-t');
// Exact Clopper-Pearson 95% CI for 1/2 is [1.2579%, 98.7421%].
assert.ok(Math.abs(a.ciTotal[0]-1.2579117096094933)<1e-7);
assert.ok(Math.abs(a.ciTotal[1]-98.74208829039051)<1e-7);
assert.equal(lab.accuracy(draws,[]).n,0);
// Index cache updates when the array reference is mutated at the head.
assert.equal(lab.outcome(receipts[0],draws).state,'compared');
const mutated=[{id:'1234568',date:'01/12/2026',nums:[6,6,6],sum:18},draws[1]];
assert.equal(lab.outcome(receipts[0],mutated).total,false);
// CSV preserves plain negative numbers/percentages while quoting formula injection.
assert.equal(exporter.csvCell('-1,23%'),'"-1,23%"');
assert.equal(exporter.csvCell('=SUM(A1:A2)'),'"\'=SUM(A1:A2)"');
assert.equal(exporter.csvCell('+cmd'),'"\'+cmd"');
assert.equal(exporter.csvCell('-cmd'),'"\'-cmd"');

lab.renderAccuracy(draws,receipts);
assert.match(elements.accuracyStatus.textContent,/2\/30/);
assert.equal((elements.accuracyRows.innerHTML.match(/chưa đủ mẫu/g)||[]).length,4);
const sheets=exporter.datasets(draws,receipts);
assert.deepEqual(Array.from(sheets,s=>s.name),['Lich su','Thong ke','Doi chieu','Ty le']);
assert.equal(sheets[3].rows[1][1],0.5);
assert.equal(sheets[3].rows[3][1],2.5);
assert.match(exporter.csv(exporter.csvSheet(sheets[3])),/50,00%/);
assert.equal(exporter.datasets(draws,[])[3].rows[1][1],'');
(async()=>{
 const bytes=new Uint8Array(await exporter.xlsx(sheets).arrayBuffer());
 const content=new TextDecoder().decode(bytes);
 assert.match(content,/<sheet name="Ty le" sheetId="4"/);
 assert.match(content,/<c r="B2" s="2"><v>0\.5<\/v><\/c>/);
 assert.match(content,/<c r="B4" s="0"><v>2\.5<\/v><\/c>/);
 console.log('Baseline, matched samples, CSV safety, four-sheet Excel: OK');
})().catch(e=>{console.error(e);process.exitCode=1});
