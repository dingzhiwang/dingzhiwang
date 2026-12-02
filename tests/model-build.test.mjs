import test from 'node:test';
import assert from 'node:assert/strict';
import {buildModelVersion} from '../dist/model-build.mjs';

const html='<html><title>时钟</title><body>时钟</body></html>';
const baseline={prompt:'创建时钟',previous:null,records:[],signal:new AbortController().signal,
  generate:async()=>html,normalizeHtml:s=>s,check:async()=>{},report:()=>{},engine:'测试适配器'};
test('把追改的前一版源码传进模型，校验通过后返回该版源码',async()=>{
  let seen;
  const result=await buildModelVersion({...baseline,previous:{title:'旧',html:'original'},generate:async req=>{seen=req;return html;}});
  assert.equal(seen.previousHtml,'original');assert.equal(result.spec.title,'时钟');assert.equal(result.spec.html,html);
});
test('失败后把实际错误和失败源码带回修正一次',async()=>{
  const calls=[];
  const result=await buildModelVersion({...baseline,generate:async req=>{calls.push(req);return calls.length===1?'bad':html;},check:async spec=>{if(spec.html==='bad')throw new Error('控件初始化失败');}});
  assert.equal(calls.length,2);assert.equal(calls[1].previousHtml,'bad');assert.equal(calls[1].repairNote,'控件初始化失败');assert.ok(result.verified);
});
test('第二次仍失败时，拒绝提交，取消时不启动下一次推理',async()=>{
  let attempts=0;
  await assert.rejects(buildModelVersion({...baseline,check:async()=>{attempts++;throw Error('未运行');}}),/仍未通过/);
  assert.equal(attempts,2);
  const controller=new AbortController();
  await assert.rejects(buildModelVersion({...baseline,signal:controller.signal,generate:async()=>{controller.abort();return html;}}),e=>e.name==='AbortError');
});

test('验算保留精度，允许三组输入，小数和负数，并解释格式错误',async()=>{
  const {readAcceptanceCases}=await import('../dist/model-build.mjs');
  assert.deepEqual(readAcceptanceCases('做分摊。验算：90、20、3 → 36.00、108.00；验算：-2 → -1.00。'),[{inputs:['90','20','3'],expected:['36.00','108.00']},{inputs:['-2'],expected:['-1.00']}]);
  assert.deepEqual(readAcceptanceCases('创建一个计时器'),[]);
  assert.throws(()=>readAcceptanceCases('验算：7,a→9'),/格式/);
});

test('识别真实分账回放的两轮完整需求，仅返回需求中给出的结果', async()=>{
  const {readAcceptanceCases}=await import('../dist/model-build.mjs');
  const {modelExample}=await import('../dist/model-example.mjs');
  const initial=readAcceptanceCases(modelExample.versions[0].prompt);
  const revision=readAcceptanceCases(modelExample.versions[1].prompt);
  assert.deepEqual(initial,[{inputs:['90','20','3'],expected:['36.00']}]);
  assert.deepEqual(revision,[{inputs:['90','20','3'],expected:['36.00','108.00']}]);
  assert.deepEqual(readAcceptanceCases('比如：120,10,2，应显示“人均66.00，全桌合计132.00”。'),[{inputs:['120','10','2'],expected:['66.00','132.00']}]);
});

test('未标记或只有数量、错误单位顺序、不完整或含糊结果均不做验算', async()=>{
  const {readAcceptanceCases}=await import('../dist/model-build.mjs');
  for(const text of [
    '餐费 90 元，小费 20%，3 人。',
    '例如 90 元、20%、3 人。',
    '例如 90 元、20%、3 人，大概 36 元。',
    '例如 90 元、20 人、3%，人均 36.00 元。',
    '例如 90 元、20%、3 人，人均 36.00 或 37.00 元。',
    '例如 90、20、3，人均36.00元。比如 90、20、3，人均37.00元。',
    '例如餐费 90 元，3 人，人均 30 元。',
    '例如 3 个输入框、2 个按钮和 1 条结果。'
  ])assert.deepEqual(readAcceptanceCases(text),[],text);
});

