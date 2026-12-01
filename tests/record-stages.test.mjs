import test from 'node:test';
import assert from 'node:assert/strict';
import { revisionLaneKeys, visibleRows, storeRows, removedStageRows, countHiddenStages, migrateProjectStages } from '../dist/record-stages.mjs';

const base={spec:{kind:'reading', lanes:['想读','在读','读完']}, laneKeys:['wish','now','done']};
const makeId=()=>{let n=0;return()=> 'lane-'+ ++n;};
test('model-generated pages keep their state without allocating lane identifiers',()=>{
  const p={versions:[{spec:{kind:'generated',title:'计时器',html:'<main></main>'},dataset:'run'}],rows:{run:[]}};
  const before=structuredClone(p);
  migrateProjectStages(p,()=>assert.fail('unexpected lane migration'));
  assert.deepEqual(p,before);
});
const revision=(labels, previous)=>({spec:{kind:'reading',lanes:labels},laneKeys:revisionLaneKeys(labels,previous,makeId())});
const rows=storeRows([{id:'1',stage:0},{id:'2',stage:1},{id:'3',stage:2}],[],base.laneKeys);

test('sorting, renaming, inserting and mixed reorder/rename keep record-stage identity',()=>{
  const reordered=revision(['读完','在读','想读'],base);
  assert.deepEqual(reordered.laneKeys,['done','now','wish']);
  assert.deepEqual(visibleRows(rows,reordered.laneKeys).map(r=>r.stage),[2,1,0]);
  const renamed=revision(['完读','阅读中','稍后读'],reordered);
  assert.deepEqual(renamed.laneKeys,reordered.laneKeys);
  const mixed=revision(['稍后读','完读','正在看','暂缓'],renamed);
  assert.deepEqual(mixed.laneKeys,['wish','done','now','lane-1']);
  assert.deepEqual(rows.map(r=>r.stageKey),['wish','now','done']);
});

test('removing a lane keeps each hidden record reversible across edits and reloads',()=>{
  const smaller=revision(['想读','读完'],base);
  assert.deepEqual(smaller.laneKeys,['wish','done']);
  const projected=visibleRows(rows,smaller.laneKeys);
  assert.deepEqual(projected.map(r=>r.stage),[0,1,1]);
  assert.equal(countHiddenStages(rows,smaller.laneKeys),1);
  projected[1].title='修改这一本的标题';
  const saved=JSON.parse(JSON.stringify(storeRows(projected,rows,smaller.laneKeys)));
  assert.equal(saved[1].stageKey,'now');
  const restored=visibleRows(saved,base.laneKeys);
  assert.equal(restored[1].stage,1);
  assert.equal(restored[1].title,'修改这一本的标题');
  assert.equal(restored[2].stage,2);
});

test('a real move while a lane is hidden or reordered survives later restores',()=>{
  const smaller=revision(['想读','读完'],base);
  const projected=visibleRows(rows,smaller.laneKeys);
  projected[1].stage=0;
  projected.push({id:'4',stage:1});
  const saved=storeRows(projected,rows,smaller.laneKeys);
  assert.deepEqual(saved.map(r=>r.stageKey),['wish','wish','done','done']);
  assert.deepEqual(visibleRows(saved,base.laneKeys).map(r=>r.stage),[0,0,2,2]);
  const reordered=revision(['读完','想读','在读'],base);
  const second=visibleRows(saved,reordered.laneKeys);second[2].stage=2;
  const movedAgain=storeRows(second,saved,reordered.laneKeys);
  assert.equal(visibleRows(movedAgain,base.laneKeys)[2].stage,1);
});

test('legacy data, old restore messages and separate custom datasets stay compatible',()=>{
  const customRow={id:'c',values:{a:'任意内容'}};
  const p={rows:{reading:[{id:'legacy',stage:2}],other:[{id:'x',stage:0}],custom:[customRow]},versions:[
    {spec:base.spec,label:'v1'},
    {spec:{kind:'reading',lanes:['想读','读完']},label:'缩列'},
    {spec:base.spec,label:'恢复 v1'},
    {spec:{kind:'reading',lanes:['未读','读完']},dataset:'other',label:'新项目'},
    {spec:{kind:'custom',fields:[{label:'a'}]},dataset:'custom',label:'字段'}
  ]};
  migrateProjectStages(p,makeId());
  assert.deepEqual(p.versions[0].laneKeys,p.versions[2].laneKeys);
  const k=p.versions[0].laneKeys[2];
  assert.equal(p.rows.reading[0].stageKey,k);
  assert.notEqual(p.rows.other[0].stageKey,k);
  assert.deepEqual(visibleRows(p.rows.reading,p.versions[1].laneKeys),[{id:'legacy',stage:1}]);
  assert.equal(p.rows.custom[0],customRow);
  const snapshot=structuredClone(p);
  migrateProjectStages(p,()=>{throw Error('already migrated');});
  assert.deepEqual(p,snapshot);
});


test('undoing the deletion of a temporarily hidden record restores its canonical lane',()=>{
  const smaller=revision(['想读','读完'],base);
  const projected=visibleRows(rows,smaller.laneKeys);
  const afterDelete=projected.filter(row=>row.id!=='2');
  const deleted=removedStageRows(rows,afterDelete);
  const persisted=storeRows(afterDelete,rows,smaller.laneKeys);
  const undone=storeRows(projected,[...deleted,...persisted],smaller.laneKeys);
  assert.deepEqual(visibleRows(undone,base.laneKeys).map(r=>r.stage),[0,1,2]);
});
