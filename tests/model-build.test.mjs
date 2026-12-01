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
