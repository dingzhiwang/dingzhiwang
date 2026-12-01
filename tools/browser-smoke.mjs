import assert from 'node:assert/strict';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const artifacts=pathToFileURL(await mkdtemp(join(tmpdir(),'looplane-qa-'))+'/');
console.log('测试产物',fileURLToPath(artifacts));
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width:1366,height:850},acceptDownloads:true});
const page=await context.newPage();
page.setDefaultTimeout(4500);
const frame=page.frameLocator('#frame');
const issues=[];
page.on('pageerror', e=>issues.push(String(e)));
let stage='startup';
function pass(name){ console.log('PASS '+name); }
const nversion=()=>page.locator('#versions option').count();
const title=async(value)=>frame.getByRole('heading',{name:value,exact:true}).waitFor();
async function run(text,version){
  stage=text;
  await page.locator('#prompt').fill(text);
  await page.locator('#prompt').press('Control+Enter');
  if(version!==null) await page.waitForFunction(n=>document.querySelectorAll('#versions option').length===n && !document.querySelector('#send').disabled,version,{timeout:8500});
  else await page.waitForFunction(()=>document.querySelector('.msg.assistant:last-child .msg-title')?.innerText==='本轮未生成新版本' && !document.querySelector('#send').disabled,null,{timeout:8500});
}
async function restore(number,count){
  await page.locator('#versions').selectOption(String(number-1));await page.locator('#restore').click();
  await page.waitForFunction(n=>document.querySelectorAll('#versions option').length===n && !document.querySelector('#send').disabled,count);
}
async function saved(count){await page.waitForFunction(n=>document.querySelector('#status').textContent.includes(n+' 条记录'),count);}
async function editRecord(rt, action, fields) {
  await rt.getByRole('button',{name:action,exact:true}).click();
  for(const [label,value] of Object.entries(fields)) await rt.getByRole('dialog').getByLabel(label,{exact:true}).fill(value);
  await rt.getByRole('dialog').getByRole('button',{name:'保存'}).click();
}
async function checkStartScreen(startPage) {
  await startPage.getByRole('heading',{name:'你想创建什么应用？',exact:true}).waitFor();
  await startPage.locator('#build-mode').selectOption('quick');
  const prompt=startPage.locator('#composer #prompt');
  await prompt.waitFor({state:'visible'});
  assert.equal(await prompt.isEditable(),true);
  assert.equal(await prompt.inputValue(),'');
  assert.equal(await startPage.locator('iframe[srcdoc]').count(),0);
  assert.equal(await startPage.locator('#versions option').count(),0);
  const examples=startPage.locator('button[data-start-prompt]:visible');
  assert.ok(await examples.count()>=3,'首页应至少提供三个可操作的需求示例');
  const suggested=new Set();
  for(let i=0;i<3;i++){
    const example=examples.nth(i);
    const request=await example.getAttribute('data-start-prompt');
    assert.ok(request?.trim(),'示例要有完整需求');
    await example.click();
    assert.equal(await prompt.inputValue(),request);
    assert.equal(await startPage.locator('iframe[srcdoc]').count(),0);
    suggested.add(request);
  }
  assert.equal(suggested.size,3,'三个示例要能填入不同需求');
  await prompt.fill('');
}
try{
  const url=process.env.LOOPLANE_BASE_URL || 'http://127.0.0.1:4173/';
  await page.goto(url);
  await checkStartScreen(page);
  await page.screenshot({path:fileURLToPath(new URL('looplane-start-desktop.png',artifacts))});
  pass('新访客从空白首页开始，三个示例只填入需求');

  stage='手机首次打开';
  const mobileContext=await browser.newContext({viewport:{width:375,height:667},isMobile:true,hasTouch:true});
  try {
    const mobile=await mobileContext.newPage();
    mobile.on('pageerror',e=>issues.push(String(e)));
    await mobile.goto(url);
    await mobile.locator('#composer #prompt').waitFor({state:'visible'});
    const inputBox=await mobile.locator('#prompt').boundingBox();
    assert.ok(inputBox && inputBox.y>=0 && inputBox.y+inputBox.height<=667,'首次打开即可看到完整输入框');
    await checkStartScreen(mobile);
    await mobile.locator('#prompt').fill('记录本周想读的书');
    assert.equal(await mobile.locator('#prompt').inputValue(),'记录本周想读的书');
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await mobile.screenshot({path:fileURLToPath(new URL('looplane-start-mobile.png',artifacts))});
  } finally { await mobileContext.close(); }
  pass('手机新访客直接填写需求，快捷示例可点，页面无横向溢出');

  stage='从需求生成第一版书架';
  await page.locator('#prompt').fill('做一个阅读书单');
  await page.locator('#composer button[type="submit"]').click();
  await title('周末书架');
  assert.equal(await nversion(),1);
  assert.equal(await frame.locator('.book').count(),3);
  const shelfId=await page.locator('#project-select').inputValue();
  await page.screenshot({path:fileURLToPath(new URL('looplane-desktop.png',artifacts))});
  await editRecord(frame,'添加书籍',{'书名':'雨中时间','作者':'验收读者'});
  await saved(4);
  await frame.getByLabel('雨中时间的阅读状态').selectOption({label:'读完'});
  await frame.getByRole('button',{name:'读完',exact:true}).click();
  assert.equal(await frame.getByRole('button',{name:'编辑雨中时间'}).count(),1);
  await frame.getByRole('button',{name:'删除雨中时间'}).click();await saved(3);
  await frame.getByRole('button',{name:'撤销'}).click();await saved(4);
  await page.reload();await title('周末书架');
  assert.equal(await frame.getByLabel('雨中时间的阅读状态').inputValue(),'2');
  pass('书架增加/改状态/筛选/删除/撤销/刷新保留');
  await run('改名为「雨天书房」，改成深色模式',2);await title('雨天书房');
  assert.equal(await frame.getByRole('button',{name:'编辑雨中时间'}).count(),1);
  await restore(1,3);await title('周末书架');
  assert.equal(await frame.getByLabel('雨中时间的阅读状态').inputValue(),'2');
  pass('追改标题和深色模式，追加式恢复且保留记录');
  await run('做登录系统',null);assert.equal(await nversion(),3);
  assert.equal(await page.locator('#prompt').inputValue(),'做登录系统');
  pass('未知指令保留可重试文本，版本不增长');
  await page.locator('#code-tab').click();assert.match(await page.locator('#source').innerText(),/雨中时间/);
  await page.locator('#preview-tab').click();await page.locator('#viewport').click();
  assert.ok((await page.locator('#canvas').boundingBox()).width<=390);
  await page.locator('#viewport').click();
  const download=page.waitForEvent('download'); await page.locator('#export').click();
  const file=await download;const local=fileURLToPath(new URL('e2e-exported.html',artifacts));await file.saveAs(local);
  assert.match(file.suggestedFilename(),/周末书架-v3\.html/);
  const downloaded=await context.newPage();
  await downloaded.goto(pathToFileURL(local).href);
  await editRecord(downloaded,'添加书籍',{'书名':'离线新增','作者':'书友'});
  await downloaded.reload();assert.equal(await downloaded.getByRole('button',{name:'编辑离线新增'}).count(),1);await downloaded.close();
  pass('源码、设备尺寸、带当前数据 HTML 导出及独立打开/增改/刷新');
  await run('新增字段 评分',4);
  assert.match(await frame.locator('tbody').innerText(),/雨中时间[\s\S]*验收读者[\s\S]*读完/);
  await editRecord(frame,'编辑雨中时间',{'评分':'9'});
  await saved(4);
  await restore(3,5);await title('周末书架');
  assert.equal(await frame.getByLabel('雨中时间的阅读状态').inputValue(),'2');
  await restore(4,6);
  assert.match(await frame.locator('tbody').innerText(),/雨中时间[\s\S]*9/);
  await restore(5,7);await title('周末书架');
  pass('书架升级自定义应用、评分录入与双向恢复');

  stage='从已有书架切换至新项目首页';
  await page.locator('#new-project').click();await page.locator('#build-mode').selectOption('quick');
  await checkStartScreen(page);
  const boardId=await page.locator('#project-select').inputValue();assert.notEqual(shelfId,boardId);
  pass('已有书架保持可切回，新项目回到空白需求首页');
  await run('做一个任务看板，改名为「发布计划」',1);await title('发布计划');
  await editRecord(frame,'添加任务',{'任务名称':'验收移动','备注':'下一列'});
  await saved(4);await frame.getByLabel('验收移动的阶段').selectOption({label:'进行中'});
  await page.reload();await title('发布计划');
  assert.equal(await frame.locator('.lane').filter({has:frame.getByRole('heading',{name:/进行中/})}).getByRole('button',{name:'编辑验收移动'}).count(),1);
  await page.locator('#project-select').selectOption(shelfId);await title('周末书架');
  assert.equal(await frame.getByRole('button',{name:'编辑雨中时间'}).count(),1);
  pass('新项目生成看板、任务换列、刷新、跨项目隔离');
  await page.locator('#new-project').click();await page.locator('#build-mode').selectOption('quick');
  await run('做一个费用台账',1);await frame.getByRole('button',{name:'添加支出'}).waitFor();
  await editRecord(frame,'添加支出',{'支出项目':'器材运输','金额（元）':'18.75','日期':'2026-11-30'});
  await saved(4);assert.match(await frame.locator('.hero-copy').innerText(),/88.25/);
  await frame.getByRole('searchbox').fill('器材');assert.equal(await frame.locator('.entry').count(),1);assert.match(await frame.locator('.entry').innerText(),/18.75/);
  pass('台账金额、计算、日期、搜索');
  await page.locator('#new-project').click();await page.locator('#build-mode').selectOption('quick');
  await run('创建「釉料样本库」，字段有釉名、温度、烧成日期',1);await title('釉料样本库');
  assert.match(await frame.locator('thead').innerText(),/温度\s*数字/);
  await editRecord(frame,'添加记录',{'釉名':'湖水青','温度':'1240','烧成日期':'2026-11-26'});
  await saved(1);
  await run('新增字段 备注',2);assert.match(await frame.locator('tbody').innerText(),/湖水青[\s\S]*1240[\s\S]*2026-11-26[\s\S]*—/);
  await editRecord(frame,'编辑湖水青',{'备注':'青色稳定'});
  await saved(1);
  await run('移除字段 备注',3);assert.ok(!(await frame.locator('thead').innerText()).includes('备注'));
  await restore(2,4);
  assert.match(await frame.locator('tbody').innerText(),/青色稳定/);
  await page.reload();await title('釉料样本库');
  assert.match(await frame.locator('tbody').innerText(),/青色稳定/);
  pass('字段类型、旧数据扩列、编辑、删字段、恢复隐藏值、跨刷新');
  await page.setViewportSize({width:375,height:667});
  await page.locator('#mobile-chat').click();await page.locator('#prompt').fill('改名为「陶坊」');await page.locator('#send').click();
  await title('陶坊');assert.equal(await page.locator('#preview-pane').isVisible(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:fileURLToPath(new URL('looplane-mobile.png',artifacts))});
  pass('手机页面切换、发送后回预览、无外壳横向溢出');
  assert.deepEqual(issues,[]);pass('全程无未捕获页面异常');
} catch(e) {
  console.error('FAILED STEP',stage);
  console.error('CHAT',await page.locator('#messages').innerText().catch(()=>''));console.error('STATUS',await page.locator('#status').innerText().catch(()=>''));
  console.error('PREVIEW',await frame.locator('body').innerText({timeout:500}).catch(()=>''));
  console.error('ERRORS',issues);throw e;
} finally { await browser.close(); }
