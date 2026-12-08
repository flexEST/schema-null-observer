import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const run = p => spawnSync(process.execPath, ['audit.mjs', p], {encoding:'utf8'});
function snapshot(baseline, candidate, updates={}) {
  return {baseline:'A', candidate:'B', minSamples:1,
    cohorts:{A:baseline,B:candidate}, fields:[{path:['p','x'],kind:'integer',
      maxIncreaseBps:{missing:0,null:0,wrongKind:0}}], ...updates};
}
function audit(i) {
  const dir=mkdtempSync(join(tmpdir(),'schema-null-test-'));
  try {
    const path=join(dir,'input.json');
    writeFileSync(path,typeof i==='string'?i:JSON.stringify(i));
    const r=run(path);
    return [r.status,r.stdout?JSON.parse(r.stdout):null,r.stderr];
  } finally {rmSync(dir,{force:true,recursive:true});}
}
test('demo distinguishes three failure states',()=>{
  const r=run('examples/dispatch.json'), x=JSON.parse(r.stdout);
  assert.equal(r.status,1);
  assert.deepEqual(x.fields[0].counts.candidate,{missing:1,null:1,wrongKind:1,present:1});
  assert.equal(x.fields[1].violations.length,0);
});
test('null parent and leaf are null, but scalar and array parents are wrong kind',()=>{
  const [,x]=audit(snapshot([{p:{x:7}}],[{p:null},{p:{x:null}},{p:1},{p:[{x:9}]},{p:{}},{p:{x:3.5}},{p:{x:0}}]));
  assert.deepEqual(x.fields[0].counts.candidate,{missing:1,null:2,wrongKind:3,present:1});
});
test('strings and numeric zero are type checked, not truth tested',()=>{
  const [code,x]=audit(snapshot([{p:{x:0}}],[{p:{x:'0'}}]));
  assert.equal(code,1);
  assert.equal(x.fields[0].violations[0].state,'wrongKind');
});
test('rates are compared, not raw counts',()=>{
  const [code,x]=audit(snapshot([{}, {p:{x:2}}],[{},{},{p:{x:3}},{p:{x:3}}]));
  assert.equal(code,0);
  assert.equal(x.fields[0].metrics.missing.deltaBps,0);
});
test('threshold equality passes and unrounded excess blocks',()=>{
  const a=snapshot([{p:{x:1}}],[{}, {p:{x:2}}]);
  a.fields[0].maxIncreaseBps.missing=5000;
  assert.equal(audit(a)[0],0);
  a.cohorts.B=Array.from({length:30001},(_,i)=>i<15001?{}:{p:{x:2}});
  const [code,x]=audit(a);
  assert.equal(code,1);
  assert.equal(x.fields[0].metrics.missing.deltaBps,5000);
});
test('small or empty cohorts never masquerade as pass',()=>{
  const [code,x]=audit(snapshot([], [{}],{minSamples:2}));
  assert.equal(code,3);
  assert.equal(x.status,'insufficient_evidence');
  assert.equal(x.fields[0].metrics.missing.baselineBps,null);
  assert.deepEqual(x.fields[0].violations,[]);
});
test('invalid JSON and malformed cohort records return 2 with no report',()=>{
  assert.equal(audit('{')[0],2);
  assert.deepEqual(audit(snapshot([null], [{}])).slice(0,2),[2,null]);
});
test('literal punctuation in path segments is not treated as traversal',()=>{
  const i=snapshot([{'a.b':0}], [{a:{b:0}}]);
  i.fields[0].path=['a.b'];
  assert.equal(audit(i)[1].fields[0].counts.baseline.present,1);
  assert.equal(audit(i)[1].fields[0].counts.candidate.missing,1);
});
test('inherited keys are not mistaken for observations',()=>{
  const i=snapshot([{}], [{}]);
  i.fields[0].path=['constructor'];
  assert.equal(audit(i)[1].fields[0].counts.candidate.missing,1);
});
test('threshold typos and duplicate paths fail closed',()=>{
  const i=snapshot([{}],[{}]);
  i.fields.push(i.fields[0]);
  assert.equal(audit(i)[0],2);
  i.fields.pop();
  i.fields[0].maxIncreaseBps.extra=1;
  assert.equal(audit(i)[0],2);
});
