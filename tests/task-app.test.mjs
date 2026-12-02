import test from 'node:test';
import assert from 'node:assert/strict';
import {createTaskStore,renderTaskApp} from '../dist/task-app.mjs';
import {compileGenerated} from '../dist/generated-app.mjs';

function storage(before={}){
  const data=structuredClone(before);
  return {getItem:key=>Object.hasOwn(data,key)?data[key]:null,setItem:(key,value)=>{data[key]=value;}};
}
function flags(model){return model.tasks.map(row=>[row.id,row.text,row.completed]);}

test('V4 string-array records with duplicate names get independent IDs and survive completion, undo, removal and reload',()=>{
  const kv=storage({tasks:JSON.stringify(['Review','Review','检查已完成记录'])});
  const model=createTaskStore(kv);
  const [a,b,c]=model.tasks.map(r=>r.id);
  assert.equal(new Set([a,b,c]).size,3);
  assert.equal(model.tasks[2].completed,false);
  model.setCompleted(a,true);
  model.setCompleted(b,true);
  model.setCompleted(b,false);
  model.remove(c);
  const extra=model.add('Review');assert.notEqual(extra.id,a);
  assert.equal(model.add('   '),null);
  model.save();
  assert.deepEqual(JSON.parse(kv.getItem('tasks')),['Review','Review','Review']);
  assert.deepEqual(flags(createTaskStore(kv)),[[a,'Review',true],[b,'Review',false],[extra.id,'Review',false]]);
  const restored=createTaskStore(kv);
  restored.remove(b);restored.save();
  assert.deepEqual(flags(createTaskStore(kv)),[[a,'Review',true],[extra.id,'Review',false]]);
});

test('old-version edits and deliberate empty arrays win over stale metadata or sample rows',()=>{
  const kv=storage({tasks:JSON.stringify(['旧任务'])});
  const model=createTaskStore(kv);
  const [old]=model.tasks;
  model.setCompleted(old.id,true);model.save();
  // Restored V4 generated app appends to its own legacy key.
  kv.setItem('tasks',JSON.stringify(['旧任务','旧版新增']));
  const updated=createTaskStore(kv);
  assert.deepEqual(updated.tasks.map(t=>[t.text,t.completed]),[['旧任务',true],['旧版新增',false]]);
  assert.equal(updated.tasks[0].id,old.id);
  kv.setItem('tasks','[]');
  assert.deepEqual(createTaskStore(kv,null,['演示任务']).tasks,[]);
});

test('object tasks and envelope metadata remain compatible with old appState and numeric identifiers',()=>{
  let previous={tasks:[{id:7,title:'跟进',done:0,tag:'设计'}],project:'A'};
  const bridge={load:()=>structuredClone(previous),save:value=>{previous=structuredClone(value);}};
  const kv=storage(),model=createTaskStore(kv,bridge);
  model.setCompleted('7',true);
  const next=model.add('按期交付');
  model.save();
  assert.deepEqual(previous.tasks[0],{id:7,title:'跟进',done:1,tag:'设计'});
  assert.equal(previous.project,'A');
  assert.equal(typeof previous.tasks[1].id,'number');
  assert.deepEqual(flags(createTaskStore(kv,bridge)),[['7','跟进',true],[next.id,'按期交付',false]]);
});

test('configurable dark/light HTML carries stable labels and safe plain text into the standalone generated runtime',()=>{
  const html=renderTaskApp({title:'冲刺 <清单>',theme:'dark',accent:'#347a62',placeholder:'新增',addLabel:'收录',emptyText:'第一项',initialTasks:[{text:'</script><b>',completed:true}]});
  assert.equal((html.match(/<\/script>/g)||[]).length,1);
  assert.match(html,/<title>冲刺 &lt;清单&gt;<\/title>/);
  assert.match(html,/color-scheme:dark/);
  assert.match(html,/#347a62/);
  assert.match(html,/id="addTask">收录/);
  assert.match(html,/id="taskEmpty">第一项/);
  for(const filter of ['all','active','completed']) assert.ok(html.includes('data-task-filter="'+filter+'"'));
  assert.match(compileGenerated(html,{embedded:false}),/sandbox="allow-scripts"/);
  assert.match(renderTaskApp({accent:'invalid'}),/--accent:#315f50;--accent-ink:#ffffff/);
  assert.match(renderTaskApp({accent:'#ffff00'}),/--accent-ink:#000000/);
});
