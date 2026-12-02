import {plan, planLocal, normalizeSpec} from './planner.mjs';
import {createWorkspace, prepareEntry} from './workspace-entry.mjs';
import {planWithServer} from './model-client.mjs';
import {compile, seedRecords} from './compiler.mjs';
import {parseCustom, normalizeCustom, promoteRecords} from './custom.mjs';
import {compileCustom} from './custom-view.mjs';
import {browserCodeModel,browserModelInfo,checkBrowserModelSupport} from './browser-model.mjs';
import {compileGenerated,normalizeGeneratedHtml} from './generated-app.mjs';
import {buildModelVersion,readAcceptanceCases} from './model-build.mjs';
import {buildInteractiveApp,componentForRequest,repairRequest} from './interactive-apps.mjs';
import {interactionFixtures} from './interaction-checks.mjs';
import {isRetryFeedback,priorityForTurn,readPriorityRequest} from './task-priority.mjs';
import {renameAppTitle} from './title-edit.mjs';
import {titleIntentForTurn,suggestAppTitle,lastReportedTitle} from './title-intent.mjs';
import {modelExample} from './model-example.mjs';
import {revisionLaneKeys, visibleRows, storeRows, removedStageRows, countHiddenStages, migrateProjectStages} from './record-stages.mjs';

const $ = id => document.getElementById(id);
const KEY = 'looplane.studio.v1';
const TAB_PROJECT = KEY + '.active';
const uid = () => crypto.randomUUID();
const specOf = project => project.versions.at(-1)?.spec || null;
const nameOf = project => specOf(project)?.title || '新项目';
const compiler = spec => spec.kind === 'generated' ? (_,options)=>compileGenerated(spec.html,options) : spec.kind === 'custom' ? compileCustom : compile;
const datasetOf = version => version?.dataset || version?.spec.kind;
function rowsFor(project, version = project.versions.at(-1)) {
  const {spec,laneKeys} = version;
  const rows = project.rows[datasetOf(version)] ?? (['custom','generated'].includes(spec.kind) ? [] : seedRecords(spec.kind));
  return visibleRows(rows,laneKeys);
}
const userMessage = text => ({role:'user',text});
const agentMessage = (text,steps=[],meta='') => ({role:'assistant',text,steps,meta});
function normalize(spec) {
  if(spec.kind==='generated') {
    const generated={kind:'generated',title:[...String(spec.title || '生成应用')].slice(0,60).join(''),html:normalizeGeneratedHtml(spec.html)};
    if(['2048','tasks'].includes(spec.component?.kind))generated.component=spec.component;
    if(['2048','tasks'].includes(spec.behavior))generated.behavior=spec.behavior;
    if(spec.behavior==='tasks' && typeof spec.priority==='boolean')generated.priority=spec.priority;
    return generated;
  }
  return spec.kind === 'custom' ? normalizeCustom(spec) : normalizeSpec(spec);
}

