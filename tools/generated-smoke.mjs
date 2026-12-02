// Optional Chromium acceptance, using the same Playwright installation as browser-smoke.mjs.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { compileGenerated } from '../dist/generated-app.mjs';
import { renameAppTitle } from '../dist/title-edit.mjs';

const directory=await mkdtemp(join(tmpdir(),'looplane-generated-'));
const calculator='<title>差旅计算器</title><style>output{color:#315f50}</style><h1>差旅计算器</h1><input id="n" type="number" value="3"><button id="apply">计算</button><output id="amount"></output><script>const n=document.getElementById("n"),out=document.querySelector("#amount");out.textContent=window.appState.load(0);document.querySelector("#apply").addEventListener("click",()=>{const result=Number(n.value)*2;out.textContent=result;appState.save(result);localStorage.setItem("last",result);});</script>';
const timer='<h1>专注计时</h1><div id="actions"></div><output id="seconds">0</output><script>const panel=document.querySelector("#actions");panel.innerHTML=\'<button data-action="go">开始</button>\';panel.querySelector("[data-action=go]").addEventListener("click",()=>{let n=0;const t=setInterval(()=>{document.querySelector("#seconds").textContent=++n;if(n===2)clearInterval(t);},25);});</script>';
const browser=await chromium.launch();
try {
  const context=await browser.newContext();
  const requests=[];
  await context.route('https://assets.example.invalid/**',route=>{requests.push(route.request().url());return route.abort();});
  const page=await context.newPage();page.setDefaultTimeout(6500);
  const file=async(name,html)=>{const path=join(directory,name+'.html');await writeFile(path,html);return pathToFileURL(path).href;};
  let serial=0;
  async function mount(raw,records=[],hide=false,checks=[],interaction){
    const compiled=compileGenerated(raw,{projectId:'acceptance',records,checks,interaction});
    const encoded=JSON.stringify(compiled).replaceAll('<','\\u003c');
    const host=await file('case-'+(++serial),'<meta charset="utf-8"><iframe id="stage" sandbox="allow-scripts" '+(hide?'hidden':'')+'></iframe><script>window.reports=[];window.addEventListener("message",e=>{if(e.source===document.querySelector("#stage").contentWindow)window.reports.push(e.data);});document.querySelector("#stage").srcdoc='+encoded+';</script>');
    await page.goto(host);
    await page.waitForFunction(()=>window.reports.some(e=>['looplane:ready','looplane:error'].includes(e.type)));
    const report=await page.evaluate(()=>reports.find(e=>['looplane:ready','looplane:error'].includes(e.type)));
    if(hide)await page.locator('#stage').evaluate(el=>{el.hidden=false;});
    return { report, view:page.frameLocator('#stage').frameLocator('iframe') };
  }
  const first=await mount(calculator,[],true);
  assert.equal(first.report.type,'looplane:ready');
  await first.view.getByRole('spinbutton').fill('4');
  await first.view.getByRole('button',{name:'计算'}).click();
  await page.waitForFunction(()=>reports.some(e=>e.records?.[0].storage?.last==='8'));
  const records=await page.evaluate(()=>reports.filter(e=>e.records).at(-1).records);
  assert.equal(records[0].value,8);
  assert.equal(await first.view.locator('#amount').textContent(),'8');
  const restored=await mount(calculator,records);
  assert.equal(await restored.view.locator('#amount').textContent(),'8');
  const exported=await file('standalone',compileGenerated(calculator,{embedded:false,records,projectId:'export-test'}));
  await page.goto(exported);
  const standalone=page.frameLocator('iframe');
  await standalone.locator('#amount').filter({hasText:'8'}).waitFor();
  await standalone.getByRole('spinbutton').fill('9');await standalone.getByRole('button',{name:'计算'}).click();
  await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('looplane:generated:')&&JSON.parse(localStorage[k]).value===18));
  await page.reload();await standalone.locator('#amount').filter({hasText:'18'}).waitFor();
  console.log('PASS 隐藏沙箱验收、点击计算、状态回传、预览恢复、独立文件修改和重新打开');

  const clock=await mount(timer);
  assert.equal(clock.report.type,'looplane:ready',clock.report.message);
  await clock.view.getByRole('button',{name:'开始'}).click();
  await clock.view.locator('#seconds').filter({hasText:'2'}).waitFor();
  console.log('PASS 动态插入按钮、同步绑定监听、计时器更新可见内容');

  const title='周末 A & B';
  const before='<title>旧名称</title><h1><span aria-hidden="true">✦</span><strong>旧名称</strong><button>帮助</button></h1>';
  const overwrite='function renderHeading(el){el.textContent="启动后重写的名称";}renderHeading(document.querySelector("h1"));';
  const overwriteTab='function renderTab(doc){doc.title="启动后重写的标签页";}renderTab(document);';
  const titleCases=[
    {label:'含操作按钮的嵌套主标题',html:before,expected:'looplane:ready'},
    {label:'启动脚本覆盖主标题',html:before+'<script>'+overwrite+'</script>',expected:'looplane:error'},
    {label:'启动脚本覆盖标签页标题',html:before+'<script>'+overwriteTab+'</script>',expected:'looplane:error'},
    {label:'同名二级标题不能掩盖错误的主标题',html:before+'<section><h2>周末 A &amp; B</h2></section><script>'+overwrite+'</script>',expected:'looplane:error'}
  ];
  for(const {label,html,expected} of titleCases){
    const named=renameAppTitle({kind:'generated',title:'旧名称',html},title);
    const result=await mount(named.html,[],true,[],{kind:'title',name:title});
    assert.equal(result.report.type,expected,label);
    if(expected==='looplane:error'){
      assert.match(result.report.message,/标题验收失败/,label);
      assert.equal(await page.evaluate(()=>reports.some(e=>e.type==='looplane:ready'||e.type==='looplane:records')),false,label);
    }else{
      assert.equal(await result.view.locator('h1 strong').textContent(),title);
      assert.equal(await result.view.getByRole('button',{name:'帮助'}).count(),1);
    }
  }
  console.log('PASS 嵌套主标题保留按钮，启动覆写标题、标签页或二级标题掩盖错误均被拒收');

  const cases=[
    {inputs:['90','20','3'],expected:['36.00','108.00']},
    {inputs:['120','10','2'],expected:['66.00','132.00']}
  ];
  const bill='<input id="bill" type="number"><input id="tip" type="number"><input id="people" type="number"><button onclick="calculate()">计算</button><output id="sum"></output><script>function calculate(){const sum=Number(document.getElementById("bill").value)*(1+Number(document.getElementById("tip").value)/100);const per=sum/Number(document.getElementById("people").value);document.querySelector("output").textContent=per.toFixed(2)+" / "+sum.toFixed(2);localStorage.setItem("last",sum);}</script>';
  const doubled=bill.replace('sum.toFixed(2)','(sum*(1+Number(document.getElementById("tip").value)/100)).toFixed(2)');
  const wrong=await mount(doubled,[],true,cases);
  assert.equal(wrong.report.type,'looplane:error');assert.match(wrong.report.message,/108\.00/);assert.match(wrong.report.message,/129\.60/);
  assert.equal(await page.evaluate(()=>window.reports.some(e=>e.type==='looplane:ready'||e.type==='looplane:records')),false);
  const correct=await mount(bill,[],true,cases);
  assert.equal(correct.report.type,'looplane:ready',correct.report.message);
  assert.equal(await page.evaluate(()=>window.reports.some(e=>e.type==='looplane:records')),false);
  assert.match(await correct.view.locator('output').textContent(),/66\.00 \/ 132\.00/);
  const prefix=await mount(bill,[],true,[{inputs:['90','20','3'],expected:['8.00']}]);
  assert.equal(prefix.report.type,'looplane:error','108.00 should not satisfy expected token 8.00');
  console.log('PASS 两组真实输入和点击验收、重复小费的实际值反馈、数值精确匹配、验收零数据回传');
  const external='https://assets.example.invalid/example.css';
  const filter=await mount('<link rel="stylesheet" href="'+external+'"><h1>独立卡片</h1><a href="'+external+'" target="_blank">参考资料</a><img src="'+external+'" alt="示意"><iframe title="外部示例" src="'+external+'"></iframe>');
  assert.equal(filter.report.type,'looplane:ready');
  assert.equal(await filter.view.locator('a').getAttribute('href'),null);
  assert.equal(await filter.view.locator('a').getAttribute('target'),null);
  assert.equal(await filter.view.locator('img').getAttribute('src'),null);
  assert.equal(await filter.view.locator('iframe,link').count(),0);
  await filter.view.getByText('参考资料').click();
  assert.equal(context.pages().length,1);assert.deepEqual(requests,[]);
  console.log('PASS 外部样式、图像、嵌套页面和跳转属性被移除，点击保留在当前页面');
  const empty=await mount('<section hidden><span>不可见</span></section>');
  assert.equal(empty.report.type,'looplane:error');assert.match(empty.report.message,/可见/);
  const invalid=await mount('<p>预览</p><script>throw new Error("缺少输入项")</script>');
  assert.equal(invalid.report.type,'looplane:error');assert.match(invalid.report.message,/缺少输入项/);
  console.log('PASS 空白页面及脚本异常报告，可供下一轮修复');
} finally {await browser.close();}