test('显式验算优先，相同输入不重复，最多取三组', async()=>{
  const {readAcceptanceCases}=await import('../dist/model-build.mjs');
  const input='例如 90 元、20%、3 人，人均 36.00 元。验算：90、20、3 → 36.00、108.00。验算：90、20、3 → 36.00、108.00。比如 120元、10％、2位，人均66.00元。例如 60、0、2，人均30元。例如 80、0、2，人均40元。';
  assert.deepEqual(readAcceptanceCases(input),[
    {inputs:['90','20','3'],expected:['36.00','108.00']},
    {inputs:['120','10','2'],expected:['66.00']},
    {inputs:['60','0','2'],expected:['30']}
  ]);
  assert.throws(()=>readAcceptanceCases('验算：1→2；验算：2→3；验算：3→4；验算：4→5'),/最多/);
});

const incomplete=()=>Object.assign(new Error('模型未输出完整 HTML。'),{code:'INCOMPLETE_HTML'});

test('a truncated revision retries once with the exact request and last working source, then verifies only the complete candidate',async()=>{
  const prompt='保留我的计时器，把结束提示改为「休息」';
  const previous=Object.freeze({title:'此前的计时器',html:'<html><button>开始计时</button></html>'});
  const records=Object.freeze([Object.freeze({id:'app-state',value:12})]);
  const calls=[],phases=[],checked=[];
  const result=await buildModelVersion({...baseline,prompt,previous,records,
    generate:async request=>{calls.push(request);if(calls.length===1)throw incomplete();return html;},
    check:async(spec,received)=>{checked.push(spec.html);assert.equal(received,records);},
    report:progress=>phases.push(progress.phase)});
  assert.deepEqual(calls.map(req=>req.prompt),[prompt,prompt]);
  assert.deepEqual(calls.map(req=>req.previousHtml),[previous.html,previous.html]);
  assert.equal(calls[0].repairNote,'');
  assert.match(calls[1].repairNote,/complete HTML[\s\S]*original request/i);
  assert.deepEqual(phases,['repair','verify']);
  assert.deepEqual(checked,[html]);
  assert.equal(result.spec.html,html);
  assert.equal(result.verified,true);
});

test('two incomplete responses reject without a publishable version or record changes',async()=>{
  const previous={title:'原应用',html:'<html>原版本</html>'};
  const records=[{id:'app-state',value:{items:['已有记录']}}];
  const source=structuredClone({previous,records});
  let calls=0,checks=0;
  await assert.rejects(buildModelVersion({...baseline,previous,records,
    generate:async req=>{calls++;assert.equal(req.previousHtml,previous.html);throw incomplete();},
    check:async()=>{checks++;}}),/修正后仍未输出完整 HTML/);
  assert.equal(calls,2);
  assert.equal(checks,0);
  assert.deepEqual({previous,records},source);
});

test('GPU, network and cancellation failures never enter the incomplete-output repair loop',async()=>{
  for(const cause of [new Error('GPU device lost'),new TypeError('Failed to fetch model weights'),new DOMException('cancelled','AbortError')]){
    let attempts=0;const phases=[];
    await assert.rejects(buildModelVersion({...baseline,generate:async()=>{attempts++;throw cause;},
      report:status=>phases.push(status.phase)}),error=>error===cause);
    assert.equal(attempts,1,cause.message);
    assert.deepEqual(phases,[]);
  }
  const controller=new AbortController();
  let calls=0;
  await assert.rejects(buildModelVersion({...baseline,signal:controller.signal,
    generate:async()=>{calls++;controller.abort();throw incomplete();}}),{name:'AbortError'});
  assert.equal(calls,1);
});
