import {limitAppTitle} from './title-edit.mjs';
// The same state adapter runs in the generated Worker, a standalone file and unit tests.
export function createTaskStore(storage, appState, initialTasks = []) {
  const metadataKey = 'looplane.task-list.v1';
  const names = ['tasks', 'todos', 'taskList', 'todoList'];
  const textKeys = ['text', 'title', 'name', 'label', 'task', 'content'];
  const flags = ['completed', 'done', 'isCompleted', 'isDone', 'checked', 'status'];
  const priorityKeys = ['priority', 'priorityLevel', 'priority_level', '优先级'];
  const priorityBackupKey = 'looplane.task-priorities.v1';
  function priorityOf(value) {
    if (typeof value!=='string') return null;
    const label=value.trim().toLowerCase();
    if (['high','高','高优先级'].includes(label)) return 'high';
    if (['medium','normal','中','中优先级','普通'].includes(label)) return 'medium';
    if (['low','低','低优先级'].includes(label)) return 'low';
    return null;
  }
  function legacyPriority(previous,priority) {
    if (priorityOf(previous)===priority) return previous;
    if (typeof previous==='string' && /[高中低普]/u.test(previous)) {
      return {high:'高',medium:'中',low:'低'}[priority]+(previous.endsWith('优先级')?'优先级':'');
    }
    if (typeof previous==='string' && previous===previous.toUpperCase()) return priority.toUpperCase();
    return priority;
  }
  const readJSON = key => {
    try { return JSON.parse(storage?.getItem(key) ?? 'null'); } catch { return null; }
  };
  function unpack(value) {
    if (Array.isArray(value)) return {rows:value, field:null};
    if (value && typeof value === 'object') {
      const field=names.find(key=>Array.isArray(value[key]));
      if (field) return {rows:value[field], field};
    }
    return null;
  }
  const labelKey = item => textKeys.find(key=>typeof item?.[key]==='string');
  const flagKey = item => flags.find(key=>item && Object.hasOwn(item,key));
  const doneFlag = value => value===true || value===1 || /^(?:true|1|done|completed|finished|已完成)$/i.test(String(value));
  const idOf = item => item && typeof item==='object' && ['number','string'].includes(typeof item.id) ? String(item.id) : '';
  const legacySources=[];
  function probe(value, key) {
    const parsed=unpack(value);
    if (parsed && parsed.rows.every(item=>typeof item==='string'||!!labelKey(item))) {
      legacySources.push({...parsed,value,key});
    }
  }
  // V4 wrote JSON.stringify(string[]) under "tasks", never a completion flag.
  for (const name of names) probe(readJSON(name),name);
  try {probe(appState?.load(null),null);} catch { /* A direct file may have no appState. */ }

  const stored=readJSON(metadataKey);
  // Earlier component versions omit priority when they rewrite their metadata.
  const previousPriorities=readJSON(priorityBackupKey) || {};
  const cached=Array.isArray(stored?.tasks)?stored.tasks.filter(item=>item && typeof item.id==='string' && typeof item.text==='string'):[];
  const link=legacySources.find(item=>item.key===stored?.source) || legacySources[0];
  const incoming=link?.rows ?? (cached.length || stored ? cached : initialTasks);
  const used=new Set(), byId=new Map(), byText=new Map(), original=new Map();
  for (const saved of cached) {
    byId.set(saved.id,saved);
    const group=byText.get(saved.text)||[];group.push(saved);byText.set(saved.text,group);
  }
  const tasks=incoming.map((item,index)=>{
    const text=typeof item==='string' ? item : item[labelKey(item)];
    const id=idOf(item);
    const match=(id && byId.get(id)) || (byText.get(text)||[]).find(other=>!used.has(other.id));
    let key=id&&!used.has(id)?id:match?.id;
    if (!key || used.has(key)) {
      key='legacy-'+(index+1);
      while (used.has(key)||byId.has(key)) key+='-';
    }
    used.add(key);
    const flag=flagKey(item);
    const priorityKey=priorityKeys.find(key=>priorityOf(item?.[key]));
    const priority=(priorityKey && priorityOf(item[priorityKey])) || priorityOf(match?.priority) ||
      priorityOf(previousPriorities[key]) || 'medium';
    if (link) original.set(key,item);
    return {id:key,text,completed:flag?doneFlag(item[flag]):match?.completed===true,priority};
  });
  function legacyFlag(old,done,key) {
    if (typeof old==='number') return done?1:0;
    if (typeof old==='string' && /^(true|false|0|1)$/i.test(old)) return /^(0|1)$/.test(old)?String(Number(done)):String(done);
    if (key==='status') {
      if (/[\u3400-\u9fff]/u.test(String(old))) return done?'已完成':'未完成';
      return done?'completed':'pending';
    }
    return done;
  }
  function save() {
    // Keep old object/array-shaped state readable after restoring an old version.
    // Its original records keep extra fields, and string arrays keep their titles.
    const shape=link?.rows.find(row=>row && typeof row==='object');
    const legacy=tasks.map(task=>{
      const prior=original.get(task.id);
      if (typeof prior==='string' || (!prior && !shape)) return task.text;
      const source=prior || shape;
      const row=prior?{...prior}:{};
      row[labelKey(source) || 'text']=task.text;
      const flag=flagKey(source) || 'completed';
      row[flag]=legacyFlag(source[flag],task.completed,flag);
      const priorityKey=priorityKeys.find(field=>priorityOf(source[field]));
      if (priorityKey) row[priorityKey]=legacyPriority(source[priorityKey],task.priority);
      if (row.id===undefined) row.id=typeof source.id==='number'?Number(task.id):task.id;
      original.set(task.id,row);
      return row;
    });
    const key=link ? link.key : 'tasks';
    const value=link?.field ? {...link.value,[link.field]:legacy} : legacy;
    if (!storage) throw new Error('浏览器存储不可用。');
    if (key===null) appState.save(value);
    else storage.setItem(key,JSON.stringify(value));
    storage.setItem(metadataKey,JSON.stringify({source:key,tasks}));
    const overrides=tasks.filter(task=>task.priority!=='medium');
    const backup=JSON.stringify(Object.fromEntries(overrides.map(task=>[task.id,task.priority])));
    const saved=storage.getItem(priorityBackupKey);
    if ((overrides.length || saved) && backup!==saved) storage.setItem(priorityBackupKey,backup);
  }
  return {
    tasks,
    add(value,priority='medium'){
      const text=String(value??'').trim();
      if (!text) return null;
      let id;
      if (link?.rows.some(item=>typeof item?.id==='number')) {
        let next=Date.now();
        while(used.has(String(next))) next++;
        id=String(next);
      } else {
        do { id=globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2); } while(used.has(id));
      }
      const item={id,text,completed:false,priority:priorityOf(priority) || 'medium'};
      used.add(id);tasks.push(item);return item;
    },
    setCompleted(id,completed){
      const item=tasks.find(row=>row.id===id);if(item)item.completed=completed===true;return item;
    },
    setPriority(id,value){
      const item=tasks.find(row=>row.id===id);
      const priority=priorityOf(value);
      if(item && priority)item.priority=priority;
      return item;
    },
    remove(id){
      const index=tasks.findIndex(item=>item.id===id);
      if(index<0)return false;
      tasks.splice(index,1);original.delete(id);return true;
    },
    save
  };
}

