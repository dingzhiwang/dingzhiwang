// npm install --no-save playwright@1.65.1, then run with Chrome installed and WebGPU enabled.
// Use a driver matching Chrome; older Playwright versions can miss cross-process preview frames.
// node tools/model-browser-smoke.mjs https://your-deployment.example/
// LOOPLANE_MODEL_PROFILE may point to a dedicated test profile to reuse downloaded weights.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium}=await import(process.env.LOOPLANE_PLAYWRIGHT_MODULE || 'playwright');
const url = new URL(process.argv[2] || process.env.LOOPLANE_BASE_URL || 'http://127.0.0.1:4173/').href;
const profile=process.env.LOOPLANE_MODEL_PROFILE || await mkdtemp(join(tmpdir(),'looplane-model-profile-'));
const artifacts=process.env.LOOPLANE_MODEL_ARTIFACTS || await mkdtemp(join(tmpdir(),'looplane-model-evidence-'));
await mkdir(artifacts,{recursive:true});
const prompts=[
  '做一个叫「聚餐分账」的网页。给餐费金额、小费百分比、用餐人数各一个输入框。点击「计算」后显示人均含小费的金额，保留两位小数。例如 90 元、20%、3 人，人均 36.00 元。',
  '在现有计算结果中，增加一项「全桌合计」。它是人均金额乘人数，已经包含小费。保留现有的人均、输入框和计算按钮。例如 90 元、20%、3 人，应显示「人均 36.00 元，全桌合计 108.00 元」。'
];
const evidence={url,prompts,rounds:[],checks:[],progress:[]};
const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,viewport:{width:1366,height:900},acceptDownloads:true});
let page=await context.newPage();
page.setDefaultTimeout(12000);
const mounted=()=>page.frameLocator('#frame').frameLocator('iframe');
const pageErrors=[];
context.on('page',p=>p.on('pageerror',error=>pageErrors.push(error.message)));
page.on('pageerror',error=>pageErrors.push(error.message));
console.log('Target',url,'Evidence',resolve(artifacts));

async function confirmAmounts(frame,expectTotal,label) {
  const inputs=frame.locator('input').filter({visible:true});
  await inputs.first().waitFor();
  assert.equal(await inputs.count(),3,'expected three meal-split inputs');
  for(const [amount,tip,people,each,total] of [[90,20,3,'36.00','108.00'],[120,10,2,'66.00','132.00']]) {
    for(const [i,v] of [amount,tip,people].entries()) await inputs.nth(i).fill(String(v));
    await frame.locator('button,input[type="submit"],input[type="button"]').first().click();
    const expected=expectTotal?[each,total]:[each];
    for(const item of expected){
      const value=new RegExp('(?:^|[^0-9])'+item.replace('.','\\.')+'(?:$|[^0-9])');
      await frame.getByText(value).first().waitFor({timeout:3500});
    }
    evidence.checks.push({label,input:[amount,tip,people],expected,rendered:(await frame.locator('body').innerText()).trim().slice(-200)});
  }
  console.log('PASS',label);
}
async function readSource(){
  await page.locator('#code-tab').click();
  const text=await page.locator('#source').innerText();
  await page.locator('#preview-tab').click();
  assert.match(text,/<script\b/iu);
  return text;
}
async function runRound(round){
  await page.locator('#prompt').fill(prompts[round-1]);
  const start=Date.now();
  await page.locator('#send').click();
  await page.locator('#build-progress').waitFor({state:'visible',timeout:15000});
  await page.waitForFunction(()=>!document.getElementById('send').disabled,null,{timeout:540000});
  const chat=await page.locator('#messages').innerText();
  const versions=await page.locator('#versions option').count();
  assert.equal(versions,round,'model generation failed: '+chat.slice(-650));
  assert.match(await page.locator('#engine').innerText(),/Qwen2.5-Coder 1.5B/u);
  const ms=Date.now()-start;
  await confirmAmounts(mounted(),round===2,'v'+round+' preview');
  const html=await readSource();
  const sha=createHash('sha256').update(html).digest('hex');
  evidence.rounds.push({round,ms,engine:await page.locator('#engine').innerText(),sha256:sha,htmlLength:html.length});
  await writeFile(join(artifacts,'source-v'+round+'.html'),html);
  console.log('GENERATED',round,ms+'ms',html.length+' chars');
  return html;
}
try {
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.locator('#new-project').click();
  await page.waitForFunction(()=>document.body.classList.contains('is-start')&&document.querySelector('#versions').options.length===0);
  await page.locator('#build-mode').selectOption('model');
  await page.waitForFunction(()=>document.getElementById('model-note').textContent.includes('0.9 GB'),null,{timeout:10000});
  evidence.deviceNote=await page.locator('#model-note').innerText();
  await page.exposeFunction('noteBuildProgress',text=>{if(text!==evidence.progress.at(-1))evidence.progress.push(text);});
  await page.evaluate(()=>new MutationObserver(()=>window.noteBuildProgress(document.querySelector('#build-progress-text').textContent)).observe(document.getElementById('build-progress-text'),{subtree:true,childList:true,characterData:true}));
  const project=await page.locator('#project-select').inputValue();
  const first=await runRound(1),second=await runRound(2);
  assert.notEqual(first,second);
  await page.screenshot({path:join(artifacts,'workspace-v2.png')});
  // Opening a new tab exercises browser persistence and the public project picker.
  await page.close();
  page=await context.newPage();page.setDefaultTimeout(12000);
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.locator('#project-select').selectOption(project);
  await confirmAmounts(mounted(),true,'reopened v2');
  assert.equal(await readSource(),second);
  const waitDownload=page.waitForEvent('download');
  await page.locator('#export').click();
  const download=await waitDownload;
  const exported=join(artifacts,'exported-v2.html');await download.saveAs(exported);
  const offline=await context.newPage();
  await offline.route(/^https?:/iu,route=>route.abort());
  await offline.goto(pathToFileURL(resolve(exported)).href);
  await confirmAmounts(offline.frameLocator('iframe'),true,'offline HTML export');
  await offline.close();
  await page.locator('#versions').selectOption('0');await page.locator('#restore').click();
  await page.waitForFunction(()=>document.querySelector('#versions').options.length===3&&!document.querySelector('#send').disabled);
  assert.equal(await readSource(),first);
  await confirmAmounts(mounted(),false,'v1 restored as v3');
  assert.ok(evidence.progress.some(line=>line.includes('生成')||line.includes('编写')));
  assert.deepEqual(pageErrors,[]);
  evidence.pass=true;
} catch(error){
  evidence.pass=false;evidence.error=error.message;
  evidence.frames=await Promise.all(page.frames().map(async f=>({
    location:f.url().split('?')[0].slice(0,200), observed:await f.locator('body').innerText({timeout:1200}).then(s=>s.slice(-400)).catch(()=>null)
  })));
  evidence.lastChat=await page.locator('#messages').innerText({timeout:1000}).catch(()=>null);
  evidence.lastStatus=await page.locator('#status').innerText({timeout:1000}).catch(()=>null);
  console.error('FAIL',evidence.error,evidence.lastStatus,evidence.lastChat?.slice(-600));
  process.exitCode=1;
} finally{
  await writeFile(join(artifacts,'evidence.json'),JSON.stringify(evidence,null,2)+'\n');
  await context.close();
}
