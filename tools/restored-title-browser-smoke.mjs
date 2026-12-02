// npm install --no-save playwright@1.65.1. Requires Google Chrome with WebGPU for creating model games.
// node tools/restored-title-browser-smoke.mjs [url] [evidence-directory]
// LOOPLANE_MODEL_PROFILE selects an isolated browser profile with optional cached weights.
// LOOPLANE_TITLE_RAW_PROJECT selects a saved project with raw HTML in v1.
// LOOPLANE_TITLE_RAW_EXPECTED is its previously requested title (defaults to 星河棋盘).
// LOOPLANE_TITLE_COMPONENT_PROJECT optionally selects an existing rule-component game with v1 history.
// LOOPLANE_TITLE_COMPONENT_EXPECTED additionally tests an earlier failed title request on that game.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createAppServer} from '../server.mjs';
const {chromium}=await import(process.env.LOOPLANE_PLAYWRIGHT_MODULE||'playwright');
const url=new URL(process.argv[2]||'http://127.0.0.1:4173/').href;
const dir=resolve(process.argv[3]||await mkdtemp(join(tmpdir(),'looplane-title-evidence-')));
const profile=process.env.LOOPLANE_MODEL_PROFILE||await mkdtemp(join(tmpdir(),'looplane-title-profile-'));
const report={url,started:new Date().toISOString(),rounds:[],checks:[],pageErrors:[]};
await mkdir(dir,{recursive:true});
let server;
if(url==='http://127.0.0.1:4173/'&&!await fetch(url).then(r=>r.ok).catch(()=>false)){
  server=createAppServer();await new Promise((r,j)=>server.once('error',j).listen(4173,'127.0.0.1',r));
}
const ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,viewport:{width:1440,height:1000},acceptDownloads:true});
const page=await ctx.newPage();page.setDefaultTimeout(9000);const live=()=>page.frameLocator('#frame').frameLocator('iframe');
ctx.on('page',p=>p.on('pageerror',e=>report.pageErrors.push(e.message)));page.on('pageerror',e=>report.pageErrors.push(e.message));
const hash=text=>createHash('sha256').update(text).digest('hex');
const check=(name,data={})=>{report.checks.push({name,...data});console.log('PASS',name);};
async function until(fn,description){
  const end=Date.now()+7500;let last;
  while(Date.now()<end){try{last=await fn();if(last)return last;}catch{}await new Promise(r=>setTimeout(r,65));}
  throw Error(description+'; last observation='+JSON.stringify(last));
}
async function source(name){
  await page.locator('#code-tab').click();const html=await page.locator('#source').innerText();await page.locator('#preview-tab').click();
  await writeFile(join(dir,name+'.html'),html);
  const shape=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    const heading=doc.querySelector('h1,[role="heading"][aria-level="1"]');
    const title=doc.title;
    const data={title,heading:heading?.textContent.trim()??null,
      scripts:[...doc.scripts].map(s=>[s.getAttribute('src'),s.textContent]),
      styles:[...doc.querySelectorAll('style,link[rel=stylesheet]')].map(s=>[s.getAttribute('href'),s.textContent]),
      controls:[...doc.querySelectorAll('input,select,button')].map(e=>[e.localName,e.id,e.getAttribute('type'),e.textContent])};
    // The fixtures use plain text titles. Every remaining tag, attribute,
    // style and script must retain its structure when only the title changes.
    doc.querySelector('title')?.remove();heading?.remove();
    const serializer=doc.documentElement.cloneNode(true);
    const walker=doc.createTreeWalker(serializer,NodeFilter.SHOW_TEXT);
    const blanks=[];let node;while((node=walker.nextNode()))if(!node.data.trim())blanks.push(node);for(const blank of blanks)blank.remove();
    return {...data,nonTitle:serializer.outerHTML};
  },html);
  return {hash:hash(html),title:shape.title,heading:shape.heading,scripts:hash(JSON.stringify(shape.scripts)),styles:hash(JSON.stringify(shape.styles)),controls:hash(JSON.stringify(shape.controls)),nonTitle:hash(shape.nonTitle)};
}
function sameApp(a,b){
  for(const key of ['scripts','styles','controls','nonTitle'])assert.equal(b[key],a[key],'Unexpected change to '+key);
}
async function state(frame=live()){
  return frame.locator('body').evaluate(body=>({board:[...body.querySelectorAll('[data-cell]')].map(c=>Number(c.textContent.trim()||0)),
    score:body.querySelector('#game-score,#score')?.textContent.trim()??null,best:body.querySelector('#game-best')?.textContent.trim()??null}));
}
async function visibleTitle(title,frame=live()){
  await frame.getByRole('heading',{name:title,exact:true}).first().waitFor();
}
async function restore(version){
  const count=await page.locator('#versions option').count();assert.ok(version<count);
  await page.locator('#versions').selectOption(String(version-1));await page.locator('#restore').click();
  await page.waitForFunction(n=>document.querySelector('#versions').options.length===n+1&&!document.querySelector('#send').disabled,count);
  assert.match(await page.locator('#messages .assistant').last().innerText(),new RegExp('已恢复 v'+version));
}
async function send(key,prompt){
  const r={key,prompt,before:await page.locator('#versions option').count()};report.rounds.push(r);
  const usersBefore=await page.locator('#messages .user').count();
  await page.evaluate(()=>{
    const box=document.querySelector('#build-progress-text'),messages=[];const watch=new MutationObserver(()=>{const s=box.textContent.trim();if(s&&s!==messages.at(-1))messages.push(s);});
    watch.observe(box,{childList:true,subtree:true,characterData:true});window.finishTitleSmokeProgress=()=>{watch.disconnect();return messages;};
  });
  const start=Date.now();await page.locator('#prompt').fill(prompt);await page.locator('#send').click();
  // A directed title edit can finish before the next automation event; observe
  // the new user message and its assistant reply instead of requiring a long busy phase.
  const oldCount=r.before;
  await page.waitForFunction(({prompt,oldCount,usersBefore})=>{
    const users=document.querySelectorAll('#messages .user'),last=document.querySelector('#messages .msg:last-child');
    return users.length===usersBefore+1&&users[users.length-1]?.innerText.trim()===prompt&&last?.classList.contains('assistant')&&!document.querySelector('#send').disabled&&document.querySelector('#versions').options.length>=oldCount;
  },{prompt,oldCount,usersBefore},{timeout:480000});
  r.ms=Date.now()-start;r.after=await page.locator('#versions option').count();r.feedback=await page.locator('#messages .assistant').last().innerText();
  r.progress=await page.evaluate(()=>window.finishTitleSmokeProgress());
  if(!['component-create','component-theme'].includes(key)){
    assert.match(r.feedback,/本地标题编辑/u);
    assert.ok(!r.progress.some(s=>/已生成\s*\d+\s*个字符|正在解析应用配置|正在本机编写 HTML/u.test(s)),'Unexpected model inference during local title edit');
  }
  console.log('TURN',key,r.ms+'ms',r.before+'→'+r.after,r.feedback.slice(-180));return r;
}
async function newProject(){
  const prior=await page.locator('#project-select').inputValue();await page.locator('#new-project').click();
  const id=await until(async()=>{const n=await page.locator('#project-select').inputValue();return n!==prior&&await page.locator('#versions option').count()===0&&n;},'new blank project');
  await page.locator('#build-mode').selectOption('model');return id;
}
async function selectProject(id){await page.locator('#project-select').selectOption(id);await live().locator('body').waitFor();}
async function play(){
  const f=live();await f.locator('#game-board').click();const first=await state();
  for(let n=0;n<32;n++){
    await page.keyboard.press(['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'][n%4]);
    await page.waitForTimeout(110);const current=await state();
    if(current.board.length===16&&Number(current.score)>Number(first.score)&&current.board.some((v,i)=>v!==first.board[i]))return current;
  }throw Error('Could not observe a scored merge');
}
async function exportCheck(title,expected,name){
  const pending=page.waitForEvent('download');await page.locator('#export').click();const file=join(dir,name+'-export.html');await (await pending).saveAs(file);
  const offline=await ctx.newPage();
  try{await offline.route(/^https?:/u,r=>r.abort());await offline.goto(pathToFileURL(file).href);const f=offline.frameLocator('iframe');
    await visibleTitle(title,f);await until(async()=>assert.deepEqual(await state(f),expected)===undefined,'exported state and title');
  }finally{await offline.close();}
}
try{
  await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('#new-project').waitFor();
  if(process.env.LOOPLANE_TITLE_RAW_PROJECT){
    report.rawProject=process.env.LOOPLANE_TITLE_RAW_PROJECT;await selectProject(report.rawProject);
    // First action stays in the original public conversation: no repeated title.
    const expected=process.env.LOOPLANE_TITLE_RAW_EXPECTED||'星河棋盘';
    const pre=await source('raw-before-follow-up'),preState=await state();
    const result=await send('raw-old-feedback','刚才的修改失败了，请修复。');await visibleTitle(expected);
    const post=await source('raw-after-follow-up');sameApp(pre,post);
    assert.equal(post.title,expected);assert.equal(post.heading,expected);
    assert.equal((await page.locator('#project-select option:checked').innerText()).trim(),expected);
    await until(async()=>assert.deepEqual(await state(),preState)===undefined,'repair-only title edit keeps the raw board unchanged');
    check('repair-only message recovers earlier requested title',{pre,post,preState,afterState:await state(),version:result.after});
    await restore(1);const restored=await source('raw-restored-v1'),oldState=await state();
    const nextTitle=expected==='夜航棋盘'?'冬日棋盘':'夜航棋盘';
    const rename=await send('raw-direct-title','只把应用标题改成「'+nextTitle+'」，其余保持不变。');
    assert.equal(rename.after,rename.before+1);await visibleTitle(nextTitle);
    const next=await source('raw-title-only');sameApp(restored,next);assert.equal(next.title,nextTitle);assert.equal(next.heading,nextTitle);
    await until(async()=>assert.deepEqual(await state(),oldState)===undefined,'renaming archived raw source retains its original board and score');
    await page.reload();await visibleTitle(nextTitle);await exportCheck(nextTitle,oldState,'raw');
    check('restored raw source keeps scripts, style, controls and board on rename, reload and offline export',{restored,next,oldState});
  }
  if(process.env.LOOPLANE_TITLE_COMPONENT_PROJECT){report.componentProject=process.env.LOOPLANE_TITLE_COMPONENT_PROJECT;await selectProject(report.componentProject);}
  else{
    report.componentProject=await newProject();const gen=await send('component-create','做一个 2048 游戏，支持方向键、合并计分和重新开始。');
    assert.equal(gen.after,1);assert.ok(gen.progress.some(s=>/已生成\s*\d+/u.test(s)),'Expected streamed real model output');
  }
  if(process.env.LOOPLANE_TITLE_COMPONENT_EXPECTED){
    const expected=process.env.LOOPLANE_TITLE_COMPONENT_EXPECTED;
    const pre=await source('component-before-follow-up'),before=await state();
    const result=await send('component-old-feedback','刚才的修改失败了，请修复。');
    await visibleTitle(expected);const post=await source('component-after-follow-up');sameApp(pre,post);
    assert.equal(post.title,expected);await until(async()=>assert.deepEqual(await state(),before)===undefined,'repair-only request preserves played component state');
    check('repair-only message fixes a failed title request on the existing component',{pre,post,before,version:result.after});
  }
  if(await page.locator('#versions option').count()<2){
    const theme=await send('component-theme','把这个游戏改为深色主题，保留玩法。');assert.equal(theme.after,2);
  }
  const game=await play();await page.waitForTimeout(250);
  await restore(1);await until(async()=>assert.deepEqual(await state(),game)===undefined,'restored component keeps the played grid');
  const base=await source('component-restored-v1');
  const title=base.title==='晚风方块'?'周末方块':'晚风方块';
  const titleTurn=await send('component-title','只将应用标题改为「'+title+'」，其他都保持不变。');
  assert.equal(titleTurn.after,titleTurn.before+1);await visibleTitle(title);
  const patched=await source('component-title-only');sameApp(base,patched);assert.equal(patched.title,title);
  assert.equal((await page.locator('#project-select option:checked').innerText()).trim(),title);
  await until(async()=>assert.deepEqual(await state(),game)===undefined,'current board and score after title change');
  await page.reload();await visibleTitle(title);await until(async()=>assert.deepEqual(await state(),game)===undefined,'reopened board and score');
  await exportCheck(title,game,'component');
  const next=await play();check('restored component retains played board, controls and code on title edit, reload and offline export',{base,patched,game,next});
  const automatic=await send('component-automatic-title','把应用标题改一下。');
  assert.equal(automatic.after,automatic.before+1);
  const suggested=await source('component-automatic-title');assert.ok(suggested.title&&suggested.title!==title);
  sameApp(patched,suggested);await visibleTitle(suggested.title);
  assert.equal((await page.locator('#project-select option:checked').innerText()).trim(),suggested.title);
  await until(async()=>assert.deepEqual(await state(),next)===undefined,'automatic title keeps the current board and score');
  const repeat=await send('component-existing-title','只把标题改成「'+suggested.title+'」。');
  assert.equal(repeat.before,repeat.after);assert.match(repeat.feedback,/当前标题已经是/u);
  await visibleTitle(suggested.title);
  check('automatic title and repeat request name the actual visible title and preserve state',{title:suggested.title,before:next,after:await state()});
  await page.screenshot({path:join(dir,'after-component-edit.png')});assert.deepEqual(report.pageErrors,[]);report.pass=true;
}catch(error){report.pass=false;report.error=error.stack;process.exitCode=1;console.error('FAIL',error.message);await page.screenshot({path:join(dir,'failure.png')}).catch(()=>{});}
finally{await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));await ctx.close();if(server)await new Promise(r=>server.close(r));console.log('Evidence',dir);}