function startTaskApp(config) {
  let storage;
  try {storage=window.localStorage;} catch { /* A disabled storage area still allows session-only editing. */ }
  const store=createTaskStore(storage,window.appState,config.initialTasks);
  const byId=id=>document.getElementById(id);
  const list=byId('tasks'), editor=byId('newTask'), note=byId('taskNotice');
  const newPriority=byId('newTaskPriority');
  const rows=new Map(), filters=Array.from(document.querySelectorAll('[data-task-filter]'));
  const emptyText=byId('taskEmpty').textContent;
  let filter='all';
  function persist(){
    try {store.save();note.textContent='';}
    catch {note.textContent='浏览器未能保存这次修改。当前页面仍可继续使用。';}
  }
  function summary(){
    const done=store.tasks.filter(item=>item.completed).length;
    byId('taskCount').textContent=store.tasks.length+' 项任务 · '+done+' 项已完成';
    let visible=0;
    for(const task of store.tasks){
      const row=rows.get(task.id);
      const hidden=filter!=='all' && task.completed!==(filter==='completed');
      if(row && row.hidden!==hidden) row.hidden=hidden;
      if(!hidden)visible++;
    }
    const empty=byId('taskEmpty');
    empty.hidden=visible>0;
    if(!visible)empty.textContent=filter==='active'?'没有待完成的任务。':filter==='completed'?'没有已完成的任务。':emptyText;
  }
  function appendTask(task){
    const row=document.createElement('li');
    row.setAttribute('data-task-id',task.id);
    const label=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';check.setAttribute('data-task-toggle','');
    const text=document.createElement('span');text.textContent=task.text;
    const remove=document.createElement('button');
    remove.type='button';remove.setAttribute('data-task-delete','');remove.textContent='删除';
    remove.setAttribute('aria-label','删除「'+task.text+'」');
    function appearance(){
      check.checked=task.completed;
      check.setAttribute('aria-label',(task.completed?'取消完成':'标记完成')+'「'+task.text+'」');
      row.classList.toggle('completed',task.completed);
    }
    check.addEventListener('change',()=>{
      store.setCompleted(task.id,check.checked);appearance();summary();persist();
      if(row.hidden)filters.find(b=>b.getAttribute('data-task-filter')===filter)?.focus();
    });
    remove.addEventListener('click',()=>{
      if(!store.remove(task.id))return;
      rows.delete(task.id);row.remove();summary();persist();editor.focus();
    });
    rows.set(task.id,row);appearance();label.append(check,text);row.append(label);
    if(newPriority){
      const select=document.createElement('select');
      select.setAttribute('data-task-priority','');
      select.setAttribute('aria-label','「'+task.text+'」的优先级');
      select.innerHTML=newPriority.innerHTML;
      select.value=task.priority;
      select.addEventListener('change',()=>{store.setPriority(task.id,select.value);persist();});
      row.append(select);
    }
    row.append(remove);list.append(row);
  }
  function add(){
    const item=store.add(editor.value,newPriority?.value);
    if(!item){editor.focus();return;}
    appendTask(item);editor.value='';
    if(newPriority)newPriority.value='medium';
    summary();persist();editor.focus();
  }
  byId('addTask').addEventListener('click',add);
  for(const button of filters){
    button.addEventListener('click',()=>{
      filter=button.getAttribute('data-task-filter');
      for(const option of filters)option.setAttribute('aria-pressed',String(option===button));
      summary();
    });
  }
  editor.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();add();}});
  for(const item of store.tasks)appendTask(item);
  summary();
}

