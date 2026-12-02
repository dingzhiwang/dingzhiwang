// Every case receives a disposable, isolated state. No visitor records are needed.
export function interactionFixtures(kind, options = {}) {
  const stateRecord = (value, storage = {}) => [{id:'app-state', value, storage}];
  if (kind === 'tasks') {
    const prefix=options.priority===true?'priority-':options.priority===false?'no-priority-':'';
    return [
      {name:prefix+'empty',records:stateRecord([])},
      {name:prefix+'legacy-duplicates',records:stateRecord(null,{tasks:JSON.stringify(['同名验收','应保留的原任务','同名验收'])})}
    ];
  }
  if (kind !== '2048') return [];
  const boards = {
    left:  [2,2,4,0, 2,2,2,2, 0,0,0,0, 0,0,0,0],
    right: [0,4,2,2, 2,2,2,2, 0,0,0,0, 0,0,0,0],
    up:    [2,2,0,0, 2,2,0,0, 4,2,0,0, 0,2,0,0],
    down:  [0,2,0,0, 4,2,0,0, 2,2,0,0, 2,2,0,0]
  };
  return Object.entries(boards).map(([name,board])=>({name,records:stateRecord({game:'2048',version:1,board,score:20,best:24,moves:3})}));
}

// This function is stringified into the staging renderer. Keep all dependencies
// inside it. Operations interact with real controls, while results cross the
// asynchronous Worker/DOM boundary. Each check waits for its final visible state.
export async function runInteractionCheck(root, kind, name, readState) {
  const query=selector=>root.querySelector(selector);
  const all=selector=>Array.from(root.querySelectorAll(selector));
  const visible=el=>{
    if(!el)return false;
    for(let n=el;n;n=n.parentElement){
      const style=getComputedStyle(n);
      if(n.hidden||style.display==='none'||style.visibility==='hidden'||style.opacity==='0')return false;
    }
    return true;
  };
  const control=(selector,description,scope=root)=>{
    const el=scope.querySelector(selector);
    if(!visible(el)||el.disabled)throw new Error('交互验收：找不到可用的'+description+'。');
    return el;
  };
  function waitFor(predicate, description) {
    if(predicate())return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const stop=()=>{
        clearTimeout(timeout);clearInterval(poll);observer.disconnect();
      };
      const verify=()=>{
        try{if(predicate()){stop();resolve();}}
        catch(err){stop();reject(err);}
      };
      const observer=new MutationObserver(verify);
      const poll=setInterval(verify,70);
      const timeout=setTimeout(()=>{stop();reject(new Error('交互验收未通过：'+description+'。'));},2000);
      observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true});
      verify();
    });
  }
  if(kind==='title'){
    const exact=node=>visible(node) && node.textContent.trim()===name;
    const headings=all('h1,h2,h3,[role="heading"],[id]').filter(visible);
    const primary=headings.find(node=>node.matches('h1,[role="heading"][aria-level="1"]')) ??
      headings.find(node=>/^(?:(?:app|game|page|main)[-_]?)?title$/iu.test(node.id)) ??
      headings.find(node=>node.matches('h2,h3,[role="heading"]'));
    const matches=node=>exact(node) || Array.from(node.childNodes).some(child=>
      child.nodeType===3 ? visible(node) && child.textContent.trim()===name : child.nodeType===1 && exact(child));
    if(root.ownerDocument.title!==name || !primary || !matches(primary))
      throw new Error('标题验收失败：预览中的页面名称或可见主标题与要求不一致。');
    return;
  }
  if(kind==='2048'){
    const retained={
      left:[0,1,4,5],right:[2,3,6,7],up:[0,1,4,5],down:[8,9,12,13]
    };
    if(!Object.hasOwn(retained,name))throw new Error('未知棋盘验收样例。');
    const cells=all('[data-cell]').sort((a,b)=>Number(a.dataset.cell)-Number(b.dataset.cell));
    const numbers=()=>cells.map(el=>Number(el.textContent.trim()||0));
    const readable=()=>cells.every(el=>visible(el)&&el.dataset.value===String(Number(el.textContent.trim()||0)));
    const score=()=>Number(query('#game-score')?.textContent);
    await waitFor(()=>cells.length===16&&readable()&&score()===20,'固定棋盘应有 16 格并从 20 分开始');
    const board=control('#game-board','棋盘');
    board.focus();
    const key='Arrow'+name[0].toUpperCase()+name.slice(1);
    board.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,bubbles:true,cancelable:true}));
    await waitFor(()=>{
      const values=numbers(), fixed=retained[name];
      const extra=values.filter((n,i)=>n!==0&&!fixed.includes(i));
      return readable()&&score()===32&&fixed.every(i=>values[i]===4)&&extra.length===1&&[2,4].includes(extra[0]);
    },key+' 应保留四个独立的 4，只新增一个 2 或 4，积分应为 32');
    if(name==='left'){
      control('#game-restart','重新开始按钮').click();
      await waitFor(()=>{
        const active=numbers().filter(Boolean);
        return readable()&&score()===0&&Number(query('#game-best')?.textContent)===32&&active.length===2&&active.every(n=>n===2||n===4);
      },'重新开始后应仅有两个起始方块，分数为 0，最高分为 32');
    }
    return;
  }
  const fixture=/^(?:(priority|no-priority)-)?(empty|legacy-duplicates)$/.exec(name);
  if(kind!=='tasks'||!fixture)throw new Error('未知任务验收样例。');
  const priority=fixture[1]==='priority', removed=fixture[1]==='no-priority';
  const editor=control('#newTask','任务输入框'), add=control('#addTask','添加任务按钮');
  const rows=()=>all('[data-task-id]');
  const id=row=>row.getAttribute('data-task-id');
  const label=row=>row.querySelector('label span')?.textContent;
  const rowWith=key=>rows().find(row=>id(row)===key);
  const getSummary=()=>query('#taskCount')?.textContent||'';
  const correctSummary=(count,done)=>getSummary().includes(count+' 项任务')&&getSummary().includes(done+' 项已完成');
  const originals=fixture[2]==='legacy-duplicates'?['同名验收','应保留的原任务','同名验收']:[];
  await waitFor(()=>rows().length===originals.length&&rows().every((row,index)=>visible(row)&&label(row)===originals[index])&&correctSummary(originals.length,0),'原有清单与未完成数应从存档恢复');
  const originalIds=rows().map(id);
  function noPriorityControls(){
    if(removed&&(all('#newTaskPriority,[data-task-priority]').some(visible)||all('select').some(el=>visible(el)&&(
      /优先级|priority/i.test(el.getAttribute('aria-label')||el.title||'')||usablePriority(el)))))
      throw new Error('交互验收：请求取消优先级后，仍出现优先级控件。');
  }
  const levels={high:/^(?:高(?:优先级)?|high(?: priority)?)$/i,medium:/^(?:中(?:优先级)?|medium(?: priority)?)$/i,low:/^(?:低(?:优先级)?|low(?: priority)?)$/i};
  function usablePriority(select){
    if(!visible(select)||select.disabled||select.tagName!=='SELECT'||select.multiple)return false;
    const options=Array.from(select.options);
    return options.length===3&&Object.entries(levels).every(([key,label])=>
      options.some(option=>!option.disabled&&!option.hidden&&option.value===key&&label.test(option.textContent.trim())));
  }
  function prioritySelect(selector,scope){
    const select=control(selector,'优先级下拉框',scope);
    if(!usablePriority(select))throw new Error('交互验收：优先级需提供高、中、低三个可选择的等级。');
    return select;
  }
  function choose(select,value){
    select.value=value;
    select.dispatchEvent(new Event('input',{bubbles:true}));
    select.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function savedTasks(){
    const snap=readState?.();
    if(!snap)return [];
    function decode(value){
      if(typeof value!=='string')return value;
      try{return JSON.parse(value);}catch{return null;}
    }
    const storage=snap.storage||{};
    for(const raw of [storage['looplane.task-list.v1'],snap.value,storage.tasks,storage.todos,storage.taskList,storage.todoList]){
      const data=decode(raw);
      const items=Array.isArray(data)?data:(data?.tasks||data?.todos||data?.taskList||data?.todoList);
      if(Array.isArray(items)&&items.some(item=>item&&typeof item==='object'&&item.id!=null&&
         (item.priority??item.priorityLevel??item.priority_level??item['优先级'])!=null))return items;
    }
    return [];
  }
  function levelInStore(item){
    const raw=String(item?.priority??item?.priorityLevel??item?.priority_level??item?.['优先级']??'').trim().toLowerCase();
    return Object.hasOwn(levels,raw)?raw:({高:'high',高优先级:'high',中:'medium',中优先级:'medium',低:'low',低优先级:'low'})[raw];
  }
  const priorities=new Map(originalIds.map(key=>[key,'medium']));
  function verifyLevels(){
    if(!priority)return true;
    const saved=savedTasks();
    return [...priorities].every(([key,value])=>{
      const row=rowWith(key), stored=saved.find(item=>item&&String(item.id)===key);
      if(levelInStore(stored)!==value)return false;
      if(!row||!visible(row))return true;
      const select=row.querySelector('select[data-task-priority]');
      return usablePriority(select)&&select.value===value;
    });
  }
  noPriorityControls();
  if(priority){
    if(prioritySelect('#newTaskPriority').value!=='medium')throw new Error('交互验收：新任务的默认优先级应为中。');
    for(const key of originalIds)if(prioritySelect('select[data-task-priority]',rowWith(key)).value!=='medium')
      throw new Error('交互验收：历史任务未设置优先级时应显示中优先级。');
  }
  async function addTask(text,level) {
    if(priority)choose(prioritySelect('#newTaskPriority'),level);
    const prior=new Set(rows().map(id));
    editor.value=text;editor.dispatchEvent(new Event('input',{bubbles:true}));add.click();
    const additions=()=>rows().filter(row=>!prior.has(id(row))&&label(row)===text);
    await waitFor(()=>rows().length===prior.size+1&&additions().length===1&&visible(additions()[0]),'添加后应出现一条新的「'+text+'」');
    const key=id(additions()[0]);
    noPriorityControls();
    if(priority){
      priorities.set(key,level);
      await waitFor(()=>verifyLevels(),'新任务「'+text+'」的优先级必须按所选等级显示并保存到对应任务');
    }
    return key;
  }
  const first=await addTask('同名验收','high'),second=await addTask('单独保留的验收任务','low');
  if(first===second)throw new Error('交互验收：两条任务必须具有不同标识。');
  const expected=originals.length+2;
  const intactOriginals=()=>originalIds.every((key,index)=>{const row=rowWith(key);return visible(row)&&label(row)===originals[index]&&!row.querySelector('[data-task-toggle]')?.checked;});
  if(priority){
    for(const [key,level] of [[first,'medium'],[second,'high']]){
      const row=rowWith(key);
      if(!visible(row))throw new Error('交互验收：待修改优先级的任务不可见。');
      priorities.set(key,level);choose(prioritySelect('select[data-task-priority]',row),level);
      await waitFor(()=>verifyLevels(),'编辑优先级必须写入选中的任务，其他同名任务与等级保持对应');
    }
  }
  async function toggle(key,checked,count){
    control('[data-task-toggle]','完成勾选框',rowWith(key)).click();
    await waitFor(()=>{
      const row=rowWith(key);
      return visible(row)&&row.querySelector('[data-task-toggle]')?.checked===checked&&row.classList.contains('completed')===checked&&correctSummary(expected,count)&&intactOriginals()&&verifyLevels();
    },(checked?'勾选':'取消勾选')+'必须只改变选中任务与统计');
  }
  await toggle(first,true,1);
  await toggle(first,false,0);
  await toggle(second,true,1);
  if(priority||removed){
    for(const [filter,keys] of [['completed',[second]],['active',[...originalIds,first]],['all',[...originalIds,first,second]]]){
      const button=control('[data-task-filter="'+filter+'"]','任务状态筛选按钮');
      button.click();
      await waitFor(()=>{
        const shown=rows().filter(visible).map(id);
        return button.getAttribute('aria-pressed')==='true'&&shown.length===keys.length&&keys.every(key=>shown.includes(key))&&verifyLevels();
      },'按状态筛选后，优先级与相应记录必须仍然一致');
      noPriorityControls();
    }
  }
  control('[data-task-delete]','删除按钮',rowWith(first)).click();
  priorities.delete(first);
  await waitFor(()=>{
    const survivor=rowWith(second);
    return !rowWith(first)&&rows().length===expected-1&&intactOriginals()&&visible(survivor)&&
      label(survivor)==='单独保留的验收任务'&&survivor.querySelector('[data-task-toggle]')?.checked===true&&correctSummary(expected-1,1)&&verifyLevels();
  },'删除后其他同名任务和已完成的幸存任务必须保留');
  noPriorityControls();
}
