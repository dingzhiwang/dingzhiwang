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

async function exercise(js) {
  const sent=[], events={};
  const self={postMessage:msg=>sent.push(structuredClone(msg)),addEventListener:(key,cb)=>events[key]=cb,setTimeout,clearTimeout,setInterval,clearInterval};
  const runner=vm.runInNewContext('('+runGeneratedWorker.toString()+')',{self,structuredClone});
  const program=vm.runInNewContext('(function(document,window,localStorage,appState){'+js+'})');
  runner(program);
  const tree={ref:1,tag:'body',attrs:{},items:[
    {ref:2,tag:'button',attrs:{id:'go',class:'btn', 'data-n':'2'},items:['试算']},
    {ref:3,tag:'output',attrs:{id:'result'},items:[]}
  ]};
  events.message({data:{op:'init',tree,state:{value:4,storage:{persisted:'yes'}}}});
  events.message({data:{op:'event',type:'click',ref:2}});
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

test('acceptance cases are limited to numeric inputs and expectations and standalone exports omit them', () => {
  const html='<h1>计算</h1>';
  assert.throws(()=>compileGenerated(html,{checks:Array(4).fill({inputs:['1'],expected:['2']})}),/三个/);
  assert.throws(()=>compileGenerated(html,{checks:[{inputs:['abc'],expected:['2']}] }),/数字/);
  const testRun=compileGenerated(html,{checks:[{inputs:['87654321'],expected:['12345678.00']}]});
  assert.ok(testRun.includes('12345678.00'));
  const exportFile=compileGenerated(html,{embedded:false,checks:[{inputs:['87654321'],expected:['12345678.00']}]});
  assert.ok(!exportFile.includes('12345678.00'));
});
