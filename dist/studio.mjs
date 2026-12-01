import {plan, normalizeSpec} from './planner.mjs';
import {createWorkspace, prepareEntry} from './workspace-entry.mjs';
import {planWithServer} from './model-client.mjs';
import {compile, seedRecords} from './compiler.mjs';
import {parseCustom, normalizeCustom, promoteRecords} from './custom.mjs';
import {compileCustom} from './custom-view.mjs';
import {revisionLaneKeys, visibleRows, storeRows, removedStageRows, countHiddenStages, migrateProjectStages} from './record-stages.mjs';

const $ = id => document.getElementById(id);
const KEY = 'looplane.studio.v1';
const uid = () => crypto.randomUUID();
const specOf = project => project.versions.at(-1)?.spec || null;
const nameOf = project => specOf(project)?.title || '新项目';
const compiler = spec => spec.kind === 'custom' ? compileCustom : compile;
const datasetOf = version => version?.dataset || version?.spec.kind;
function rowsFor(project, version = project.versions.at(-1)) {
  const {spec,laneKeys} = version;
  const rows = project.rows[datasetOf(version)] ?? (spec.kind === 'custom' ? [] : seedRecords(spec.kind));
  return visibleRows(rows,laneKeys);
}
const userMessage = text => ({role:'user',text});
const agentMessage = (text,steps=[],meta='') => ({role:'assistant',text,steps,meta});
const normalize = spec => spec.kind === 'custom' ? normalizeCustom(spec) : normalizeSpec(spec);

