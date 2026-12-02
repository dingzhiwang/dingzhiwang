import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { compileGenerated, normalizeGeneratedHtml } from '../dist/generated-app.mjs';
import { runGeneratedWorker } from '../dist/generated-worker.mjs';

test('accepts an HTML fragment or fenced HTML and rejects empty, text-only, or oversized output', () => {
  const html='<h1>计时器</h1>';
  assert.equal(normalizeGeneratedHtml(' ```html\n'+html+'\n``` '),html);
  assert.equal(normalizeGeneratedHtml(html),html);
  for(const bad of [null,'', '没有网页', '<p>'+ 'x'.repeat(180000)])assert.throws(()=>normalizeGeneratedHtml(bad));
});

test('untrusted HTML is encoded as inert data in a standalone wrapper, with an opaque-origin frame', () => {
  const html=compileGenerated('<button>运行</button><script>const message="模型独有标记";</script>',{embedded:false});
  assert.match(html,/<iframe sandbox="allow-scripts"/);
  assert.equal((html.match(/<script\s/gi)||[]).length,1);
  assert.doesNotMatch(html,/<script>const message=/);
  assert.match(html,/connect-src 'none'/);
  assert.doesNotMatch(html,/allow-same-origin|allow-popups|allow-top-navigation/);
});

async function exercise(js, afterInit) {
  const sent=[], events={};
  const self={postMessage:msg=>sent.push(structuredClone(msg)),addEventListener:(key,cb)=>events[key]=cb,setTimeout,clearTimeout,setInterval,clearInterval};
  const runner=vm.runInNewContext('('+runGeneratedWorker.toString()+')',{self,structuredClone});
  const program=vm.runInNewContext('(function(document,window,localStorage,appState){'+js+'})');
  runner(program);
  const tree={ref:1,tag:'body',attrs:{},items:[
    {ref:2,tag:'button',attrs:{id:'go',class:'btn', 'data-n':'2'},items:['试算']},
    {ref:3,tag:'output',attrs:{id:'result'},items:[]}
  ]};
  events.message({data:{op:'init',tree,tags:['button','li','input'],state:{value:4,storage:{persisted:'yes'}}}});
  const send=(type,ref,detail={})=>events.message({data:{op:'event',type,ref,...detail}});
  if(afterInit)afterInit(send,sent);else send('click',2);
  await new Promise(resolve=>setTimeout(resolve,10));
  return sent;
}

test('isolated script receives events, updates virtual DOM and persists JSON and storage together', async () => {
  const sent=await exercise('document.addEventListener("DOMContentLoaded",()=>{document.querySelector(".btn").addEventListener("click",event=>{const current=appState.load();const n=current+Number(event.target.dataset.n);document.getElementById("result").textContent=n;appState.save(n);localStorage.setItem("total",n);});});');
  assert.ok(sent.some(v=>v.op==='ready'));
  assert.ok(sent.some(v=>v.op==='text'&&v.ref===3&&v.value==='6'));
  assert.deepEqual(sent.filter(v=>v.op==='state').at(-1).value,{value:6,storage:{persisted:'yes',total:'6'}});
});

test('reports application startup errors', async () => {
  const sent=await exercise('throw new Error("缺少计时器按钮")');
  assert.deepEqual(sent.filter(v=>v.op==='error'),[{op:'error',message:'缺少计时器按钮'}]);
  assert.ok(!sent.some(v=>v.op==='ready'));
});

test('a dynamically rendered task can be toggled and deleted through named Worker callbacks', async () => {
  const sent=await exercise(`
    function finish(button,id){button.textContent='完成 '+id;}
    window.removeTask=button=>button.parentElement.remove();
    document.__resolveAction(name=>name==='finish'?finish:undefined);
    document.getElementById('go').onclick=()=>{
      document.getElementById('result').innerHTML='<li><button onclick="finish(this,7)">完成</button><button onclick="removeTask(this)">删除</button></li>';
    };
  `,(send,updates)=>{
    send('click',2);
    const buttons=updates.filter(item=>item.op==='create'&&item.tag==='button');
    assert.equal(buttons.length,2);
    for(const button of buttons)send('click',button.ref);
  });
  assert.ok(sent.some(item=>item.op==='text'&&item.value==='完成 7'));
  const row=sent.find(item=>item.op==='create'&&item.tag==='li');
  assert.ok(sent.some(item=>item.op==='remove'&&item.ref===row.ref));
  assert.ok(!sent.some(item=>item.op==='attr'&&item.key.startsWith('on')));
  assert.ok(!sent.some(item=>item.op==='error'));
});

test('keyboard events from the frame body bubble once to the generated document and window', async () => {
  const sent=await exercise(`
    document.onkeydown=e=>{document.getElementById('result').textContent=[e.key,e.which,e.keyCode,e.altKey].join('/');};
    window.onkeydown=e=>{appState.save(e.code);};
  `,send=>send('keydown',1,{event:{key:'ArrowLeft',code:'ArrowLeft',which:37,keyCode:37,altKey:false}}));
  assert.equal(sent.filter(item=>item.op==='text'&&item.value==='ArrowLeft/37/37/false').length,1);
  assert.equal(sent.filter(item=>item.op==='state'&&item.value.value==='ArrowLeft').length,1);
});

test('a generated task checkbox receives its updated value and a quoted task label', async () => {
  const sent=await exercise(`
    window.mark=(done,label)=>{document.getElementById('result').textContent=label+':'+done;};
    document.getElementById('go').onclick=()=>{
      const box=document.createElement('input');
      box.setAttribute('onchange','mark(this.checked, "核对清单")');
      document.body.append(box);
    };
  `,(send,updates)=>{
    send('click',2);
    const box=updates.find(item=>item.op==='create'&&item.tag==='input');
    send('change',box.ref,{checked:true});
  });
  assert.ok(sent.some(item=>item.op==='text'&&item.value==='核对清单:true'));
  assert.ok(!sent.some(item=>item.op==='error'));
});

test('acceptance cases are limited to numeric inputs and expectations and standalone exports omit them', () => {
  const html='<h1>计算</h1>';
  assert.throws(()=>compileGenerated(html,{checks:Array(4).fill({inputs:['1'],expected:['2']})}),/三个/);
  assert.throws(()=>compileGenerated(html,{checks:[{inputs:['abc'],expected:['2']}] }),/数字/);
  const testRun=compileGenerated(html,{checks:[{inputs:['87654321'],expected:['12345678.00']}]});
  assert.ok(testRun.includes('12345678.00'));
  const exportFile=compileGenerated(html,{embedded:false,checks:[{inputs:['87654321'],expected:['12345678.00']}]});
  assert.ok(!exportFile.includes('12345678.00'));
});
