import test from 'node:test';
import assert from 'node:assert/strict';
import {lastReportedTitle,readTitleIntent,suggestAppTitle,titleIntentForTurn} from '../dist/title-intent.mjs';

const user=text=>({role:'user',text});
const failure={role:'assistant',text:'本轮未生成新版本',steps:['预览运行错误'],meta:'生成反馈'};
const request='只把游戏标题改为「银河 2048」';

test('standalone renames preserve quoted titles and choose the destination in from/to instructions',()=>{
  for(const [prompt,title] of [
    [request,'银河 2048'],['改个标题叫「高、中与低！」','高、中与低！'],['请给游戏改个标题叫星空','星空'],
    ['I just want to change the title to River','River'],['把这个清单的标题改成「周五」，保留已有任务和勾选状态。','周五'],
    ['把应用名称从旧版改为新版','新版'],['将游戏标题从「从前，到现在」改到「星光：22」！','星光：22'],
    ['把游戏的标题改为：“别改名字，只换主题”','别改名字，只换主题'],
    ['Please only change the game title from "Road to Dawn" to “Moon & Stars”.','Moon & Stars'],
    ['rename it to Rock and Roll','Rock and Roll'],['change the title to New and nothing else','New'],
    ['把标题改为键盘2048，其他功能和规则保持不变','键盘2048'],
    ["Rename the app to \"It's Time!\" and keep everything else unchanged.","It's Time!"]
  ]){
    const r=readTitleIntent(prompt);
    assert.equal(r?.title,title,prompt);assert.equal(r.only,true,prompt);assert.equal(r.auto,false);
    assert.equal(r.request,prompt);assert.equal(r.inherited,false);
  }
});

test('pure open rename may choose a title; an incomplete explicit assignment must request a valid target',()=>{
  for(const prompt of ['仅修改标题','只改标题','只改个游戏名','换个标题','请为应用起个新的名字','Just change the title','rename the game']){
    const r=readTitleIntent(prompt);assert.equal(r?.auto,true,prompt);assert.equal(r.only,true);assert.equal(r.title,null);
  }
  for(const prompt of ['标题改为','把标题改为「」','标题改为“   ”','只把标题改为「未闭合','把标题改成…','把标题改为'+('一'.repeat(61))]){
    const r=readTitleIntent(prompt);assert.equal(r?.auto,false,prompt);assert.equal(r.title,null);assert.ok(r.message?.length);
  }
});

test('mixed requests retain the other work and surrounding subject; unrelated labels are not app titles',()=>{
  for(const [prompt,title,remainder] of [
    ['把标题改为「星辰」并修复按钮','星辰','修复按钮'],
    ['先关闭搜索，把标题改成蓝海，然后显示统计','蓝海','显示统计'],
    ['做一个看板，改名为「黑板」','黑板','做一个看板'],
    ['change the game title to Starfield and enable the scoreboard','Starfield','enable the scoreboard'],
    ['换个标题，增加排行榜',null,'增加排行榜']
  ]){
    const r=readTitleIntent(prompt);assert.equal(r?.only,false,prompt);assert.equal(r.title,title);
    assert.ok(r.rest.includes(remainder),prompt);
  }
  for(const prompt of ['把标题颜色改为红色','改一下标题字号','请别把标题改为甲','不要改标题，增加搜索','给任务的标题改成甲','设置按钮标题为「重试」','请把文案写为「将标题改为测试」','rename the task to Backup','fix the game score',null]){
    assert.equal(readTitleIntent(prompt),null,prompt);
  }
});

test('generic retry continues two failed V6 title edits; an open rename prefers the pending explicit name',()=>{
  const history=[user('做个2048'),{role:'assistant',text:'已生成 2048',meta:'版本 1'},user(request),failure,user('只改标题'),failure];
  for(const prompt of ['还是报错，请修复','还是没改好，请修复','still getting an error, please fix it','retry','只改标题']){
    const r=titleIntentForTurn(prompt,history);assert.equal(r?.title,'银河 2048',prompt);assert.ok(r.inherited);assert.ok(r.only);
  }
  assert.equal(titleIntentForTurn('改名为「新指定」',history).title,'新指定');
  assert.equal(titleIntentForTurn('标题改为「」',history).auto,false);
  const mixed='标题改成「星河」，并新增排行榜';
  const resume=titleIntentForTurn('还是报错，请修复',[user(mixed),failure]);
  assert.equal(resume.request,mixed);assert.equal(resume.only,false);
  assert.equal(titleIntentForTurn('只改标题',[user(mixed),failure]).only,true);
});

