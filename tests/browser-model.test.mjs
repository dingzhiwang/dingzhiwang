import test from 'node:test';
import assert from 'node:assert/strict';

let nextModule = 0;
const load = () => import('../dist/browser-model.mjs?test=' + ++nextModule);

function replaceGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true});
  t.after(() => old ? Object.defineProperty(globalThis,name,old) : Reflect.deleteProperty(globalThis,name));
}
function support(t, Worker, features=['shader-f16']) {
  replaceGlobal(t,'isSecureContext',true);
  replaceGlobal(t,'Worker',Worker);
  replaceGlobal(t,'navigator',{gpu:{requestAdapter:async()=>({features:new Set(features)})}});
}

test('direct files and insecure origins explain how to run the real model', async t => {
  const {checkBrowserModelSupport,browserCodeModel} = await load();
  replaceGlobal(t,'location',{protocol:'file:'});
  assert.match((await checkBrowserModelSupport()).reason,/npm start/);
  await assert.rejects(browserCodeModel({prompt:'计算器'}),/npm start/);
  globalThis.location.protocol = 'http:';
  replaceGlobal(t,'isSecureContext',false);
  assert.match((await checkBrowserModelSupport()).reason,/HTTPS/);
});

test('GPU support is checked without fetching model data', async t => {
  const {checkBrowserModelSupport,browserModelInfo} = await load();
  let blocks=0;
  support(t,class {},[]);
  replaceGlobal(t,'fetch',()=>{blocks++;throw Error();});
  assert.equal((await checkBrowserModelSupport()).supported,false);
  globalThis.navigator.gpu.requestAdapter = async()=>({features:new Set(['shader-f16'])});
  assert.equal((await checkBrowserModelSupport()).supported,true);
  assert.equal(blocks,0);
  assert.equal(browserModelInfo.downloadMB,890);
  assert.equal(browserModelInfo.weightBytes,868547584);
  assert.equal(browserModelInfo.name,'Qwen2.5-Coder 1.5B');
});

test('model edits and repair notes go only into messages to the same-origin worker', async t => {
  const {browserCodeModel} = await load();
  const signals=[], captures=[];
  let instances=0;
  support(t,class {
    constructor(url, opts) {
      instances++;
      assert.equal(url.pathname.endsWith('/dist/browser-model.mjs'),true);
      assert.equal(opts.type,'module');
    }
    postMessage(request) {
      captures.push(request);
      queueMicrotask(()=>{
        this.onmessage({data:{type:'progress',value:{phase:'generate',progress:null,text:'进行中'}}});
        this.onmessage({data:{type:'result',html:'<!doctype html><html><p>demo</p></html>'}});
      });
    }
  });
  replaceGlobal(t,'fetch',()=>assert.fail('prompt was sent to the network'));
  const html=await browserCodeModel({prompt:'端内编辑',onProgress:x=>signals.push(x.phase)});
  await browserCodeModel({prompt:'加按钮',previousHtml:html,repairNote:'点击后数字应为 1'});
  assert.equal(instances,1);
  assert.deepEqual(signals,['probe','generate']);
  assert.ok(captures[1].messages.some(x=>x.role==='assistant'&&x.content===html));
  assert.match(captures[1].messages.at(-1).content,/加按钮[\s\S]*点击后数字应为 1/);
});

test('cancel terminates the actual worker and retry creates a fresh one', async t => {
  const {browserCodeModel} = await load();
  let ready, current, destroyed=0;
  const started=new Promise(resolve=>{ready=resolve;});
  support(t,class {
    constructor(){current=this;}
    postMessage(){ready();}
    terminate(){destroyed++;}
  });
  const control=new AbortController();
  const run=browserCodeModel({prompt:'模型生成',signal:control.signal});
  await started;
  await assert.rejects(browserCodeModel({prompt:'并发调用'}),/正在|正处理/);
  control.abort();
  await assert.rejects(run,{name:'AbortError'});
  assert.equal(destroyed,1);
  const old=current;
  const retry=browserCodeModel({prompt:'再来'});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.notEqual(current,old);
  current.onmessage({data:{type:'result',html:'<html></html>'}});
  assert.equal(await retry,'<html></html>');
});

test('abort before start, oversized context and worker failures produce actionable outcomes', async t => {
  const {browserCodeModel}=await load();
  await assert.rejects(browserCodeModel({prompt:'a',signal:AbortSignal.abort()}),{name:'AbortError'});
  await assert.rejects(browserCodeModel({prompt:' '}),/填写/);
  await assert.rejects(browserCodeModel({prompt:'a',previousHtml:'x'.repeat(18000)}),/上下文/);
  let count=0;
  support(t,class {
    postMessage(){queueMicrotask(()=>this.onmessage({data:{type:'error',message:'模型文件读取失败'}}));}
    terminate(){count++;}
  });
  await assert.rejects(browserCodeModel({prompt:'x'}),/模型文件/);
  assert.equal(count,1);
});
