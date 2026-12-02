// Requires Google Chrome with WebGPU and a matching Playwright (tested with 1.65.1).
// node tools/task-priority-browser-smoke.mjs [url] [evidence-directory]
// LOOPLANE_MODEL_PROFILE can reuse an isolated test profile and its downloaded weights.
// LOOPLANE_PRIORITY_PROJECT can select an existing, ordinary task project in that profile.
// LOOPLANE_PENDING_PRIORITY_PROJECT can verify an old project whose chat already requested missing priorities.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createAppServer} from '../server.mjs';
const {chromium}=await import(process.env.LOOPLANE_PLAYWRIGHT_MODULE||'playwright');

const url=new URL(process.argv[2]||'http://127.0.0.1:4173/').href;
const dir=resolve(process.argv[3]||await mkdtemp(join(tmpdir(),'looplane-priority-evidence-')));
const profile=process.env.LOOPLANE_MODEL_PROFILE||await mkdtemp(join(tmpdir(),'looplane-priority-profile-'));
await mkdir(dir,{recursive:true});
const report={url,started:new Date().toISOString(),rounds:[],checks:[],pageErrors:[]};
const levels={high:'高',medium:'中',low:'低'};
let server;
if(url==='http://127.0.0.1:4173/'&&!await fetch(url).then(r=>r.ok).catch(()=>false)){
  server=createAppServer();await new Promise((ok,bad)=>server.once('error',bad).listen(4173,'127.0.0.1',ok));
}
const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,viewport:{width:1440,height:1000},acceptDownloads:true});
const page=await context.newPage();page.setDefaultTimeout(9000);
context.on('page',p=>p.on('pageerror',error=>report.pageErrors.push(error.message)));
page.on('pageerror',error=>report.pageErrors.push(error.message));
const preview=()=>page.frameLocator('#frame').frameLocator('iframe');
const record=(name,data={})=>{report.checks.push({name,...data});console.log('PASS',name);};
function row(frame,id){return frame.locator('[data-task-id='+JSON.stringify(id)+']');}
async function eventually(test,description){
  const end=Date.now()+7000;
  let observed;
  while(Date.now()<end){
    try{observed=await test();if(observed)return observed;}catch{}
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  throw new Error(description+'; last observation='+JSON.stringify(observed));
}
async function rows(frame){
  return frame.locator('[data-task-id]:visible').evaluateAll(els=>els.map(el=>{
    const priority=el.querySelector('select[data-task-priority]');
    return {id:el.dataset.taskId,title:el.querySelector('label span').textContent,done:el.querySelector('[data-task-toggle]').checked,
      priority:priority?.value??null,shown:priority?.selectedOptions[0]?.textContent.trim()??null};
  }).sort((a,b)=>a.id.localeCompare(b.id)));
}
function keepIdentity(items){return items.map(({id,title,done})=>({id,title,done}));}
async function compareRows(frame,expected,label){
  await eventually(async()=>assert.deepEqual(await rows(frame),expected)===undefined,label);
}
async function choose(select,level){
  assert.ok(await select.isVisible());assert.ok(await select.isEnabled());
  const options=await select.locator('option').evaluateAll(os=>os.map(o=>({value:o.value,text:o.textContent.trim()})));
  for(const [value,display] of Object.entries(levels))assert.ok(options.some(o=>o.value===value&&o.text.includes(display)),'Missing visible option '+display);
  await select.selectOption(level);
  assert.equal(await select.inputValue(),level);
}
async function add(frame,title,level){
  const before=new Set((await rows(frame)).map(item=>item.id));
  if(level)await choose(frame.locator('#newTaskPriority'),level);
  await frame.locator('#newTask').fill(title);await frame.locator('#addTask').click();
  return eventually(async()=>{
    const item=(await rows(frame)).find(item=>!before.has(item.id)&&item.title===title);
    return item&&(!level||item.priority===level&&item.shown?.includes(levels[level]))&&item.id;
  },'new task should retain its selected priority: '+title);
}
async function edit(frame,id,level){
  const before=await rows(frame);
  await choose(row(frame,id).locator('select[data-task-priority]'),level);
  return eventually(async()=>{
    const after=await rows(frame);
    const updated=after.find(item=>item.id===id);
    assert.deepEqual(after.filter(item=>item.id!==id),before.filter(item=>item.id!==id));
    return updated?.priority===level&&updated.shown?.includes(levels[level])&&after;
  },'editing target task must preserve every other task');
}
async function newModelProject(){
  const old=await page.locator('#project-select').inputValue();
  await page.locator('#new-project').click();
  const id=await eventually(async()=>{
    const id=await page.locator('#project-select').inputValue();return old!==id&&await page.locator('#versions option').count()===0&&id;
  },'open blank project');
  await page.locator('#build-mode').selectOption('model');
  return id;
}
async function openProject(id){
  await page.locator('#project-select').selectOption(id);
  await preview().locator('#newTask').waitFor();
  await preview().locator('[data-task-filter="all"]').click();
}
async function generate(key,prompt,{sameAllowed=false,requirePriority=true}={}){
  const result={key,prompt,before:await page.locator('#versions option').count()};
  report.rounds.push(result);
  await page.evaluate(()=>{
    const node=document.querySelector('#build-progress-text'),lines=[];
    const observer=new MutationObserver(()=>{const line=node.textContent.trim();if(line&&line!==lines.at(-1))lines.push(line);});
    observer.observe(node,{subtree:true,childList:true,characterData:true});
    window.finishPrioritySmokeProgress=()=>{observer.disconnect();return lines;};
  });
  const start=Date.now();
  await page.locator('#prompt').fill(prompt);await page.locator('#send').click();
  await page.waitForFunction(()=>document.querySelector('#send').disabled,null,{timeout:10000});
  await page.waitForFunction(()=>!document.querySelector('#send').disabled,null,{timeout:480000});
  result.ms=Date.now()-start;
  result.after=await page.locator('#versions option').count();
  result.progress=await page.evaluate(()=>window.finishPrioritySmokeProgress());
  result.feedback=await page.locator('#messages .msg.assistant').last().innerText();
  result.engine=await page.locator('#engine').innerText();
  console.log('MODEL',key,result.ms+'ms',result.before+'→'+result.after,result.feedback.slice(-180));
  assert.match(result.engine,/Qwen2.5-Coder 1.5B/u);
  assert.ok(result.progress.some(line=>/已生成\s*\d+\s*个字符/u.test(line)),'Expected visible streamed model output: '+result.progress);
  assert.ok(result.after===result.before+1||sameAllowed&&result.after===result.before,'Unexpected version outcome: '+result.feedback);
  if(sameAllowed&&result.after===result.before)assert.match(result.feedback,/复验|实测|验证|验收/u);
  if(requirePriority){
    const checks=await page.locator('#messages .msg.assistant').last().locator('li').allTextContents();
    assert.ok(checks.some(line=>line.includes('优先级')&&/高|中|低|新增|编辑|修改|验|实测/u.test(line)),
      'The verification details should identify the priority behavior actually checked: '+result.feedback);
  }
  await page.locator('#code-tab').click();
  await writeFile(join(dir,key+'-source.html'),await page.locator('#source').innerText());
  await page.locator('#preview-tab').click();
  return result;
}
async function expectUpgrade(frame,before){
  await frame.locator('#newTaskPriority').waitFor();
  return eventually(async()=>{
    const migrated=await rows(frame);assert.deepEqual(keepIdentity(migrated),keepIdentity(before));
    return migrated.every(item=>item.priority==='medium'&&item.shown?.includes('中'))&&migrated;
  },'legacy names, ids and checkboxes survive with visible middle priority');
}
async function offlineRound(expected){
  const pending=page.waitForEvent('download');await page.locator('#export').click();
  const file=join(dir,'task-priority-export.html');await (await pending).saveAs(file);
  const offline=await context.newPage();
  try{
    await offline.route(/^https?:/u,route=>route.abort());
    await offline.goto(pathToFileURL(file).href);
    const f=offline.frameLocator('iframe');await f.locator('#newTaskPriority').waitFor();
    await compareRows(f,expected,'offline snapshot should equal host tasks');
    const id=await add(f,'离线修改核验','high');
    const after=await edit(f,id,'low');await offline.waitForTimeout(260);await offline.reload();
    await f.locator('#newTaskPriority').waitFor();await compareRows(f,after,'offline priority edit should survive reloading file');
    record('standalone export retains saved values and works with all HTTP traffic blocked',{added:id,rows:after});
  }finally{await offline.close();}
}
try{
  await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('#new-project').waitFor();
  // This optional case is run against the real V5 public project's saved chat.
  if(process.env.LOOPLANE_PENDING_PRIORITY_PROJECT){
    report.pendingProject=process.env.LOOPLANE_PENDING_PRIORITY_PROJECT;await openProject(report.pendingProject);
    const before=await rows(preview());assert.ok(before.length);assert.equal(await preview().locator('#newTaskPriority').count(),0);
    await generate('history-repair','你没加，请修复');
    const migrated=await expectUpgrade(preview(),before);const changed=await edit(preview(),migrated[0].id,'high');
    record('repair-only complaint recovers missing priority from older project chat',{before,after:changed});
  }
  if(process.env.LOOPLANE_PRIORITY_PROJECT){
    report.project=process.env.LOOPLANE_PRIORITY_PROJECT;await openProject(report.project);
  }else{
    report.project=await newModelProject();await generate('plain','做一个待办清单，可以添加、勾选和删除任务。',{requirePriority:false});
    const id=await add(preview(),'已有的审阅记录');
    await row(preview(),id).locator('[data-task-toggle]').check();
    await eventually(async()=>(await rows(preview())).find(r=>r.id===id)?.done,'original completed status');
  }
  const before=await rows(preview());
  assert.ok(before.length,'existing project should contain one or more records');
  assert.equal(await preview().locator('#newTaskPriority').count(),0,'existing project must start without a priority control');
  await generate('feature','新增任务优先级');
  const migrated=await expectUpgrade(preview(),before);record('legacy records retain ids, titles and completion; default priority is visible',{before,migrated});
  const first=await add(preview(),'同名交付事项','high'),second=await add(preview(),'同名交付事项','low'),third=await add(preview(),'中优先级材料','medium');
  assert.notEqual(first,second);record('create high, low and middle priorities through the new-task selector',{first,second,third,rows:await rows(preview())});
  await edit(preview(),first,'medium');await edit(preview(),second,'high');const edited=await edit(preview(),third,'low');
  record('three row edits isolate records including duplicate titles',{rows:edited});
  await generate('follow-up','还是没有，请修复',{sameAllowed:true});await preview().locator('#newTaskPriority').waitFor();
  await compareRows(preview(),edited,'generic repair must keep actual priorities and stable ids');
  const repaired=await edit(preview(),first,'low');record('generic repair explicitly verifies priorities and leaves row controls usable',{rows:repaired});
  await page.waitForTimeout(250);await page.reload({waitUntil:'domcontentloaded'});
  await preview().locator('#newTaskPriority').waitFor();await compareRows(preview(),repaired,'reloaded saved project priorities');
  await page.screenshot({path:join(dir,'after-reload.png')});record('reload preserves every visible priority and completion status',{rows:repaired});
  await offlineRound(repaired);
  report.freshProject=await newModelProject();assert.notEqual(report.project,report.freshProject);
  await generate('fresh','做一个待办清单，支持任务优先级。');
  await preview().locator('#newTaskPriority').waitFor();
  const ids=new Set(repaired.map(item=>item.id));assert.ok((await rows(preview())).every(item=>!ids.has(item.id)));
  const fresh=await add(preview(),'第一轮就能选择优先级','low');
  const freshRows=await edit(preview(),fresh,'high');
  record('a separate project supports priorities on its first turn',{rows:freshRows});
  await openProject(report.project);await compareRows(preview(),repaired,'separate projects retain independent records');
  assert.deepEqual(report.pageErrors,[]);report.pass=true;
}catch(error){
  report.pass=false;report.error=error.stack;process.exitCode=1;console.error('FAIL',error.message);
  report.lastText=await preview().locator('body').innerText({timeout:1800}).catch(()=>null);
  await page.screenshot({path:join(dir,'failure.png')}).catch(()=>{});
}finally{
  report.finished=new Date().toISOString();await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));
  await context.close();if(server)await new Promise(resolve=>server.close(resolve));console.log('Evidence',dir);
}