function blankProject() { return {id:uid(),versions:[],rows:{},messages:[]}; }
function loadState(raw) {
  const data=JSON.parse(raw);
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
  if (!raw || prepareEntry(state,{makeProject:blankProject})) {
    state.stamp=uid();
    localStorage.setItem(KEY,JSON.stringify(state));
  }
} catch {
  state??=createWorkspace(blankProject,uid); memoryOnly=true; startup='存储不可用或旧数据无法读取。当前会话可用，可导出 HTML 保存。';
}
let busy=false, pane='preview', frameId='', phone=false, downloadURL='', drafts=new Map();
const current=()=>state.projects.find(p=>p.id===state.active);
function status(msg) { $('status').textContent=msg; }
function save() {
  try {
    if (memoryOnly) return false;
    const existing=localStorage.getItem(KEY);
    if (existing && JSON.parse(existing).stamp !== state.stamp) {
      state=loadState(existing); draw(); status('另一标签页已更新项目，请重新操作。');
      return false;
    }
    const stamp=uid();
    localStorage.setItem(KEY,JSON.stringify({...state,stamp})); state.stamp=stamp; return true;
  } catch {
    memoryOnly=true; status('浏览器存储空间不足。当前改动仅存于此会话，可导出 HTML。'); return false;
  }
}
window.addEventListener('storage',e=>{
  if(e.key!==KEY || !e.newValue || memoryOnly) return;
  try { state=loadState(e.newValue); draw(); status('已同步另一标签页的改动'); } catch { status('另一标签页的存储数据无法读取'); }
});
const node=(tag,cls,text)=>{
  const element=document.createElement(tag);
  if(cls) element.className=cls;
  if(text!==undefined) element.textContent=text;
  return element;
};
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
  const suggestions=!spec ? [['书单','做一个阅读书单'],['任务看板','做一个任务看板，改名为「发布计划」'],['费用台账','做一个费用台账'],['自定义字段','创建「釉料样本库」，字段有釉名、温度、烧成日期']] :
    spec.kind==='custom' ? [['新增字段','新增字段 备注'],['改个名字','改名为「工作室档案」'],[spec.dark?'浅色模式':'深色模式',spec.dark?'改成浅色模式':'改成深色模式']] :
    [[spec.dark?'浅色模式':'深色模式',spec.dark?'改成浅色模式':'改成深色模式'],[spec.stats?'隐藏统计':'显示统计',spec.stats?'隐藏统计':'显示统计'],['换主题色',spec.accent==='#4958a6'?'主题改为墨绿':'主题改成靛蓝色']];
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
  if(spec && pane==='code') $('source').textContent=standalone();
}
function standalone(){
  const p=current(),spec=specOf(p);
  return compiler(spec)(spec,{records:rowsFor(p),projectId:p.id+'-'+datasetOf(p.versions.at(-1))});
}
let undoStages=[];
function draw(){
  const p=current(),spec=specOf(p);
  const start=!spec && !p.messages.length && !busy;
  document.body.classList.toggle('is-start',start);
  $('project-select').replaceChildren(...state.projects.map(proj=>new Option(nameOf(proj),proj.id,false,proj===p)));
  $('project-name').textContent=nameOf(p);
  $('versions').replaceChildren(...p.versions.map((v,i)=>new Option('v'+(i+1)+' · '+v.label,i,false,i===p.versions.length-1)).reverse());
  $('versions').disabled=busy||p.versions.length<2; $('restore').disabled=true;
  $('new-project').disabled=busy; $('project-select').disabled=busy; $('send').disabled=busy;
  $('prompt').value=drafts.get(p.id) || '';
  drawChat(); setTabs();
  frameId=uid(); undoStages=[];
  if(spec) {
    $('frame').srcdoc=compiler(spec)(spec,{records:rowsFor(p),embedded:true,projectId:frameId});
  } else { $('frame').removeAttribute('srcdoc'); }
  status(memoryOnly?'当前会话 · 未写入浏览器存储':spec?'已保存到此浏览器 · 当前 v'+p.versions.length:'等待第一条需求');
}
function mobileChat(show){document.body.classList.toggle('show-chat',show);$('mobile-chat').setAttribute('aria-pressed',String(show));$('mobile-preview').setAttribute('aria-pressed',String(!show));}
window.addEventListener('message',({source,data})=>{
  if(source!==$('frame').contentWindow || data?.type!=='looplane:records' || data.projectId!==frameId || !Array.isArray(data.records) || data.records.length>500) return;
  const p=current(), spec=specOf(p); if(!spec) return;
  const payload=JSON.stringify(data.records);
  if(payload.length>1800000 || !data.records.every(row=>row && typeof row.id==='string')) {status('记录超出此浏览器的保存上限');return;}
  const version=p.versions.at(-1), dataset=datasetOf(version);
  const prior=p.rows[dataset] || [];
  p.rows[dataset]=storeRows(data.records,[...undoStages,...prior],version.laneKeys);
  undoStages=version.laneKeys ? removedStageRows(prior,data.records) : [];
  if(save()) status('应用数据已保存 · '+data.records.length+' 条记录');
  if(pane==='code') $('source').textContent=standalone();
});
function verifyBuild(spec,records){
  // Stage new output in a separate opaque-origin frame. Failed builds never replace the last good preview.
  const id=uid(), frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts');frame.hidden=true;frame.title='校验生成结果';
  return new Promise((resolve,reject)=>{
    const finish=error=>{clearTimeout(timer);window.removeEventListener('message',listen);frame.remove();error?reject(error):resolve();};
    const listen=e=>{if(e.source===frame.contentWindow && e.data?.projectId===id && e.data?.type==='looplane:ready') finish();};
    const timer=setTimeout(()=>finish(new Error('预览未成功启动，已保留当前版本。请重新生成。')),6000);
    try { frame.srcdoc=compiler(spec)(spec,{records,embedded:true,projectId:id});window.addEventListener('message',listen);document.body.append(frame); }
    catch(error){finish(error);}
  });
}
async function submit(event){
  event.preventDefault(); if(busy) return;
  const p=current(),text=$('prompt').value.trim();
  if(!text) return;
  if(text.length>3000){status('指令最多 3000 个字符');return;}
  busy=true; mobileChat(true); drafts.delete(p.id); p.messages.push(userMessage(text));
  save(); draw(); status('正在解析需求并验证生成的网页…');
  const previous=specOf(p);
  try {
    const explicitFields=/字段|\bfields?\b/iu.test(text);
    const fieldPlan=explicitFields ? parseCustom(text,previous) : null;
    const result=fieldPlan || await planWithServer(text,previous) || parseCustom(text,previous) || await plan(text,previous?.kind==='custom'?null:previous);
    const spec=normalize(result.spec);
    if(previous && JSON.stringify(spec)===JSON.stringify(previous)) throw new Error('当前版本已满足这条指令，可以继续描述其他改动。');
    const priorVersion=p.versions.at(-1);
    const dataset=previous?.kind===spec.kind ? datasetOf(priorVersion) : uid();
    const version={spec,dataset,label:text.length>22?text.slice(0,22)+'…':text,engine:result.engine};
    if(spec.kind!=='custom') version.laneKeys=revisionLaneKeys(spec.lanes,previous?.kind===spec.kind ? priorVersion : null,uid);
    const nextRows=()=>result.promoteFrom ? promoteRecords(rowsFor(p),previous,spec) : rowsFor(p,version);
    await verifyBuild(spec,nextRows());
    if(p!==current()) throw new Error('项目已在其他标签页更新，请再次发送指令。');
    p.rows[dataset] ??= storeRows(nextRows(),[],version.laneKeys);
    p.versions.push(version);
    const hidden=countHiddenStages(p.rows[dataset],version.laneKeys);
    const steps=[...result.steps,'已在隔离预览中运行验证'];
    if(hidden) steps.push(hidden+' 条记录的原分组已隐藏，暂显示在最后一组。恢复旧版可找回原分组。');
    p.messages.push(agentMessage('已生成 '+spec.title,steps,'版本 '+p.versions.length+' · '+result.engine));
    save(); pane='preview';mobileChat(false);
  } catch(err) {
    if(p===current()){
      const msg=err instanceof Error?err.message:'生成失败，请再试一次。';
      p.messages.push(agentMessage('本轮未生成新版本',[msg],'生成反馈'));
      drafts.set(p.id,text);save();
    }
    mobileChat(true);
  } finally {busy=false;draw();}
}
$('composer').addEventListener('submit',submit);
for (const example of document.querySelectorAll('[data-start-prompt]')) {
  example.addEventListener('click',()=>{
    const prompt=example.dataset.startPrompt;
    $('prompt').value=prompt;
    drafts.set(current().id,prompt);
    $('prompt').focus();
  });
}
$('prompt').addEventListener('input',()=>drafts.set(current().id,$('prompt').value));
$('prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();$('composer').requestSubmit();}});
$('project-select').onchange=e=>{if(busy)return;state.active=e.target.value;pane='preview';save();draw();};
$('new-project').onclick=()=>{
  if(busy)return;
  let p=state.projects.find(p=>!p.versions.length && !p.messages.length);
  if(!p){p=blankProject();state.projects.push(p);}
  state.active=p.id;pane='preview';save();draw();mobileChat(true);$('prompt').focus();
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
    p.messages.push(agentMessage('已恢复 v'+(n+1),['应用记录保留，恢复操作已另存为新版本。'],'版本 '+p.versions.length));save();pane='preview';
  }catch(err){p.messages.push(agentMessage('恢复失败',[err.message]));save();}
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
