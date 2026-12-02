import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { interactionFixtures, runInteractionCheck } from '../dist/interaction-checks.mjs';
import { slide2048 } from '../dist/game-2048.mjs';

test('2048 scenarios isolate four corner-oriented merges, each independent of other runs', () => {
  const cases=interactionFixtures('2048');
  assert.deepEqual(cases.map(c=>c.name),['left','right','up','down']);
  for(const {name,records} of cases){
    assert.equal(records.length,1);assert.equal(records[0].id,'app-state');
    const source=records[0].value;
    const moved=slide2048(source.board,name);
    assert.equal(source.score+moved.gained,32);
    assert.deepEqual(moved.board.filter(Boolean),[4,4,4,4]);
  }
  cases[0].records[0].value.board[0]=2048;
  assert.equal(interactionFixtures('2048')[0].records[0].value.board[0],2);
});

test('task checks cover empty persisted data and the earlier string-array layout with duplicate labels', () => {
  const [fresh,migrated]=interactionFixtures('tasks');
  assert.deepEqual(fresh.records[0].value,[]);
  assert.deepEqual(JSON.parse(migrated.records[0].storage.tasks),['同名验收','应保留的原任务','同名验收']);
  assert.deepEqual(interactionFixtures('other'),[]);
});

test('the serialized runner can be constructed in an independent realm and rejects unknown scenarios', async () => {
  const check=vm.runInNewContext('('+runInteractionCheck.toString()+')');
  await assert.rejects(check({},'tasks','unrecognized'),/未知任务验收样例/);
  await assert.rejects(check({},'2048','unrecognized'),/未知棋盘验收样例/);
});