function blankProject() { return {id:uid(),versions:[],rows:{},messages:[]}; }
function loadState(raw) {
  const data=typeof raw==='string' ? JSON.parse(raw) : raw;
  if (data?.format!==1 || !Array.isArray(data.projects) || !data.projects.length || !data.projects.some(p=>p.id===data.active)) throw new Error();
  for (const p of data.projects) {
    if (typeof p.id !== 'string' || !Array.isArray(p.versions) || !Array.isArray(p.messages) || !p.rows || typeof p.rows!=='object') throw new Error();
    for (const v of p.versions) normalize(v.spec);
    migrateProjectStages(p,uid);
  }
  return data;
}
let state, startup='', memoryOnly=false;
try {
  const raw=localStorage.getItem(KEY);
  state=raw?loadState(raw):createWorkspace(blankProject,uid);
  const upgraded=prepareEntry(state,{makeProject:blankProject});
  if (!raw || upgraded || JSON.stringify(state)!==raw) {
    state.stamp=uid();
    localStorage.setItem(KEY,JSON.stringify(state));
  }
} catch {
  state??=createWorkspace(blankProject,uid); memoryOnly=true; startup='存储不可用或旧数据无法读取。当前会话可用，可导出 HTML 保存。';
}
try {
  const selected=sessionStorage.getItem(TAB_PROJECT);
  if(state.projects.some(p=>p.id===selected)) state.active=selected;
} catch { /* The current tab can still select projects for this session. */ }
function rememberSelection(){
  try {sessionStorage.setItem(TAB_PROJECT,state.active);} catch { /* Storage is optional. */ }
}
rememberSelection();
let busy=false, pane='preview', frameId='', phone=false, downloadURL='', drafts=new Map();
const current=()=>state.projects.find(p=>p.id===state.active);
let syncNotice='';
function status(msg) { $('status').textContent=syncNotice || msg; }
function clearSyncNotice(){
  syncNotice='';
  $('sync-feedback')?.remove();
}
document.addEventListener('pointerdown',clearSyncNotice,true);
document.addEventListener('keydown',clearSyncNotice,true);
const snapshotProjects=projects=>new Map(projects.map(p=>[p.id,JSON.stringify(p)]));
let savedProjects=snapshotProjects(state.projects);
function drawProjectList(){
  $('project-select').replaceChildren(...state.projects.map(p=>new Option(nameOf(p),p.id,false,p.id===state.active)));
}
// Merge projects by their last shared content, preserving the in-memory object
// for an unchanged project. A pending build uses that identity to guard commit.
function readShared(){
  const latest=JSON.parse(localStorage.getItem(KEY));
  if(!latest || latest.stamp===state.stamp) return true;
  const shared=loadState(latest);
  const remote=snapshotProjects(shared.projects);
  const mine=new Map(state.projects.map(p=>[p.id,p]));
  const before=current();
  let conflict=false;
  const combined=shared.projects.map(incoming=>{
    const local=mine.get(incoming.id);
    mine.delete(incoming.id);
    if(!local) return incoming;
    const baseline=savedProjects.get(incoming.id);
    const theirs=remote.get(incoming.id), ours=JSON.stringify(local);
    if(theirs===baseline || ours===theirs) return local;
    if(ours!==baseline) conflict=true;
    return incoming;
  });
  state.projects=[...combined,...mine.values()];
  state.stamp=shared.stamp;
  savedProjects=remote;
  if(before!==current()){
    if(busy || conflict){
      const request=before.messages.findLast(m=>m.role==='user');
      if(busy && request && !drafts.has(before.id)) drafts.set(before.id,request.text);
      syncNotice='此项目已在另一标签页更新。本次未提交的修改需按最新版本重试。';
      if(!$('sync-feedback')){
        const feedback=document.createElement('p');
        feedback.id='sync-feedback';feedback.className='model-note';
        feedback.setAttribute('role','alert');feedback.textContent=syncNotice;
        $('composer').before(feedback);
      }
    }
    draw();
    status('当前项目已从另一标签页刷新，请检查尚未保存的表单输入。');
  } else {
    drawProjectList();
  }
  return !conflict;
}
function writeShared(){
  const merged=readShared();
  const stamp=uid();
  localStorage.setItem(KEY,JSON.stringify({...state,stamp}));
  state.stamp=stamp;
  savedProjects=snapshotProjects(state.projects);
  return merged;
}
let lockDatabase;
async function writeWithDatabaseLock(){
  if(!lockDatabase) lockDatabase=new Promise((resolve,reject)=>{
    const request=indexedDB.open(KEY+'.locks',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('workspace');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  const db=await lockDatabase;
  return new Promise((resolve,reject)=>{
    // A readwrite transaction locks this store across tabs. The snapshot is
    // read and updated synchronously while the transaction holds the lock.
    const transaction=db.transaction('workspace','readwrite');
    let result;
    transaction.objectStore('workspace').get('writer').onsuccess=()=>{
      try {result=writeShared();} catch(error){transaction.abort();reject(error);}
    };
    transaction.oncomplete=()=>resolve(result);
    transaction.onabort=()=>reject(transaction.error || Error('Workspace transaction aborted'));
  });
}
async function save(){
  rememberSelection();
  if(memoryOnly) return true;
  try {
    // The read/merge/write sequence spans multiple localStorage operations.
    // An origin-wide lock prevents two tabs from committing stale snapshots.
    if(navigator.locks) return await navigator.locks.request(KEY,writeShared);
    return await writeWithDatabaseLock();
  } catch {
    memoryOnly=true;
    status('浏览器存储空间不足或不可用。当前改动仅存于此会话，可导出 HTML。');
    return true;
  }
}
window.addEventListener('storage',e=>{
  if(e.key!==KEY || !e.newValue || memoryOnly) return;
  try {readShared();} catch {status('另一标签页的存储数据无法读取');}
});
const node=(tag,cls,text)=>{
  const element=document.createElement(tag);
  if(cls) element.className=cls;
  if(text!==undefined) element.textContent=text;
  return element;
};
const requestedMode=new Map();
let deviceModel={supported:false,reason:'正在检查设备支持情况…'}, probing=true, buildTask=null;
function modeFor(p){
  const spec=specOf(p);
  if(spec)return spec.component?.mode || (spec.kind==='generated'?'model':'quick');
  return requestedMode.get(p.id) || (deviceModel.supported?'model':'quick');
}
function drawMode(){
  const p=current(), spec=specOf(p), model=modeFor(p)==='model';
  $('build-mode').value=model?'model':'quick';
  $('build-mode').disabled=busy || !!spec;
  $('model-note').textContent=model
    ? deviceModel.supported ? browserModelInfo.name+' 在本机编写代码。'+browserModelInfo.sizeLabel+'。' : deviceModel.reason+' 可打开已验证的模型示例。'
    : spec ? '当前项目使用快速生成。新建项目可以切换生成方式。' : '快速生成支持 2048、待办、看板、账本和自定义清单。'+(probing?'':deviceModel.supported?'选择模型生成可编写其他交互工具。':'此设备可直接试用下方的真实模型示例。');
  $('send').querySelector('.start-only').textContent=model?'用模型生成':'生成应用';
  for(const card of document.querySelectorAll('[data-start-prompt]')){
    card.querySelector('strong').textContent=model?card.dataset.modelTitle:card.dataset.quickTitle;
    card.querySelector('.example-text > span').textContent=model?card.dataset.modelDetail:card.dataset.quickDetail;
  }
  $('open-model-example').disabled=busy;
}
function showProgress(info){
  if(!info){$('build-progress').hidden=true;$('cancel-build').hidden=true;return;}
  $('build-progress').hidden=false;$('build-progress-text').textContent=info.text;
  $('cancel-build').hidden=!buildTask;
  const meter=$('build-meter');meter.hidden=false;
  if(Number.isFinite(info.progress))meter.value=Math.round(Math.max(0,Math.min(1,info.progress))*100);
  else meter.removeAttribute('value');
}
$('build-mode').onchange=e=>{requestedMode.set(current().id,e.target.value);drawMode();drawChat();};
$('cancel-build').onclick=()=>buildTask?.abort();
checkBrowserModelSupport().then(item=>{deviceModel=item;probing=false;drawMode();drawChat();});
function scrollMessages(){ const log=$('messages'); log.scrollTop=log.scrollHeight; }
function drawChat() {
  const p=current(), messages=p.messages.length ? p.messages : [agentMessage('你想做什么应用？',['可以生成书单、看板或台账。也可以直接列出自己的字段，例如“创建器材清单，字段有名称、数量、购买日期”。'])];
  const log=$('messages'); log.replaceChildren();
  for(const m of messages) {
    const block=node('article','msg '+m.role);
    if(m.meta) block.append(node('div','msg-meta',m.meta));
    block.append(node('p',m.role==='assistant'?'msg-title':'',m.text));
    if(m.steps?.length) {
      const list=node('ul','msg-steps'); for(const s of m.steps) list.append(node('li','',s)); block.append(list);
    }
    log.append(block);
  }
  const spec=specOf(p);
  const suggestions=modeFor(p)==='model' ? (spec ? [['修改外观','保留所有交互，改成深绿色主题。'],['保存数据','保留已有功能，刷新后恢复用户输入。']] : [['小费计算器','做一个小费计算器。输入金额和比例，点击计算后显示小费。']]) : !spec ? [['书单','做一个阅读书单'],['任务看板','做一个任务看板，改名为「发布计划」'],['费用台账','做一个费用台账'],['自定义字段','创建「釉料样本库」，字段有釉名、温度、烧成日期']] :
    spec.component ? [['更改名称','改名为「'+(spec.component.kind==='2048'?'周末 2048':'周五清单')+'」'],['换主题色','主题改为墨绿'],[spec.component.config.theme==='dark'?'浅色模式':'深色模式',spec.component.config.theme==='dark'?'改成浅色模式':'改成深色模式']] :
    spec.kind==='custom' ? [['新增字段','新增字段 备注'],['改个名字','改名为「工作室档案」'],[spec.dark?'浅色模式':'深色模式',spec.dark?'改成浅色模式':'改成深色模式']] :
    [[spec.dark?'浅色模式':'深色模式',spec.dark?'改成浅色模式':'改成深色模式'],[spec.stats?'隐藏统计':'显示统计',spec.stats?'隐藏统计':'显示统计'],['换主题色',spec.accent==='#4958a6'?'主题改为墨绿':'主题改成靛蓝色']];
  if(spec?.kind==='generated' && !spec.component){
    const kind=componentForRequest('修复',spec,p.messages);
    if(kind)suggestions.unshift(['修复当前应用',kind==='2048'?'修复当前 2048 的移动、合并计分和重新开始，保留棋局。':'修复当前任务清单的完成、取消完成和删除，保留已录入任务。']);
  }
  $('suggestions').replaceChildren(...suggestions.map(([label,prompt])=>{
    const b=node('button','suggestion',label); b.type='button';b.title=prompt;b.disabled=busy;
    b.onclick=()=>{$('prompt').value=prompt;$('prompt').focus();};return b;
  }));
  $('engine').textContent=p.versions.at(-1)?.engine || '生成器就绪';
  scrollMessages();
}
function setTabs(){
  const spec=specOf(current());
  $('empty').hidden=!!spec;
  $('source').hidden=!spec || pane!=='code';
  $('frame').hidden=!spec || pane!=='preview';
  $('code-tab').setAttribute('aria-selected',String(pane==='code'));
  $('preview-tab').setAttribute('aria-selected',String(pane==='preview'));
  $('canvas').classList.toggle('phone',phone && pane==='preview');
  $('viewport').setAttribute('aria-pressed',String(phone));
  $('viewport').disabled=!spec||pane==='code'; $('code-tab').disabled=!spec; $('export').disabled=!spec;
  if(spec && pane==='code') $('source').textContent=spec.kind==='generated'?spec.html:standalone();
}
function standalone(){
  const p=current(),spec=specOf(p);
  return compiler(spec)(spec,{embedded:false,records:rowsFor(p),projectId:p.id+'-'+datasetOf(p.versions.at(-1))});
}
let undoStages=[];
function draw(){
  const p=current(),spec=specOf(p);
  const start=!spec && !p.messages.length && !busy;
  document.body.classList.toggle('is-start',start);
  drawProjectList();
  $('project-name').textContent=nameOf(p);
  $('versions').replaceChildren(...p.versions.map((v,i)=>new Option('v'+(i+1)+' · '+v.label,i,false,i===p.versions.length-1)).reverse());
  $('versions').disabled=busy||p.versions.length<2; $('restore').disabled=true;
  $('new-project').disabled=busy; $('project-select').disabled=busy; $('send').disabled=busy;
  $('prompt').value=drafts.get(p.id) || '';
  drawMode();drawChat();setTabs();
  frameId=uid(); undoStages=[];
  if(spec) {
    $('frame').srcdoc=compiler(spec)(spec,{records:rowsFor(p),embedded:true,projectId:frameId});
  } else { $('frame').removeAttribute('srcdoc'); }
  status(memoryOnly?'当前会话 · 未写入浏览器存储':spec?'已保存到此浏览器 · 当前 v'+p.versions.length:'等待第一条需求');
}
function mobileChat(show){document.body.classList.toggle('show-chat',show);$('mobile-chat').setAttribute('aria-pressed',String(show));$('mobile-preview').setAttribute('aria-pressed',String(!show));}
window.addEventListener('message',async ({source,data})=>{
  if(source===$('frame').contentWindow && data?.type==='looplane:error' && data.projectId===frameId){
    status('预览运行错误：'+String(data.message || '').slice(0,180));return;
  }
  if(source!==$('frame').contentWindow || data?.type!=='looplane:records' || data.projectId!==frameId || !Array.isArray(data.records) || data.records.length>500) return;
  const p=current(), spec=specOf(p); if(!spec) return;
  const payload=JSON.stringify(data.records);
  if(payload.length>1800000 || !data.records.every(row=>row && typeof row.id==='string')) {status('记录超出此浏览器的保存上限');return;}
  const version=p.versions.at(-1), dataset=datasetOf(version);
  const prior=p.rows[dataset] || [];
  p.rows[dataset]=storeRows(data.records,[...undoStages,...prior],version.laneKeys);
  undoStages=version.laneKeys ? removedStageRows(prior,data.records) : [];
  if(await save() && !memoryOnly && current()===p) status('应用数据已保存 · '+data.records.length+' 条记录');
  if(pane==='code' && spec.kind!=='generated') $('source').textContent=standalone();
});
function verifyBuild(spec,records,signal,checks=[],interaction=null){
  // Stage new output in a separate opaque-origin frame. Failed builds never replace the last good preview.
  const id=uid(), frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('aria-hidden','true');frame.tabIndex=-1;
  frame.style.cssText='position:fixed;left:-15000px;top:0;width:820px;height:580px;pointer-events:none';frame.title='校验生成结果';
  return new Promise((resolve,reject)=>{
    const finish=error=>{clearTimeout(timer);window.removeEventListener('message',listen);signal?.removeEventListener('abort',abort);frame.remove();error?reject(error):resolve();};
    const abort=()=>finish(new DOMException('生成已取消','AbortError'));
    const listen=e=>{
      if(e.source!==frame.contentWindow || e.data?.projectId!==id)return;
      if(e.data.type==='looplane:error')finish(new Error(String(e.data.message || '运行时错误').slice(0,240)));
      if(e.data.type==='looplane:ready')finish();
    };
    const timer=setTimeout(()=>finish(new Error('预览启动超时。')),12000);
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    try { frame.srcdoc=compiler(spec)(spec,{records,embedded:true,projectId:id,checks,interaction});window.addEventListener('message',listen);document.body.append(frame); }
    catch(error){finish(error);}
  });
}
async function verifyInteractions(spec,kind,signal,priority){
  showProgress({text:priority===true?'正在用高、中、低三档优先级新增和修改任务，并核对保存结果…':priority===false?'正在验证优先级控件已移除并检查既有任务…':kind==='2048'?'正在逐向验证棋盘、合并计分和重新开始…':'正在验证勾选、取消完成、删除和旧任务恢复…'});
  const fixtures=kind==='board'?[{name:priority?'priority':'no-priority',records:[]}]:interactionFixtures(kind,{priority});
  await Promise.all(fixtures.map(({name,records})=>verifyBuild(spec,records,signal,[],{kind,name})));
}
async function submit(event){
  event.preventDefault(); if(busy) return;
  const p=current(),text=$('prompt').value.trim();
  if(!text) return;
  if(text.length>3000){status('指令最多 3000 个字符');return;}
  busy=true; mobileChat(true); drafts.delete(p.id); p.messages.push(userMessage(text));
  if(!await save() || p!==current()){busy=false;draw();return;}
  draw(); status('正在解析需求并验证生成的网页…');
  const previous=specOf(p);
  try {
    let result;
    const history=p.messages.slice(0,-1);
    let titleIntent=previous && titleIntentForTurn(text,history), titleAlreadyVisible=false;
    if(previous && !titleIntent){
      const priorTitle=lastReportedTitle(text,history);
      if(priorTitle){
        titleIntent={title:priorTitle,only:true,rest:'',request:text,inherited:true};
        if(previous.title===priorTitle){
          buildTask=new AbortController();
          try{
            await verifyBuild(previous,rowsFor(p),buildTask.signal,[],{kind:'title',name:priorTitle});
            titleAlreadyVisible=true;
          }catch(error){
            if(buildTask.signal.aborted || !String(error?.message).includes('标题验收失败'))throw error;
          }
        }
      }
    }
    const titleOnly=titleIntent?.only;
    if(titleIntent?.message)throw new Error(titleIntent.message);
    const expectedTitle=titleIntent?.title || (titleIntent?.auto?suggestAppTitle(previous):undefined);
    const instruction=titleIntent?.auto && !titleOnly?titleIntent.rest+'，标题改为「'+expectedTitle+'」':
      titleIntent?.inherited?titleIntent.request:text;
    const featureText=titleIntent?titleIntent.rest:instruction;
    const targetPriority=titleOnly?undefined:priorityForTurn(featureText,history);
    const inherited=targetPriority!==undefined && readPriorityRequest(featureText)===undefined;
    const request=inherited?instruction+'\n上一轮要求'+(targetPriority?'新增':'移除')+'任务优先级。':instruction;
    const mode=modeFor(p), kind=titleOnly ? previous.component?.kind || previous.behavior :
      componentForRequest(titleIntent?featureText:request,previous,history);
    const priority=kind==='tasks'?(targetPriority ?? previous?.component?.config?.priority ?? previous?.priority):undefined;
    const boardPriority=targetPriority!==undefined && mode==='quick' &&
      (previous?.kind==='board' || (!previous && /看板|kanban|task board/iu.test(text)));
    if(titleOnly){
      buildTask=new AbortController();
      showProgress({text:'正在修改当前版本的标题并核对预览…'});
      result={spec:titleAlreadyVisible?previous:renameAppTitle(previous,expectedTitle),engine:'本地标题编辑',
        steps:[titleIntent.auto?'已根据应用内容取名为「'+expectedTitle+'」':'已将标题设为「'+expectedTitle+'」'],
        behavior:previous.component?.kind || previous.behavior};
    }else if(kind && (!previous?.behavior || (repairRequest.test(request) && targetPriority===undefined))){
      buildTask=new AbortController();
      const offlineRepair=!deviceModel.supported && previous?.kind==='generated' &&
        (repairRequest.test(text) || isRetryFeedback(text) || (kind==='tasks' && targetPriority!==undefined));
      result=await buildInteractiveApp({kind,prompt:request,priority,previous,mode:offlineRepair?'quick':mode,
        generate:browserCodeModel,report:showProgress,signal:buildTask.signal});
    }
    if(!result && mode==='model'){
      buildTask=new AbortController();
      const checks=readAcceptanceCases(request);
      // If a request adds a feature outside the component, let the model edit
      // runnable source and hold the result to the same core behavior contract.
      const base=kind && !previous?.component && !previous?.behavior
        ? (await buildInteractiveApp({kind,prompt:request,priority,previous,mode:'quick'})).spec : previous;
      result=await buildModelVersion({prompt:request,previous:base,records:previous?rowsFor(p):[],signal:buildTask.signal,
        generate:browserCodeModel,normalizeHtml:normalizeGeneratedHtml,engine:browserModelInfo.name,
        check:async(spec,rows,signal)=>{
          await verifyBuild(spec,rows,signal,checks);
          if(kind)await verifyInteractions(spec,kind,signal,priority);
        },report:showProgress});
      if(checks.length)result.steps.push('已执行并通过 '+checks.length+' 组输入与输出验算');
      if(kind)result.spec.behavior=kind;
      if(priority!==undefined)result.spec.priority=priority;
    } else if(!result && boardPriority) {
      buildTask=new AbortController();
      result=planLocal(request,previous);
      result.behavior='board';
    } else if(!result) {
      const explicitFields=/字段|\bfields?\b/iu.test(request);
      const fieldPlan=explicitFields ? parseCustom(request,previous) : null;
      result=fieldPlan || await planWithServer(request,previous) || parseCustom(request,previous) || await plan(request,previous?.kind==='custom'?null:previous);
    }
    const spec=normalize(result.spec);
    const unchanged=previous && (spec.kind==='generated' && previous.kind==='generated' ?
      spec.html===previous.html : JSON.stringify(spec)===JSON.stringify(previous));
    if(unchanged && !titleOnly && !(result.behavior && (targetPriority!==undefined || repairRequest.test(text) || isRetryFeedback(text))))
      throw new Error('本次没有产生代码改动，未确认所请求的功能。');
    const priorVersion=p.versions.at(-1);
    const switchesComponent=previous?.component && spec.component && previous.component.kind!==spec.component.kind;
    const dataset=previous?.kind===spec.kind && !switchesComponent ? datasetOf(priorVersion) : uid();
    const version={spec,dataset,label:text.length>22?text.slice(0,22)+'…':text,engine:result.engine};
    if(Array.isArray(spec.lanes)) version.laneKeys=revisionLaneKeys(spec.lanes,previous?.kind===spec.kind ? priorVersion : null,uid);
    const nextRows=()=>result.promoteFrom ? promoteRecords(rowsFor(p),previous,spec) : rowsFor(p,version);
    if(expectedTitle){
      if(spec.title!==expectedTitle)throw new Error('标题验收失败：项目名称与要求不一致。');
      if(!titleAlreadyVisible)await verifyBuild(spec,nextRows(),buildTask?.signal,[],{kind:'title',name:expectedTitle});
      result.steps.push('已在运行中的预览核对页面名称和可见标题');
    }else if(!result.verified)await verifyBuild(spec,nextRows(),buildTask?.signal);
    if(result.behavior){
      await verifyInteractions(spec,result.behavior,buildTask.signal,boardPriority?targetPriority:priority);
      if(result.behavior!=='board')result.steps.push(result.behavior==='2048'?'已在四个独立棋局实测方向键、合并计分与重开':'已实测新增、勾选、取消完成、删除及旧清单中的同名任务');
    }
    const checkedPriority=boardPriority?targetPriority:priority;
    if(checkedPriority===true)result.steps.push('实测高、中、低优先级可在新增任务时选择、在已有任务上修改，且修改已写入任务记录');
    if(checkedPriority===false)result.steps.push('实测新增及已有任务的优先级控件都已移除');
    if(p!==current()) throw new Error('项目已在其他标签页更新，请再次发送指令。');
    if(unchanged){
      const feedback=titleOnly?'当前标题已经是「'+expectedTitle+'」，已在预览核对。':
        targetPriority===true && checkedPriority===true?'沿用当前版本：已实测任务优先级的设置、修改与保存。':
        targetPriority===false && checkedPriority===false?'沿用当前版本：已实测任务优先级已移除。':'本轮没有代码改动。以下是实际检查的操作。';
      const message=agentMessage(feedback,result.steps,result.engine);
      if(titleOnly)message.editedTitle=expectedTitle;
      p.messages.push(message);
      await save();pane='preview';mobileChat(false);return;
    }
    p.rows[dataset] ??= storeRows(nextRows(),[],version.laneKeys);
    p.versions.push(version);
    const hidden=countHiddenStages(p.rows[dataset],version.laneKeys);
    const steps=result.verified?[...result.steps]:[...result.steps,'已在隔离预览中运行验证'];
    if(hidden) steps.push(hidden+' 条记录的原分组已隐藏，暂显示在最后一组。恢复旧版可找回原分组。');
    const message=agentMessage('已生成 '+spec.title,steps,'版本 '+p.versions.length+' · '+result.engine);
    if(titleOnly)message.editedTitle=expectedTitle;
    p.messages.push(message);
    if(await save() && p===current()){pane='preview';mobileChat(false);}
  } catch(err) {
    if(p===current()){
      const msg=err instanceof Error?err.message:'生成失败，请再试一次。';
      p.messages.push(agentMessage(err?.name==='AbortError'?'本轮已取消':'本轮未生成新版本',[msg],'生成反馈'));
      drafts.set(p.id,text);await save();
    }
    mobileChat(true);
  } finally {busy=false;buildTask=null;showProgress(null);draw();}
}
$('composer').addEventListener('submit',submit);
for (const example of document.querySelectorAll('[data-start-prompt]')) {
  example.addEventListener('click',()=>{
    const prompt=modeFor(current())==='model'?example.dataset.modelPrompt:example.dataset.startPrompt;
    $('prompt').value=prompt;
    drafts.set(current().id,prompt);
    $('prompt').focus();
  });
}
$('open-model-example').onclick=async()=>{
  if(busy)return;
  let project=state.projects.find(p=>p.exampleId===modelExample.id);
  if(!project){
    project=blankProject();
    project.exampleId=modelExample.id;
    const dataset=uid();
    for (const [index,example] of modelExample.versions.entries()){
      const spec=normalize({kind:'generated',html:example.html,title:modelExample.title});
      project.versions.push({spec,dataset,label:example.label,engine:modelExample.engine});
      project.messages.push(userMessage(example.prompt),
        agentMessage('实测版本 '+(index+1)+' · '+example.label,example.checks,'已保存的模型生成记录 · '+modelExample.device));
    }
    project.rows[dataset]=[];state.projects.push(project);
  }
  state.active=project.id;pane='preview';await save();draw();mobileChat(false);
};
$('prompt').addEventListener('input',()=>drafts.set(current().id,$('prompt').value));
$('prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();$('composer').requestSubmit();}});
$('project-select').onchange=e=>{if(busy)return;state.active=e.target.value;pane='preview';rememberSelection();draw();};
$('new-project').onclick=async ()=>{
  if(busy)return;
  const p=blankProject();
  state.projects.push(p);
  state.active=p.id;pane='preview';await save();draw();mobileChat(true);$('prompt').focus();
};
$('versions').onchange=()=>{
  const n=Number($('versions').value);
  $('restore').disabled=busy || n===current().versions.length-1;
  status($('restore').disabled?'已选当前版本':'可恢复到 v'+(n+1)+' · 保留应用数据');
};
$('restore').onclick=async()=>{
  if(busy || $('restore').disabled)return;
  const p=current(), n=Number($('versions').value), old=p.versions[n]; if(!old)return;
  busy=true; draw();status('正在验证历史版本…');
  try {
    const dataset=datasetOf(old);
    await verifyBuild(old.spec,rowsFor(p,old));
    if(current()!==p)return;
    p.versions.push({...old,dataset,label:'恢复 v'+(n+1)});
    p.messages.push(agentMessage('已恢复 v'+(n+1),['应用记录保留，恢复操作已另存为新版本。'],'版本 '+p.versions.length));if(await save())pane='preview';
  }catch(err){p.messages.push(agentMessage('恢复失败',[err.message]));await save();}
  finally{busy=false;draw();}
};
$('preview-tab').onclick=()=>{pane='preview';setTabs();};
$('code-tab').onclick=()=>{pane='code';setTabs();};
$('viewport').onclick=()=>{phone=!phone;setTabs();};
$('mobile-chat').onclick=()=>mobileChat(true);$('mobile-preview').onclick=()=>mobileChat(false);
$('export').onclick=()=>{
  if(downloadURL) URL.revokeObjectURL(downloadURL);
  const p=current();downloadURL=URL.createObjectURL(new Blob([standalone()],{type:'text/html;charset=utf-8'}));
  const a=document.createElement('a');a.href=downloadURL;a.download=nameOf(p).replace(/[\\/:*?"<>|]/g,'-')+'-v'+p.versions.length+'.html';
  document.body.append(a);a.click();a.remove();status('已导出含当前记录的 HTML');
};
mobileChat(!specOf(current()));draw();if(startup)status(startup);
