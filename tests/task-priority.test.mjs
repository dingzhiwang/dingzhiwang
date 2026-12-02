import test from 'node:test';
import assert from 'node:assert/strict';
import {readPriorityRequest, isRetryFeedback, priorityForTurn} from '../dist/task-priority.mjs';
import {componentForRequest, buildInteractiveApp} from '../dist/interactive-apps.mjs';
import {createTaskStore} from '../dist/task-app.mjs';

const user=text=>({role:'user',text});
const assistant=text=>({role:'assistant',text});
const controls=spec=>spec.html.split('<script>')[0].includes('id="newTaskPriority"');
const quick=(prompt,previous,priority)=>buildInteractiveApp({kind:'tasks',prompt,mode:'quick',previous,priority});
const model=(prompt,generate,previous)=>buildInteractiveApp({kind:'tasks',prompt,mode:'model',previous,generate,signal:new AbortController().signal});

test('explicit priority instructions distinguish requesting a missing control, removing it, and leaving it alone',()=>{
  for(const text of ['为每个任务增加优先级','怎么还是没有优先级？','别再移除任务的优先级','Enable task priorities','优先级不要移除',"Don't disable task priorities"])
    assert.equal(readPriorityRequest(text),true,text);
  for(const text of ['去掉每个任务的优先级','先不要加优先级','把优先级字段移除','任务优先级不用了','关闭任务优先级','Hide task priorities','优先级还是没有去掉'])
    assert.equal(readPriorityRequest(text),false,text);
  for(const text of ['换成蓝色','别改优先级，把标题改成周五','优先级保持原样，调整主题','给笔记增加标签'])
    assert.equal(readPriorityRequest(text),undefined,text);
});

test('short follow-up complaints inherit the most recent substantive user instruction only',()=>{
  const first='为任务加优先级',remove='不要显示优先级';
  const history=[user(first),assistant('已生成任务清单'),user('还是没有'),assistant('本轮未生成新版本')];
  for(const phrase of ['还是没看到','我还没看见啊','怎么还是看不到？','没有任何变化。','请再试一次','还是一样','still missing']){
    assert.equal(isRetryFeedback(phrase),true,phrase);
    assert.equal(priorityForTurn(phrase,history),true,phrase);
    assert.equal(priorityForTurn(phrase,[...history,user(remove),user('还是没看到')]),false,phrase);
    assert.equal(priorityForTurn(phrase),undefined,phrase);
  }
  assert.equal(priorityForTurn(remove,history),false);
  assert.equal(priorityForTurn(first,[user(remove)]),true);
  assert.equal(priorityForTurn('还是没看到',[...history,user('改成蓝色'),assistant('已新增任务优先级')]),undefined);
  for(const text of ['还是没看到完成按钮','还是没看到标题变化','重新做一个番茄钟','换成浅色','']){
    assert.equal(isRetryFeedback(text),false,text);
    assert.equal(priorityForTurn(text,history),undefined,text);
  }
  assert.equal(priorityForTurn('还是没看到',[assistant(first),null,user(undefined)]),undefined);
  assert.equal(priorityForTurn('还是没看到',[user(first),{},user(' ')]),true);
});

test('first request and legacy sources route to task controls while kanban, ordinary projects and unrelated edits keep their routes',()=>{
  const legacy={kind:'generated',title:'我的应用',html:'<h1>待办任务清单</h1>'};
  assert.equal(componentForRequest('做一个带优先级的任务清单'), 'tasks');
  assert.equal(componentForRequest('还是没看到',legacy,[user('任务优先级没显示')]), 'tasks');
  assert.equal(componentForRequest('再试一次',null,[user('做一个带优先级的待办')]), 'tasks');
  assert.equal(componentForRequest('还是没看到'), null);
  assert.equal(componentForRequest('做一个按优先级管理的任务看板'), null);
  assert.equal(componentForRequest('设置优先级',{kind:'board'}), null);
  assert.equal(componentForRequest('再试一次',{kind:'generated',title:'阅读记录',html:'<h1>阅读记录</h1>'}), null);
});

test('quick creation, inherited feedback, unrelated revisions and explicit removal compile the expected controls',async()=>{
  const initial=(await quick('做个待办清单')).spec;
  assert.equal(controls(initial),false);
  const add='增加高、中、低优先级';
  const inferred=priorityForTurn('还是没看到',[user(add),user('没加上')]);
  const changed=(await quick('还是没看到',initial,inferred)).spec;
  const named=(await quick('改名为「周五清单」',changed)).spec;
  const removed=(await quick('去掉任务优先级',named)).spec;
  assert.equal(controls(changed),true);
  assert.equal(controls(named),true);
  assert.equal(named.title,'周五清单');
  assert.equal(controls(removed),false);
  assert.equal(controls((await quick('改成深色',removed)).spec),false);
  assert.equal(initial.component.config.priority,undefined);
  assert.equal(changed.component.config.priority,true);
});

test('low-quality model settings cannot silently discard explicit priority or override removal',async()=>{
  const seen=[];
  const result=await model('给每条任务添加优先级',async req=>{
    seen.push(req);
    return seen.length===1?'not JSON':'{"priority":false,"title":12,"initialTasks":"bad"}';
  });
  assert.equal(seen.length,2);
  assert.match(seen[1].repairNote,/JSON/);
  assert.equal(result.spec.component.config.priority,true);
  assert.equal(controls(result.spec),true);
  const disabled=await model('移除优先级',async()=>'{"priority":true}',result.spec);
  assert.equal(controls(disabled.spec),false);
  const preserved=await model('主题改为深色',async()=>'{"priority":false}',result.spec);
  assert.equal(controls(preserved.spec),true);
  await assert.rejects(model('添加任务优先级',async()=>'[]',disabled.spec),/未创建版本/);
  assert.equal(controls(disabled.spec),false);
});

test('freeform signal allows the separate HTML generator to handle unsupported requests without changing the current app',async()=>{
  const prior=(await quick('任务清单支持优先级')).spec;
  const original=structuredClone(prior);
  let called=false;
  const result=await model('加一个折线图，保持优先级',async({component})=>{
    called=true;assert.equal(component.config.priority,true);
    return '{"freeform":true}';
  },prior);
  assert.ok(called);
  assert.equal(result,null);
  assert.deepEqual(prior,original);
  assert.equal(componentForRequest('增加优先级',{kind:'generated',title:'列表',behavior:'tasks',html:'<h1>列表</h1>'}), 'tasks');
});

test('enabling on an older generated task app preserves its name and round-trips legacy duplicates and completion data',async()=>{
  const old={kind:'generated',title:'周五待办',html:'<h1>待办任务清单</h1>'};
  const v6=(await quick('增加任务优先级',old)).spec;
  assert.equal(v6.title,old.title);
  assert.equal(controls(v6),true);
  const previous={tasks:[{id:8,title:'跟进',done:1,project:'P'},{id:9,title:'跟进',done:0,project:'Q'}],group:'W'};
  let current=structuredClone(previous);
  const bridge={load:()=>current,save:value=>{current=value;}};
  const values=new Map();
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const store=createTaskStore(storage,bridge);
  store.setPriority('9','high');
  store.save();
  assert.deepEqual(current,previous);
  const reread=createTaskStore(storage,bridge);
  assert.deepEqual(reread.tasks.map(row=>[row.id,row.completed,row.priority]),[['8',true,'medium'],['9',false,'high']]);
});