test('success, restore, cancellation, an unanswered request and unrelated edits all end retry inheritance',()=>{
  const history=[user(request),failure];
  for(const more of [
    [{role:'assistant',text:'已恢复 v1',meta:'版本 2'}],
    [{role:'assistant',text:'已生成 银河 2048',meta:'版本 2'}],
    [{role:'assistant',text:'本轮已取消',meta:'生成反馈'}],
    [user('添加任务优先级'),failure], [user('把标题改为「未提交」')],
    [user('改成深色'),{role:'assistant',text:'本轮没有代码改动。以下是实际检查的操作。'}]
  ]){
    assert.equal(titleIntentForTurn('还是报错，请修复',[...history,...more]),null);
    assert.equal(titleIntentForTurn('只改标题',[...history,...more]).auto,true);
  }
  assert.equal(titleIntentForTurn('还是算错了分数，修复它',history),null);
  assert.equal(titleIntentForTurn('请把任务改为已完成',history),null);
});

test('open renames use the app domain and always produce a different short, single-line title',()=>{
  const game={kind:'generated',title:'旧游戏',html:'<h1>2048</h1><button>重来</button>'};
  const first=suggestAppTitle(game);
  assert.match(first,/2048/u);assert.notEqual(suggestAppTitle({...game,title:first}),first);
  assert.match(suggestAppTitle({kind:'generated',component:{kind:'tasks'},title:'Task List'}),/Tasks|List/u);
  assert.equal(suggestAppTitle({kind:'board',title:'2048 年度计划'}),'项目进度板');
  assert.notEqual(suggestAppTitle({kind:'generated',title:'旅行 · 新版'}),'旅行 · 新版');
  for(const title of ['🙂'.repeat(80),'x'.repeat(130),'x\ny','']){
    const suggestion=suggestAppTitle({kind:'generated',title});
    assert.ok(suggestion.length>0 && suggestion.length<=60);assert.notEqual(suggestion,title);
    assert.doesNotMatch(suggestion,/[\r\n]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
  }
});

test('a reported title can be inspected after a false success and repeated failed generic repairs',()=>{
  const success={role:'assistant',text:'已生成 银河 2048',meta:'版本 3 · 模型'};
  const original=[user(request),success];
  assert.equal(lastReportedTitle('刚才的修改失败了，请修复。',[user('只把标题改成「星河棋盘」，其余保持不变。'),{role:'assistant',text:'已生成 星河棋盘'}]),'星河棋盘');
  // A reported success ends automatic inheritance. Its name is only a
  // candidate for the separately verified visible-heading repair.
  assert.equal(titleIntentForTurn('还是报错，请修复',original),null);
  for(const previous of [original,[...original,user('还是报错，请修复'),failure,user('重试'),failure]]){
    assert.equal(lastReportedTitle('还是报错，请修复',previous),'银河 2048');
  }
  for(const reply of ['沿用当前版本：已实测标题','本轮没有代码改动。以下是实际检查的操作。']){
    assert.equal(lastReportedTitle('重试',[user(request),{role:'assistant',text:reply}]),'银河 2048');
  }
  assert.equal(lastReportedTitle('还是报错，请修复',[user(request),{...failure,steps:['当前版本已满足这条指令，可以继续描述其他改动。']}]),'银河 2048');
  for(const history of [
    [...original,{role:'assistant',text:'已恢复 v1'}],
    [...original,user('重试'),{role:'assistant',text:'本轮已取消'}],
    [...original,user('打开排行榜'),failure],
    [...original,user('改名为「另一名称」'),failure],
    [...original,user('修复算分'),success],
    [user('改名为「星河」，增加排行榜'),success],[user('仅修改标题'),success], [user(request)]
  ])assert.equal(lastReportedTitle('还是报错，请修复',history),null);
  assert.equal(lastReportedTitle('改名为「别的」',original),null);
  assert.equal(lastReportedTitle('按钮还是不工作，请修复',original),null);
});

test('V7 edit metadata retains automatic names across repeated generic corrections and checks',()=>{
  const wanted='方块合并 2048';
  const history=[user('只改游戏标题'),{role:'assistant',text:'已生成 '+wanted,editedTitle:wanted}];
  assert.equal(lastReportedTitle('还是没改',history),wanted);
  history.push(user('还是没改'),{role:'assistant',text:'已生成 '+wanted,editedTitle:wanted});
  assert.equal(lastReportedTitle('还是没改',history),wanted);
  history.push(user('还是没改'),{role:'assistant',text:'当前标题已经是「'+wanted+'」',editedTitle:wanted});
  assert.equal(lastReportedTitle('还是没改',history),wanted);
  for(const text of ['本轮已取消','已恢复 v1','恢复失败']){
    assert.equal(lastReportedTitle('还是没改',[...history,user('重试'),{role:'assistant',text,editedTitle:wanted}]),null);
  }
});