const esc = value=>value.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const plain=(value,fallback,limit=120)=>typeof value==='string' && value.trim() ? value.trim().slice(0,limit) : fallback;

export function renderTaskApp(config={}) {
  config=config && typeof config==='object'?config:{};
  const title=limitAppTitle(config.title,'待办任务清单');
  const accent=/^#[a-f\d]{6}$/i.test(config.accent)?config.accent:'#315f50';
  const [red,green,blue]=accent.slice(1).match(/../g).map(pair=>{
    const channel=parseInt(pair,16)/255;
    return channel<=0.04045 ? channel/12.92 : ((channel+0.055)/1.055)**2.4;
  });
  const accentInk=0.2126*red+0.7152*green+0.0722*blue>0.179?'#000000':'#ffffff';
  const dark=config.theme==='dark';
  const initialTasks=(Array.isArray(config.initialTasks)?config.initialTasks:[]).slice(0,80).map(item=>{
    if(typeof item==='string')return plain(item,'');
    if(!item || typeof item!=='object')return '';
    const text=plain(item.text || item.title,'');
    return text ? {text,completed:item.completed===true,priority:plain(item.priority,'medium',16)} : '';
  }).filter(Boolean);
  const priorityControl=config.priority===true ?
    '<select id="newTaskPriority" aria-label="新任务优先级"><option value="high">高优先级</option><option value="medium" selected>中优先级</option><option value="low">低优先级</option></select>' : '';
  const options=JSON.stringify({initialTasks}).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="looplane-component" content="task-list-v1"><title>${esc(title)}</title>
<style>
:root{color-scheme:${dark?'dark':'light'};--paper:${dark?'#19251e':'#f1f4ee'};--card:${dark?'#26342b':'#ffffff'};--ink:${dark?'#eff5ed':'#202d25'};--quiet:${dark?'#c2ccc1':'#526454'};--line:${dark?'#506454':'#c6d1c5'};--accent:${accent};--accent-ink:${accentInk}}
*{box-sizing:border-box}body{background:var(--paper);margin:0;color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:48rem;margin:0 auto;padding:clamp(20px,5vw,52px) clamp(14px,4vw,34px)}h1{margin:0;font-size:clamp(1.8rem,6vw,3rem);line-height:1.15;overflow-wrap:anywhere}p{color:var(--quiet)}input,button{font:inherit}button{cursor:pointer;border:1px solid var(--line);border-radius:7px;padding:7px 12px}button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.entry{display:flex;gap:8px;margin:22px 0 15px}#newTask{color:var(--ink);background:var(--card);min-width:0;flex:1;padding:9px;border:1px solid var(--line);border-radius:7px}#addTask{background:var(--accent);color:var(--accent-ink);font-weight:650}ul{margin:0;padding:0;list-style:none}li{display:flex;align-items:center;gap:12px;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);margin:8px 0}li label{display:flex;align-items:center;gap:10px;min-width:0;flex:1;cursor:pointer}li span{overflow-wrap:anywhere}li input{accent-color:var(--accent);width:19px;height:19px;flex-shrink:0}li.completed span{text-decoration:line-through;color:var(--quiet)}li button{background:transparent;color:var(--quiet);font-size:.875rem}#taskNotice{font-size:.875rem}
[hidden]{display:none!important}.task-filters{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}.task-filters button{background:var(--card);color:var(--quiet);font-size:.875rem}.task-filters button[aria-pressed="true"]{background:var(--ink);color:var(--card);border-color:var(--ink)}
select{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:7px;padding:6px;max-width:100%}select:focus-visible{outline:3px solid var(--accent);outline-offset:2px}li select{font-size:.875rem}@media(max-width:430px){.entry:has(#newTaskPriority){flex-wrap:wrap}.entry:has(#newTaskPriority) #newTask{flex:0 0 100%}li:has([data-task-priority]){gap:6px}}
</style></head><body><main data-task-component="v1"><h1>${esc(title)}</h1><p id="taskCount"></p><div class="entry"><input id="newTask" type="text" aria-label="任务名称" placeholder="${esc(plain(config.placeholder,'输入任务名称'))}" maxlength="240">${priorityControl}<button type="button" id="addTask">${esc(plain(config.addLabel,'添加任务',24))}</button></div><div class="task-filters" role="group" aria-label="按任务状态筛选"><button type="button" data-task-filter="all" aria-pressed="true">全部</button><button type="button" data-task-filter="active" aria-pressed="false">待完成</button><button type="button" data-task-filter="completed" aria-pressed="false">已完成</button></div><ul id="tasks" aria-label="任务列表"></ul><p id="taskEmpty">${esc(plain(config.emptyText,'还没有任务，输入名称即可添加。'))}</p><p id="taskNotice" role="status"></p></main><script>
${createTaskStore.toString()}
(${startTaskApp.toString()})(${options});
</script></body></html>`;
}
