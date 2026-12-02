const RUNTIME = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.84/lib/index.js';
const MODEL = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';
export const browserModelInfo = Object.freeze({
  id: MODEL, name: 'Qwen2.5-Coder 1.5B', downloadMB: 890, weightBytes: 868547584,
  sizeLabel: '首次下载约 0.9 GB，缓存于此浏览器；预计需要约 1.6 GB 显存', vramMB: 1630,
  modelURL: 'https://huggingface.co/mlc-ai/' + MODEL,
  runtimeURL: RUNTIME
});

const systemPrompt = [
  'Produce the full HTML file for the requested web app, starting with <!DOCTYPE html> and ending with </html>.',
  'Include inline CSS and vanilla JavaScript. Use real element IDs and working event listeners. No external URLs, frameworks, alert or prompt.'
].join(' ');

export async function checkBrowserModelSupport() {
  if (globalThis.location?.protocol === 'file:') return {supported:false, reason:'直接打开离线文件无法启动模型工作线程。请运行 npm start 后打开本机地址，或访问 HTTPS 在线版。'};
  if (!globalThis.isSecureContext) return {supported:false, reason:'请通过 HTTPS 或本机 localhost 打开工作台。'};
  if (typeof globalThis.Worker !== 'function' || !globalThis.navigator?.gpu) {
    return {supported:false, reason:'此浏览器没有可用的 WebGPU。请使用开启图形加速的桌面版 Chrome 或 Edge。'};
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return {supported:false, reason:'浏览器没有找到可用的 GPU。请打开硬件图形加速后重启浏览器。'};
    if (!adapter.features.has('shader-f16')) {
      return {supported:false, reason:'此设备缺少模型需要的 WebGPU 半精度运算能力。可切换支持的设备或使用本机模型服务。'};
    }
    return {supported:true, reason:''};
  } catch {
    return {supported:false, reason:'无法获取 GPU 设备。请检查浏览器图形加速设置。'};
  }
}

function requestData({prompt, previousHtml = '', repairNote = '', component}) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请先填写需要生成的应用。');
  if (prompt.length > 3000 || typeof previousHtml !== 'string' || previousHtml.length > 15500 ||
    typeof repairNote !== 'string' || repairNote.length > 2000) {
    throw new Error('指令或历史代码超过此小模型的上下文容量。请缩短需求，或换用上下文更长的本机模型。');
  }
  if (component) {
    const game=component.kind==='2048';
    const fields=game?'title, accent, theme, instructions':'title, accent, theme, placeholder, addLabel, emptyText, initialTasks, priority';
    const features=game?'a classic 4 by 4 2048 game with arrow keys, four buttons, merges, score, best score, restart and resume':
      'a persistent todo list with add, complete, uncomplete, delete, completion filters and optional editable high/medium/low task priority';
    return [
      {role:'system',content:'You configure '+features+'. Output only a single JSON object. Use the language of the request. Allowed fields: '+fields+
        '. theme is "light" or "dark". accent is a six-digit hex color. '+(game?'':'priority is a boolean. ')+
        'Text fields are short strings; initialTasks is a list of strings. Use no sample tasks unless the user asks. Preserve existing settings unless asked to change them. For requested features outside this component, reply {"freeform":true}.'},
      {role:'user',content:'Existing settings: '+JSON.stringify(component.config)+'\nRequest: '+prompt+(repairNote?'\n'+repairNote:'')}
    ];
  }
  const wantsStorage = /持久|保存|刷新|存储|记住|persist|storage|save|appState/iu.test(prompt + previousHtml);
  const storage = wantsStorage ? ' For persistent data use window.appState.load() and window.appState.save(value).' : '';
  const messages = [{role:'system',content:systemPrompt + storage}];
  if (previousHtml) {
    messages.push({role:'user',content:'Here is the existing page for the next revision.'});
    messages.push({role:'assistant',content:previousHtml});
  }
  const task = 'Write the page that satisfies this exact request: ' + prompt.trim();
  const revision = previousHtml ? '\nKeep working behavior. Reuse values already calculated and check all requested results against the given example inputs.' : '';
  const correction = repairNote ? '\nThe page failed this check: ' + repairNote + '\nCorrect the underlying logic for arbitrary inputs and keep the existing controls working.' : '';
  const instruction = task + revision + correction;
  messages.push({role:'user',content:instruction});
  return messages;
}

function readHtml(output) {
  const text = output.trim().replace(/^\x60\x60\x60(?:html)?\s*/iu, '').replace(/\s*\x60\x60\x60\s*$/u, '');
  const start = text.search(/<!doctype\s+html\b|<html\b/iu);
  const close = /<\/html\s*>/iu.exec(text);
  if (start < 0 || !close || close.index <= start) {
    const error=new Error('模型未输出完整 HTML。输出需要包含完整的起止标签。');
    error.code='INCOMPLETE_HTML';
    throw error;
  }
  return text.slice(start, close.index + close[0].length);
}

function aborted() { return new DOMException('已取消本轮浏览器推理。', 'AbortError'); }
let worker, busy = false;

