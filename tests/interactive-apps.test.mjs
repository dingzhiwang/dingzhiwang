import test from 'node:test';
import assert from 'node:assert/strict';
import {componentForRequest,buildInteractiveApp} from '../dist/interactive-apps.mjs';
import {buildModelVersion} from '../dist/model-build.mjs';

test('recognize new apps, legacy repairs and retries without taking over kanban or unrelated numbers',()=>{
  assert.equal(componentForRequest('做一个 2048 游戏'), '2048');
  assert.equal(componentForRequest('做一个待办任务清单，可勾选和删除任务'), 'tasks');
  assert.equal(componentForRequest('做一个任务看板，按阶段管理待办'), null);
  assert.equal(componentForRequest('记录 2048 年的项目'), null);
  assert.equal(componentForRequest('请修复', {kind:'generated',title:'Todo App',html:'<html></html>'}), 'tasks');
  assert.equal(componentForRequest('再试一次', null,[{role:'user',text:'做个 2048'}]), '2048');
  assert.equal(componentForRequest('请修复', {kind:'generated',title:'摄氏度换算',html:''}), null);
});

test('a live configuration changes the shipped source and preserves an explicit title and color',async()=>{
  let calls=0;
  const out=await buildInteractiveApp({kind:'tasks',prompt:'标题改成「收尾清单」，主题改为墨绿',mode:'model',
    signal:new AbortController().signal,report:()=>{},generate:async({component})=>{
      calls++;assert.equal(component.kind,'tasks');return '{"placeholder":"记录下一步","theme":"dark"}';
    }});
  assert.equal(calls,1);assert.equal(out.spec.title,'收尾清单');assert.match(out.spec.html,/记录下一步/u);
  assert.equal(out.spec.component.config.accent,'#315f50');assert.equal(out.behavior,'tasks');
});

test('unsupported model requests go to freeform generation; malformed settings keep the old version',async()=>{
  const base={kind:'2048',mode:'model',prompt:'增加多人对战',signal:new AbortController().signal,report:()=>{}};
  assert.equal(await buildInteractiveApp({...base,generate:async()=>'{"freeform":true}'}),null);
  await assert.rejects(buildInteractiveApp({...base,generate:async()=>'bad-json'}),/配置/u);
});

test('an external-script-only page returns to the model for repair before publishing',async()=>{
  const calls=[];
  const base={prompt:'写一个游戏',records:[],signal:new AbortController().signal,report:()=>{},engine:'test',
    normalizeHtml:s=>s,check:async()=>{},generate:async req=>{calls.push(req);return calls.length===1?
      '<html><button>移动</button><script src="game.js"></script></html>':'<html><button>移动</button><script>document.querySelector("button").onclick=()=>{};</script></html>';}};
  const out=await buildModelVersion(base);
  assert.ok(out.verified);assert.equal(calls.length,2);assert.match(calls[1].repairNote,/内联/u);
});
test('a generic legacy title can recover the task component across consecutive short feedback',()=>{
  const previous={kind:'generated',title:'小工具',html:'<h1>小工具</h1>'};
  const history=['做个任务清单','还是没看到'].map(text=>({role:'user',text}));
  assert.equal(componentForRequest('再试一次',previous,history),'tasks');
});
