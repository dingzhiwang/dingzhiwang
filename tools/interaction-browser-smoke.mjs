// npm install --no-save playwright@1.65.1; install Google Chrome with WebGPU enabled.
// node tools/interaction-browser-smoke.mjs [base-url] [evidence-directory]
// Set LOOPLANE_MODEL_PROFILE to an isolated Chrome test profile to reuse cached weights.
const {chromium}=await import(process.env.LOOPLANE_PLAYWRIGHT_MODULE || 'playwright');
import {createAppServer} from '../server.mjs';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const url=new URL(process.argv[2] || process.env.LOOPLANE_BASE_URL || 'http://127.0.0.1:4173/').href;
const dir=resolve(process.argv[3] || process.env.LOOPLANE_MODEL_ARTIFACTS || await mkdtemp(join(tmpdir(),'looplane-interactions-evidence-')));
const profile=process.env.LOOPLANE_MODEL_PROFILE || await mkdtemp(join(tmpdir(),'looplane-interactions-profile-'));
console.log('Testing',url,'Evidence',dir);
const prompts={game:'做一个 2048 游戏，支持键盘方向键移动与合并、累积分数和重新开始。',tasks:'做一个待办任务清单，可以新增任务、标记完成、删除任务，刷新后保留任务。',revise:'请把这个清单的标题改成「周五收尾清单」，保留已有任务和勾选状态。'};
await mkdir(dir,{recursive:true});
const report={started:new Date().toISOString(),url,prompts,rounds:[],checks:[],pageErrors:[]};
let server;
if(url.startsWith('http://127.0.0.1:4173/') && !await fetch(url).then(r=>r.ok).catch(()=>false)){
  server=createAppServer();await new Promise((ok,bad)=>server.once('error',bad).listen(4173,'127.0.0.1',ok));
}
const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,viewport:{width:1440,height:1000},acceptDownloads:true});
const page=await context.newPage();page.setDefaultTimeout(10000);
page.on('pageerror',e=>report.pageErrors.push(e.message));
const frame=()=>page.frameLocator('#frame').frameLocator('iframe');
const check=(name,data)=>{report.checks.push({name,...data});console.log('PASS',name);};
const pause=t=>new Promise(r=>setTimeout(r,t));
async function waitUntil(fn,ms=5000){const until=Date.now()+ms;let last;while(Date.now()<until){try{last=await fn();if(last)return last;}catch{}await pause(55);}throw Error('Timed out waiting for expected state: '+String(fn).slice(0,220)+' last='+JSON.stringify(last));}
async function newProject(){
 const before=await page.locator('#project-select').inputValue();
 await page.locator('#new-project').click();
 const id=await waitUntil(async()=>{const cur=await page.locator('#project-select').inputValue();return cur!==before&&await page.locator('#versions option').count()===0&&cur;});
 await page.locator('#build-mode').selectOption('model');
 return id;
}
async function generate(key,expected){
 const prompt=prompts[key],start=Date.now();
 const row={key,prompt};report.rounds.push(row);
 await page.evaluate(()=>{
   const lines=[],node=document.querySelector('#build-progress-text');
   const watcher=new MutationObserver(()=>{const value=node.textContent.trim();if(value&&value!==lines.at(-1))lines.push(value);});
   watcher.observe(node,{childList:true,subtree:true,characterData:true});
   window.readInteractionProgress=()=>{watcher.disconnect();return lines;};
 });
 await page.locator('#prompt').fill(prompt);await page.locator('#send').click();
 await page.waitForFunction(()=>document.querySelector('#send').disabled,null,{timeout:10000});
 await page.waitForFunction(()=>!document.querySelector('#send').disabled,null,{timeout:480000});
 row.ms=Date.now()-start;row.versions=await page.locator('#versions option').count();
 row.progress=await page.evaluate(()=>window.readInteractionProgress());
 row.chat=(await page.locator('#messages').innerText()).slice(-1550);
 row.engine=await page.locator('#engine').innerText();
 assert.equal(row.versions,expected,'New version missing. '+row.chat);
 if(key==='revise'){
   assert.match(row.engine,/本地标题编辑/u);
   assert.ok(row.progress.every(line=>!/模型正在|已生成\s*\d+\s*个字符/u.test(line)),'A title-only edit invoked inference');
 }else{
   assert.match(row.engine,/Qwen2.5-Coder 1.5B/u);
   assert.ok(row.progress.some(line=>/已生成\s*\d+\s*个字符/u.test(line)),'No streamed model output was observed');
 }
 await page.locator('#code-tab').click();
 const source=await page.locator('#source').innerText();row.sourceLength=source.length;
 await writeFile(join(dir,key+'-source.html'),source);
 await page.locator('#preview-tab').click();
 console.log('GENERATED',key,row.ms+'ms',row.engine);
}
async function gameState(f){
 return f.locator('#game-board').evaluate(board=>({board:Array.from(board.querySelectorAll('[data-cell]'),n=>Number(n.textContent.trim()||0)),score:Number(board.ownerDocument.querySelector('#game-score').textContent),best:Number(board.ownerDocument.querySelector('#game-best').textContent)}));
}
// Independent oracle: slide each line toward the pressed edge and account for each equal pair once.
function expectedMove(board,dir){
 let score=0;const next=Array(16).fill(0);
 for(let line=0;line<4;line++){
  const ids=[0,1,2,3].map(i=>dir==='left'?line*4+i:dir==='right'?line*4+3-i:dir==='up'?i*4+line:(3-i)*4+line);
  const values=ids.map(i=>board[i]).filter(Boolean), merged=[];
  while(values.length){let n=values.shift();if(n===values[0]){n+=values.shift();score+=n;}merged.push(n);}
  merged.forEach((n,index)=>{next[ids[index]]=n;});
 }
 return {next,score,dir,changed:board.some((n,i)=>n!==next[i])};
}
async function keyMove(p,f,spin=0){
 const before=await gameState(f);
 const choices=['left','down','right','up'].map((_,i,a)=>a[(i+spin)%a.length]).map(dir=>expectedMove(before.board,dir)).filter(c=>c.changed).sort((a,b)=>b.score-a.score);
 assert.ok(choices.length);const {next,dir,score}=choices[0];
 await f.locator('#game-board').click();await p.keyboard.press('Arrow'+dir[0].toUpperCase()+dir.slice(1));
 let after,additions;
 const valid=()=>{additions=after.board.filter((n,i)=>!next[i]&&n);return next.every((v,i)=>!v||after.board[i]===v)&&additions.length===1&&[2,4].includes(additions[0])&&after.score===before.score+score;};
 // HTML updates cross the Worker boundary one cell at a time.
 // Observe the full settled condition before comparing to the independent oracle.
 try{await waitUntil(async()=>{after=await gameState(f);return valid();});}
 catch{throw Error('Keyboard move did not settle to the expected board: '+JSON.stringify({dir,before,next,score,after}));}
 return {key:dir,scoreAdded:score,spawn:additions[0],before,after};
}
async function restart(f){
 const best=Number(await f.locator('#game-best').innerText());
 await f.locator('#game-restart').click();
 return await waitUntil(async()=>{const s=await gameState(f);return s.score===0&&s.best===best&&s.board.filter(Boolean).length===2&&s;});
}
async function snapshot(f){
 return await f.locator('[data-task-id]').evaluateAll(rows=>rows.map(r=>({id:r.getAttribute('data-task-id'),text:r.querySelector('label span').textContent,checked:r.querySelector('[data-task-toggle]').checked,done:r.classList.contains('completed')})));
}
async function add(f,text){
 await f.locator('#newTask').fill(text);await f.locator('#addTask').click();
 await waitUntil(async()=>(await snapshot(f)).some(r=>r.text===text));
}
async function exportFile(name,validate){
 const pending=page.waitForEvent('download');await page.locator('#export').click();
 const file=join(dir,name+'-export.html');await (await pending).saveAs(file);
 const p=await context.newPage();p.setDefaultTimeout(8500);await p.route(/^https?:/u,r=>r.abort());
 try{await p.goto(pathToFileURL(file).href);await validate(p,p.frameLocator('iframe'));}
 finally{await p.close();}
}
try{
 await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('#new-project').waitFor();
 report.gameId=await newProject();await generate('game',1);
 const g=frame();
 const start=await waitUntil(async()=>{const s=await gameState(g);return s.board.length===16&&s.board.filter(Boolean).length===2&&s;});
 assert.equal(start.score,0);check('2048 initial two tiles and zero score',{start});
 const moves=[];
 do{moves.push(await keyMove(page,g,moves.length%4));}while(moves.length<4 || (!moves.some(m=>m.scoreAdded>0)&&moves.length<20));
 assert.ok(moves.some(m=>m.scoreAdded>0));check('keyboard moves, merges, per-move scores and one spawn',{moves});
 const played=moves.at(-1).after;
 await pause(200);await page.reload({waitUntil:'domcontentloaded'});
 await waitUntil(async()=>assert.deepEqual(await gameState(frame()),played)===undefined);check('game reload restores board and scores',{played});
 await exportFile('game',async(p,f)=>{await waitUntil(async()=>assert.deepEqual(await gameState(f),played)===undefined);const move=await keyMove(p,f);const reset=await restart(f);check('offline game export, keyboard and restart',{move,reset});});
 const reset=await restart(frame());check('workspace restart preserves best score',{reset});
 await page.screenshot({path:join(dir,'game.png')});
 report.taskId=await newProject();assert.notEqual(report.taskId,report.gameId);await generate('tasks',1);
 const list=frame();await list.locator('#newTask').waitFor();assert.deepEqual(await snapshot(list),[]);
 const first='核对交付物',second='归档验收截图';
 await add(list,first);await add(list,second);
 const row=t=>list.locator('[data-task-id]').filter({hasText:t});
 await row(first).locator('[data-task-toggle]').click();await waitUntil(async()=>(await snapshot(list)).find(r=>r.text===first)?.done);
 await row(first).locator('[data-task-toggle]').click();await waitUntil(async()=>!(await snapshot(list)).find(r=>r.text===first)?.done);
 await row(second).locator('[data-task-toggle]').click();await waitUntil(async()=>(await snapshot(list)).find(r=>r.text===second)?.done);
 await row(first).locator('[data-task-delete]').click();const saved=await waitUntil(async()=>{const s=await snapshot(list);return s.length===1&&s[0].text===second&&s[0].checked&&s[0].done&&s;});
 check('separate task project adds two, toggles individual completion, deletes only requested item',{saved});
 await pause(200);await generate('revise',2);
 await frame().getByRole('heading',{name:'周五收尾清单',exact:true}).waitFor();
 assert.deepEqual(await snapshot(frame()),saved);check('model revision changes heading and preserves checked task',{saved});
 await page.screenshot({path:join(dir,'tasks-revised.png')});await page.reload({waitUntil:'domcontentloaded'});
 await frame().getByRole('heading',{name:'周五收尾清单',exact:true}).waitFor();assert.deepEqual(await snapshot(frame()),saved);
 check('revised task project survives refresh',{});
 await exportFile('tasks',async(p,f)=>{await f.getByRole('heading',{name:'周五收尾清单',exact:true}).waitFor();assert.deepEqual(await snapshot(f),saved);await add(f,'离线可用');await f.getByRole('button',{name:'删除「离线可用」'}).click();await waitUntil(async()=>assert.deepEqual(await snapshot(f),saved)===undefined);check('independent offline task export can add and delete',{saved});});
 await page.locator('#project-select').selectOption(report.gameId);await waitUntil(async()=>assert.deepEqual(await gameState(frame()),reset)===undefined);
 await page.locator('#project-select').selectOption(report.taskId);await frame().getByRole('heading',{name:'周五收尾清单',exact:true}).waitFor();assert.deepEqual(await snapshot(frame()),saved);check('switching projects restores their independent state',{});
 await page.locator('#versions').selectOption('0');await page.locator('#restore').click();
 await page.waitForFunction(()=>document.querySelector('#versions').options.length===3&&!document.querySelector('#send').disabled);
 await frame().locator('#newTask').waitFor();assert.notEqual(await frame().locator('h1').innerText(),'周五收尾清单');assert.deepEqual(await snapshot(frame()),saved);check('restore v1 into v3 keeps current tasks',{});
 assert.deepEqual(report.pageErrors,[]);report.pass=true;
}catch(e){report.pass=false;report.failure=e.stack;console.error('FAIL',e.message);process.exitCode=1;await page.screenshot({path:join(dir,'failure.png')}).catch(()=>{});}
finally{report.finished=new Date().toISOString();await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));await context.close();if(server)await new Promise(r=>server.close(r));}
