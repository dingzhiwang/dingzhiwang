// Run with the same local Playwright installation and server as browser-smoke.mjs.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const browser=await chromium.launch();
const context=await browser.newContext();
if(process.env.LOOPLANE_NO_WEB_LOCKS==='1'){
  await context.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
}
const url=process.env.LOOPLANE_BASE_URL || 'http://127.0.0.1:4173/';
const first=await context.newPage();
const second=await context.newPage();
const errors=[];
for(const tab of [first,second]) tab.on('pageerror',error=>errors.push(error.message));

async function send(tab,text){
  await tab.locator('#prompt').fill(text);
  await tab.locator('#send').click();
}
async function version(tab,count){
  await tab.waitForFunction(n=>document.querySelector('#versions').length===n && !document.querySelector('#send').disabled,count);
}
const selected=tab=>tab.locator('#project-select').inputValue();
async function quick(tab){
  await tab.locator('#build-mode').selectOption('quick');
}
// Pause the validation receipt until the other tab commits. The generated
// iframe still loads normally, and only this tab's single receipt is deferred.
async function holdBuild(tab){
  await tab.evaluate(()=>{
    const hold=event=>{
      const staged=document.querySelector('iframe[title="校验生成结果"]');
      if(event.data?.type!=='looplane:ready' || !staged || event.source!==staged.contentWindow) return;
      event.stopImmediatePropagation();window.removeEventListener('message',hold,true);
      window.releaseLooplaneCheck=()=>{
        delete window.releaseLooplaneCheck;
        window.dispatchEvent(new MessageEvent('message',{source:event.source,data:event.data,origin:event.origin}));
      };
    };
    window.addEventListener('message',hold,true);
  });
}
const waiting=tab=>tab.waitForFunction(()=>typeof window.releaseLooplaneCheck==='function');
const release=tab=>tab.evaluate(()=>window.releaseLooplaneCheck());

try {
  await first.goto(url);await quick(first);
  await send(first,'创建「器材清单」，字段有名称、数量');await version(first,1);
  await send(first,'改成深色模式，隐藏统计，隐藏搜索');await version(first,2);
  await send(first,'字段为名称、数量、购买日期');await version(first,3);
  const frame=first.frameLocator('#frame');
  assert.equal(await frame.getByRole('searchbox').count(),0);
  assert.equal(await frame.locator('.hero-copy p').count(),0);
  const firstId=await selected(first);
  const draft='这条需求还没有发送';
  await first.locator('#prompt').fill(draft);
  const srcdoc=await first.locator('#frame').getAttribute('srcdoc');

  await second.goto(url);await second.locator('#new-project').click();await quick(second);
  const secondId=await selected(second);assert.notEqual(firstId,secondId);
  await send(second,'做一个任务看板，改名为「发布计划」');await version(second,1);
  await first.waitForFunction(()=>[...document.querySelector('#project-select').options].some(o=>o.text==='发布计划'));
  assert.equal(await selected(first),firstId);
  assert.equal(await first.locator('#prompt').inputValue(),draft);
  assert.equal(await first.locator('#frame').getAttribute('srcdoc'),srcdoc);
  console.log('PASS 无关项目变更保留选择、输入草稿和原预览文档');

  await holdBuild(first);await send(first,'改名为「器材档案」');await waiting(first);
  await send(second,'改名为「本周计划」');await version(second,2);
  await release(first);await version(first,4);
  await Promise.all([first.reload(),second.reload()]);
  assert.equal(await selected(first),firstId);assert.equal(await selected(second),secondId);
  assert.equal(await first.locator('#project-name').innerText(),'器材档案');
  assert.equal(await second.locator('#project-name').innerText(),'本周计划');
  console.log('PASS 另一项目写入期间可提交原构建，两页各自刷新恢复');

  await Promise.all([send(first,'改名为「器材档案A」'),send(second,'改名为「本周计划B」')]);
  await Promise.all([version(first,5),version(second,3)]);
  await first.waitForFunction(()=>[...document.querySelector('#project-select').options].some(o=>o.text==='本周计划B'));
  await second.waitForFunction(()=>[...document.querySelector('#project-select').options].some(o=>o.text==='器材档案A'));
  console.log('PASS 并发提交不同项目，两份修改均持久化');

  await second.locator('#project-select').selectOption(firstId);await version(second,5);
  const retry='改名为「等待提交的本页修改」';
  await holdBuild(first);await send(first,retry);await waiting(first);
  await send(second,'改名为「已提交的另一页修改」');await version(second,6);
  await release(first);await version(first,6);
  assert.equal(await first.locator('#project-name').innerText(),'已提交的另一页修改');
  assert.equal(await first.locator('#prompt').inputValue(),retry);
  assert.match(await first.locator('#status').innerText(),/另一标签页.*重试/);
  assert.deepEqual(errors,[]);
  console.log('PASS 同项目并发保留对方提交，本页恢复输入并提示重试');

  const modelTab=await context.newPage();
  await modelTab.goto(url);await modelTab.locator('#new-project').click();
  await modelTab.locator('[data-start-prompt]').last().focus();await modelTab.keyboard.press('Tab');
  assert.equal(await modelTab.evaluate(()=>document.activeElement.id),'open-model-example');
  await modelTab.keyboard.press('Enter');await version(modelTab,2);
  const replay=modelTab.frameLocator('#frame').frameLocator('iframe');
  for(const [i,val] of ['90','20','3'].entries()) await replay.locator('input[type=number]').nth(i).fill(val);
  await replay.getByRole('button',{name:'计算'}).click();
  await replay.locator('body').filter({hasText:/108\.00/}).waitFor();
  assert.match(await replay.locator('body').innerText(),/36\.00[\s\S]*108\.00/);
  assert.equal(await selected(first),firstId);
  console.log('PASS 键盘打开真实模型回放，实际计算人均与总额，原页项目不变');

  // Block a dedicated worker at the inference boundary. The worker, progress,
  // validation, commit and storage events are real; no model download is needed.
  const sample=await modelTab.evaluate(async()=> (await import('./model-example.mjs')).modelExample.versions[0].html);
  await modelTab.addInitScript(()=>Object.defineProperty(navigator,'gpu',{configurable:true,
    value:{requestAdapter:async()=>({features:new Set(['shader-f16'])})}}));
  await context.route('**/browser-model.mjs?worker',route=>route.fulfill({contentType:'text/javascript',body:
    "const gate=new BroadcastChannel('looplane-test-model-gate');onmessage=()=>{gate.onmessage=()=>postMessage({type:'result',html:"+JSON.stringify(sample)+"});postMessage({type:'progress',value:{phase:'generate',progress:null,text:'测试模型正在等待'}})};"}));
  await modelTab.reload();await modelTab.locator('#new-project').click();
  await modelTab.locator('#build-mode').selectOption('model');
  await send(modelTab,'生成一个分账工具');
  await modelTab.getByText('测试模型正在等待',{exact:true}).waitFor();
  await send(second,'改名为「其他项目已更新」');await version(second,7);
  await modelTab.evaluate(()=>{const gate=new BroadcastChannel('looplane-test-model-gate');gate.postMessage('resume');gate.close();});
  await version(modelTab,1);
  assert.equal(await modelTab.locator('#project-name').innerText(),'聚餐分账');
  assert.equal(await modelTab.locator('#build-mode').inputValue(),'model');
  console.log('PASS 独立 Worker 生成期间改动另一个项目，返回结果仍可通过运行验证并落盘');
} finally {
  await browser.close();
}
