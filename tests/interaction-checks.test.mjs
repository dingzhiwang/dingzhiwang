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

test('priority acceptance is opt-in and runs on both empty and duplicate historical data',()=>{
  for(const [options,prefix] of [[{},''],[{priority:true},'priority-'],[{priority:false},'no-priority-']]){
    const tests=interactionFixtures('tasks',options);
    assert.deepEqual(tests.map(t=>t.name),[prefix+'empty',prefix+'legacy-duplicates']);
    assert.deepEqual(tests[0].records[0].value,[]);
    assert.deepEqual(JSON.parse(tests[1].records[0].storage.tasks),['同名验收','应保留的原任务','同名验收']);
  }
});

test('priority scenarios reject the old screen, decorative controls, or incorrect discrete options',async()=>{
  const check=vm.runInNewContext('('+runInteractionCheck.toString()+')',{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})});
  function root(select){
    const nodes={'#newTask':{},'#addTask':{},'#taskCount':{textContent:'0 项任务 · 0 项已完成'},'#newTaskPriority':select};
    return {querySelector:q=>nodes[q]??null,querySelectorAll:q=>(q.includes('newTaskPriority')&&select)?[select]:[]};
  }
  await assert.rejects(check(root(null),'tasks','priority-empty',()=>null),/优先级下拉框/);
  await assert.rejects(check(root({tagName:'SPAN'}),'tasks','priority-empty',()=>null),/三个可选择/);
  const wrong={tagName:'SELECT',options:[{value:'high',textContent:'高'},{value:'low',textContent:'低'},{value:'urgent',textContent:'紧急'}]};
  await assert.rejects(check(root(wrong),'tasks','priority-empty',()=>null),/三个可选择/);
  await assert.rejects(check(root(wrong),'tasks','no-priority-empty',()=>null),/取消优先级/);
});

test('native controls with the right selected values cannot pass without matching per-item saved state',async()=>{
  // A renderer can change a native select without the application ever saving
  // that choice. Keep the UI correct and vary only the worker state receipt.
  const realm={getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),Event,
    setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){},setInterval:()=>1,clearInterval(){},
    MutationObserver:class{observe(){} disconnect(){}}};
  const check=vm.runInNewContext('('+runInteractionCheck.toString()+')',realm);
  for(const storageType of ['none','appState','legacyStorage']){
    const options=['high','medium','low'].map((value,i)=>({value,textContent:['高','中','低'][i]}));
    const picker=value=>({tagName:'SELECT',value,options,dispatchEvent(){}});
    const input={value:'',dispatchEvent(){}},select=picker('medium'), rows=[],stored=[];
    const add={click(){
      const key=String(rows.length+1),text=input.value,chosen=picker(select.value);
      rows.push({getAttribute:()=>key,querySelector:q=>q==='label span'?{textContent:text}:chosen});
      stored.push({id:key,text,priority:stored.length===0?chosen.value:'medium'});
    }};
    const root={
      querySelector:q=>({'#newTask':input,'#newTaskPriority':select,'#taskCount':{textContent:'0 项任务 · 0 项已完成'},'#addTask':add})[q]??null,
      querySelectorAll:q=>q==='[data-task-id]'?rows:[]
    };
    let reads=0;
    const read=()=>{
      reads++;
      if(storageType==='none')return null;
      if(storageType==='appState')return {value:{tasks:stored},storage:{}};
      return {value:null,storage:{tasks:JSON.stringify(stored)}};
    };
    const mismatch=storageType==='none'?/新任务「同名验收」.*保存/:/新任务「单独保留的验收任务」.*保存/;
    await assert.rejects(check(root,'tasks','priority-empty',read),mismatch);
    assert.ok(reads>0);
  }
});