export async function browserCodeModel({prompt, previousHtml, signal, onProgress = () => {}, repairNote,component} = {}) {
  if (signal?.aborted) throw aborted();
  const messages = requestData({prompt,previousHtml,repairNote,component});
  if (busy) throw new Error('浏览器模型正处理另一条需求，请等待完成或取消。');
  busy = true;
  let cancelSupport;
  try {
    onProgress({phase:'probe',progress:null,text:'正在检查本机 WebGPU'});
    if (signal?.aborted) throw aborted();
    const probing = checkBrowserModelSupport();
    const support = signal ? await Promise.race([probing, new Promise((_,reject) => {
      cancelSupport = () => reject(aborted());
      signal.addEventListener('abort', cancelSupport, {once:true});
    })]) : await probing;
    if (signal?.aborted) throw aborted();
    if (!support.supported) throw new Error(support.reason);
    worker ||= new Worker(new URL('./browser-model.mjs?worker', import.meta.url), {type:'module',name:'looplane-local-model'});
    return await new Promise((resolve, reject) => {
      const instance = worker;
      const cleanup = () => {
        signal?.removeEventListener('abort', cancel);
        instance.onmessage = null;
        instance.onerror = null;
      };
      const stop = error => {
        cleanup();
        instance.terminate(); worker = undefined;
        reject(error);
      };
      const cancel = () => stop(aborted());
      signal?.addEventListener('abort', cancel, {once:true});
      instance.onerror = () => stop(new Error('浏览器推理进程启动失败，请刷新页面并检查浏览器的 GPU 设置。'));
      instance.onmessage = ({data}) => {
        if (data.type === 'progress') onProgress(data.value);
        else if (data.type === 'result') { cleanup(); resolve(data.html); }
        else if (data.type === 'error') {
          const error=new Error(data.message);
          if(data.code==='INCOMPLETE_HTML'){error.code=data.code;cleanup();reject(error);}
          else stop(error);
        }
      };
      try {instance.postMessage({type:'generate',messages,format:component?'component':'html'});} catch (error) {stop(error);}
    });
  } finally {
    if (cancelSupport) signal.removeEventListener('abort', cancelSupport);
    busy = false;
  }
}

function modelLoadProgress(item) {
  const phase = 'download';
  const text = item.text || '';
  const chunks = /\[(\d+)\/(\d+)\]/u.exec(text);
  const fraction = Math.max(0,Math.min(1,Number(item.progress) || 0));
  if (text.startsWith('Fetching param') && chunks) {
    return {phase, progress:fraction * 0.75,text:'正在下载模型权重 · '+chunks[1]+'/'+chunks[2]+' 个分片'};
  }
  if (text.startsWith('Loading model from cache') && chunks) {
    return {phase,progress:0.75 + fraction * 0.2,text:'从本机缓存加载模型 · '+chunks[1]+'/'+chunks[2]+' 个分片'};
  }
  if (text.startsWith('Loading GPU')) return {phase,progress:0.97,text:'正在准备 GPU 运算程序'};
  if (text.startsWith('Finish loading')) return {phase,progress:1,text:'模型已在本机 GPU 就绪'};
  return {phase,progress:null,text:'正在读取公开的模型配置和计算资源'};
}

let engine;
async function runInference(messages,format) {
  const send = value => postMessage({type:'progress',value});
  if (!engine) {
    send({phase:'download',progress:0,text:'正在加载浏览器推理运行库'});
    const {MLCEngine,prebuiltAppConfig} = await import(RUNTIME);
    engine = new MLCEngine({
      appConfig:{...prebuiltAppConfig,cacheBackend:'indexeddb'},
      initProgressCallback: item => send(modelLoadProgress(item)),
      logLevel:'WARN'
    });
    await engine.reload(MODEL);
  }
  const component=format==='component';
  send({phase:'generate',progress:null,text:component?'模型正在解析应用配置':'模型正在本机编写 HTML',characters:0});
  const stream = await engine.chat.completions.create({
    messages, temperature:component?0:0.15, top_p:0.9, max_tokens:component?450:2100, stream:true
  });
  let output = '', lastUpdate = 0, complete = false;
  for await (const part of stream) {
    output += part.choices[0]?.delta?.content || '';
    if (Date.now() - lastUpdate >= 450) {
      send({phase:'generate',progress:null,text:'已生成 ' + output.length + ' 个字符',characters:output.length});
      lastUpdate = Date.now();
    }
    if (!complete && /<\/html\s*>/iu.test(output)) { complete = true; engine.interruptGenerate(); }
  }
  return component ? output.trim() : readHtml(output);
}

if (typeof DedicatedWorkerGlobalScope !== 'undefined' && globalThis instanceof DedicatedWorkerGlobalScope) {
  globalThis.onmessage = async ({data}) => {
    if (data?.type !== 'generate') return;
    try { postMessage({type:'result',html:await runInference(data.messages,data.format)}); }
    catch (error) {
      const detail = String(error?.message || error || '').slice(0,240);
      if(error?.code==='INCOMPLETE_HTML')postMessage({type:'error',code:error.code,message:detail});
      else postMessage({type:'error',message:'本机模型未完成生成。请检查模型下载网络、可用 GPU 内存及输入长度。' + (detail ? ' ' + detail : '')});
    }
  };
}
