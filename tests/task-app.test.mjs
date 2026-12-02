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

test('priority is opt-in and offers high, medium and low when enabled',()=>{
  const markup=options=>renderTaskApp(options).split('<script>')[0];
  for(const priority of [undefined,false,'true']) {
    assert.doesNotMatch(markup({priority}),/<select id="newTaskPriority"/);
  }
  assert.match(markup({priority:true}),/<select id="newTaskPriority" aria-label="新任务优先级"><option value="high">高优先级<\/option><option value="medium" selected>中优先级<\/option><option value="low">低优先级/);
});

test('priorities on duplicate strings survive independent edits, deletion, reload, and an earlier version rewriting metadata',()=>{
  const kv=storage({tasks:'["同名","同名"]'}),store=createTaskStore(kv);
  const [a,b]=store.tasks;
  assert.deepEqual(store.tasks.map(t=>t.priority),['medium','medium']);
  store.setPriority(a.id,'high');
  store.setPriority(b.id,'low');
  store.setCompleted(b.id,true);
  const newTask=store.add('同名','low');
  store.remove(a.id);store.save();
  const expected=[[b.id,true,'low'],[newTask.id,false,'low']];
  const fields=store=>store.tasks.map(t=>[t.id,t.completed,t.priority]);
  assert.deepEqual(fields(createTaskStore(kv)),expected);
  const old=JSON.parse(kv.getItem('looplane.task-list.v1'));
  old.tasks=old.tasks.map(({id,text,completed})=>({id,text,completed}));
  kv.setItem('looplane.task-list.v1',JSON.stringify(old));
  assert.deepEqual(fields(createTaskStore(kv)),expected);
  const edited=createTaskStore(kv);
  edited.setPriority(b.id,'medium');edited.setPriority(newTask.id,'unsupported');edited.save();
  assert.deepEqual(fields(createTaskStore(kv)),[[b.id,true,'medium'],[newTask.id,false,'low']]);
  assert.deepEqual(JSON.parse(kv.getItem('tasks')),['同名','同名']);
});

test('known legacy priority fields retain their value convention and unrelated data',()=>{
  const kv=storage({tasks:JSON.stringify([
    {id:'a',title:'审稿',priority:'HIGH',status:'completed',note:'保留'},
    {id:'b',title:'回信',优先级:'低优先级',done:false},
    {id:'c',title:'打样',priorityLevel:'normal',done:false},
    {id:'d',title:'联络',priority:'需团队讨论',done:false}
  ])});
  const store=createTaskStore(kv);
  assert.deepEqual(store.tasks.map(t=>t.priority),['high','low','medium','medium']);
  store.setPriority('a','low');store.setPriority('b','high');store.setPriority('d','high');store.save();
  const [a,b,c,d]=JSON.parse(kv.getItem('tasks'));
  assert.deepEqual(a,{id:'a',title:'审稿',priority:'LOW',status:'completed',note:'保留'});
  assert.equal(b.优先级,'高优先级');
  assert.equal(c.priorityLevel,'normal');
  assert.equal(d.priority,'需团队讨论');
  assert.deepEqual(createTaskStore(kv).tasks.map(t=>t.priority),['low','high','medium','high']);
});
