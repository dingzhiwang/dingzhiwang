import { runGeneratedWorker } from './generated-worker.mjs';
import { runInteractionCheck } from './interaction-checks.mjs';
import { readAppTitle } from './title-edit.mjs';

const maxSource = 180000;
export function normalizeGeneratedHtml(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('模型没有返回 HTML，请重新生成。');
  if (raw.length > maxSource) throw new Error('生成的 HTML 过长，请拆小需求后重试。');
  let html = raw.trim();
  const fenced = /^\s*```(?:html?)?\s*\n([\s\S]*?)\n?```\s*$/i.exec(html);
  if (fenced) html = fenced[1].trim();
  if (!/<[a-z][\w:-]*(?:\s|\/?>)/i.test(html)) throw new Error('模型返回的内容缺少 HTML 元素。');
  return html;
}

const scriptData = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));
const escape = value => value.replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));

function receiver(raw, workerSource, channel, checks, interaction, checkInteraction) {
  'use strict';
  const send=(event,extra={})=>parent.postMessage({channel,event,...extra},'*');
  const root=document.body.appendChild(document.createElement('div'));
  let worker, timer, failed=false, ready=false, checking=false;
  let stagedState=null;
  const nodes=new Map(), ids=new WeakMap();
  const fail=reason=>{
    if(failed)return;failed=true;clearTimeout(timer);worker?.terminate();
    const message=String(reason||'应用未能启动').slice(0,220);
    const error=document.createElement('p');error.setAttribute('role','alert');error.textContent='应用运行错误：'+message;
    root.replaceChildren(error);send('error',{message});
  };
  const tags=new Set(('a abbr article aside b blockquote br button caption cite code col colgroup dd details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input kbd label legend li main mark meter nav ol optgroup option output p pre progress section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul').split(' '));
  const omit=new Set(['script','style','link','iframe','frame','frameset','object','embed','base','meta','noscript','template','svg','math','audio','video','source','track','portal']);
  const attrs=new Set(('id class name title role type value checked disabled selected hidden required readonly multiple open tabindex placeholder maxlength minlength min max step pattern autocomplete inputmode for width height alt colspan rowspan scope rows cols wrap dir lang datetime').split(' '));
  const events=['click','dblclick','input','change','submit','keydown','keyup','pointerdown','pointerup','focusin','focusout','reset','toggle'];
  const inline=[];let nextRef=1;
  function safeCSS(css) {
    return String(css).slice(0,100000).replace(/@import\s+[^;{}]*(?:;|$)/gi,'').replace(/url\s*\([^)]*\)/gi,'none');
  }
  function setAttribute(node,rawKey,rawValue){
    const key=String(rawKey).toLowerCase(),value=String(rawValue??'').slice(0,20000);
    if(key==='style') {node.setAttribute('style',safeCSS(value));return;}
    if(key==='src' && node.localName==='img' && /^data:image\/(?:png|webp|gif|jpeg);base64,[a-z\d+/=\s]+$/i.test(value)){node.setAttribute('src',value);return;}
    if(!attrs.has(key)&&!/^data-[\w-]+$|^aria-[\w-]+$/.test(key))return;
    if(key==='type'&&node.localName==='input'&&!/^(?:text|number|range|date|datetime-local|time|checkbox|radio|button|submit|reset|search|color|email|tel|url|month|week|password|hidden)$/i.test(value))return;
    if(rawValue===null)node.removeAttribute(key);else node.setAttribute(key,value);
  }
  function bind(node,ref=nextRef++){ids.set(node,ref);nodes.set(ref,node);return node;}
  function copy(source,target,withHandlers) {
    for(const child of source.childNodes){
      if(child.nodeType===3){target.append(document.createTextNode(child.data));continue;}
      if(child.nodeType!==1)continue;
      const tag=child.localName.toLowerCase();
      if(omit.has(tag))continue;
      if(!tags.has(tag)){copy(child,target,withHandlers);continue;}
      const node=bind(document.createElement(tag));
      attrsFrom(child,node,withHandlers);
      target.append(node);copy(child,node,withHandlers);
    }
  }
  function attrsFrom(source,target,withHandlers){
    for(const attr of source.attributes){
      const key=attr.name.toLowerCase();
      if(withHandlers&&key.startsWith('on')&&events.includes(key.slice(2))) inline.push({ref:ids.get(target),event:key.slice(2),code:attr.value.slice(0,5000)});
      else setAttribute(target,key,attr.value);
    }
  }
  function tree(node){
    const attrs=Object.fromEntries(Array.from(node.attributes,a=>[a.name,a.value]));
    const items=Array.from(node.childNodes,child=>child.nodeType===3?child.data:child.nodeType===1?tree(child):'');
    return {ref:ids.get(node),tag:node.localName==='div'&&node===root?'body':node.localName,attrs,items,value:typeof node.value==='string'?node.value:'',checked:node.checked===true};
  }
  function visible(node){
    for(let n=node;n;n=n.parentElement){
      const style=getComputedStyle(n);
      if(n.hidden||style.display==='none'||style.visibility==='hidden'||style.opacity==='0')return false;
    }
    return true;
  }
  function visibleContent(){
    return [root,...root.querySelectorAll('*')].some(node=>visible(node)&&(
      Array.from(node.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()) ||
      node.matches('input:not([type="hidden"]),textarea,select,button,img[src],progress,meter')));
  }
  function textSnapshot(){
    const result=new Map(), walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    let node;while((node=walker.nextNode())){
      const el=node.parentElement,text=node.textContent.trim();
      if(text&&el&&!el.closest('button,input,select,textarea,option')&&visible(el))result.set(node,text);
    }
    for(const input of root.querySelectorAll('input[readonly],textarea[readonly]'))if(visible(input))result.set(input,input.value);
    return result;
  }
  function changedText(before){
    return [...textSnapshot()].filter(([node,text])=>before.get(node)!==text).map(([,text])=>text).join(' ');
  }
  function containsResults(text,expected){
    const found=(text.match(/[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)||[]).map(token=>token.replaceAll(',',''));
    return expected.every(token=>{const at=found.indexOf(token);if(at<0)return false;found.splice(at,1);return true;});
  }
  async function scenario({inputs,expected},index){
    const fields=[...root.querySelectorAll('input')].filter(el=>!el.disabled&&!el.readOnly&&
      (el.type==='number'||['numeric','decimal'].includes(el.inputMode))&&visible(el));
    const buttons=[...root.querySelectorAll('button,input[type="button"],input[type="submit"]')].filter(el=>!el.disabled&&visible(el));
    const button=buttons.find(el=>/计算|分摊|分账|结算|calculate|compute|split/i.test(el.textContent+' '+el.value+' '+(el.getAttribute('aria-label')||''))) || (buttons.length===1?buttons[0]:null);
    if(fields.length<inputs.length||!button)throw new Error('验收样例 '+index+' 需要 '+inputs.length+' 个数字输入框和一个计算按钮。');
    const before=textSnapshot();
    inputs.forEach((v,i)=>{
      fields[i].value=v;
      fields[i].dispatchEvent(new Event('input',{bubbles:true}));
      fields[i].dispatchEvent(new Event('change',{bubbles:true}));
    });
    button.click();
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        observer.disconnect();window.removeEventListener('looplane-render',verify);
        const actual=changedText(before);
        reject(new Error('样例 '+index+'（'+inputs.join('、')+'）：期望 '+expected.join('、')+'；实际 '+(actual.slice(0,110)||'未显示新的数值')+'。'));
      },1500);
      const verify=()=>{
        if(!containsResults(changedText(before),expected))return;
        clearTimeout(timeout);observer.disconnect();window.removeEventListener('looplane-render',verify);resolve();
      };
      const observer=new MutationObserver(verify);
      observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true});
      // The model may use a readonly input as its output; its value property
      // does not create a DOM mutation, so also check each applied operation.
      window.addEventListener('looplane-render',verify);
      verify();
    });
  }
  async function validate(){
    if(ready||checking)return;
    checking=true;clearTimeout(timer);
    if(!visibleContent())throw new Error('页面缺少可见文字或交互控件。');
    for(let i=0;i<checks.length;i++){if(failed)return;await scenario(checks[i],i+1);}
    if(interaction && !failed)await checkInteraction(root,interaction.kind,interaction.name,()=>stagedState);
    if(!failed){ready=true;send('ready');}
  }
  function apply(data){
    if(!data||failed)return;
    const {op,ref,key,value}=data,node=nodes.get(ref);
    if(op==='ready'){
      validate().catch(err=>fail(err.message));return;
    }
    if(op==='error'){fail(data.message);return;}
    if(op==='title'){document.title=String(value);send('title',{value:document.title});return;}
    if(op==='state'){
      if(!value || typeof value!=='object' || !value.storage || typeof value.storage!=='object' || Array.isArray(value.storage))return;
      const text=JSON.stringify(value);
      if(text.length>180000){fail('应用记录超过可保存容量。');return;}
      if(interaction)stagedState=JSON.parse(text);
      else if(!checks.length)send('state',{value:JSON.parse(text)});
      return;
    }
    if(op==='create'){
      if(!Number.isSafeInteger(ref)||ref>=0||nodes.has(ref)||nodes.size>12000)throw new Error('页面节点超过限制。');
      const tag=String(data.tag).toLowerCase();if(!tags.has(tag))throw new Error('当前生成器不支持元素 '+tag.slice(0,30));
      bind(document.createElement(tag),ref);return;
    }
    if(!node)return;
    if(op==='text')node.textContent=String(value??'').slice(0,180000);
    else if(op==='attr')setAttribute(node,key,value);
    else if(op==='property' && ['checked','value'].includes(key))node[key]=key==='checked'?!!value:String(value).slice(0,100000);
    else if(op==='style' && /^(?:--)?[a-z][\w-]*$/i.test(key))node.style.setProperty(key,safeCSS(value));
    else if(op==='append'&&nodes.has(data.child)&&nodes.get(data.child)!==root)node.append(nodes.get(data.child));
    else if(op==='addText')node.append(document.createTextNode(String(value).slice(0,100000)));
    else if(op==='remove'&&node!==root)node.remove();
    else if(op==='focus'&&root.contains(node))node.focus({preventScroll:true});

  }
  function boot(state){
    const parsed=new DOMParser().parseFromString(raw,'text/html');
    const css=document.createElement('style');
    css.textContent='html{color-scheme:light}body{margin:0;font-family:system-ui,sans-serif}*{box-sizing:border-box}'+Array.from(parsed.querySelectorAll('style'),s=>safeCSS(s.textContent)).join('\n');
    document.head.append(css);bind(root);
    attrsFrom(parsed.body,root,true);copy(parsed.body,root,true);
    const scripts=Array.from(parsed.querySelectorAll('script')).filter(s=>!s.hasAttribute('src')&&(!s.type||/^(?:(?:text|application)\/javascript|module)$/i.test(s.type))).map(s=>s.textContent);
    const handlers=inline.map(({ref,event,code})=>'document.__ref('+ref+').addEventListener('+JSON.stringify(event)+',function(event){\n'+code+'\n});');
    // A dynamic onclick="finish(3)" can refer to a function in the generated
    // script's lexical scope. Bind only its declared names; dynamic attribute
    // text itself is never compiled or attached to the native page.
    const declarations=new Set(), reserved=new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield false'.split(' '));
    for(const script of scripts){
      const names=script.matchAll(/\bfunction\s+([$A-Z_a-z][$\w]*)\s*\(|\b(?:var|let|const)\s+([$A-Z_a-z][$\w]*)\s*=\s*(?:function\b|\([^)]{0,150}\)\s*=>|[$\w]+\s*=>)/g);
      for(const entry of names){const name=entry[1]||entry[2];if(!reserved.has(name))declarations.add(name);}
    }
    const lookup=[...declarations].map(name=>'case '+JSON.stringify(name)+': return typeof '+name+'==="function"?'+name+':undefined;').join('\n');
    const bindActions='document.__resolveAction(function(){switch(arguments[0]){'+lookup+'}});';
    const body='('+workerSource+')(function(document,window,localStorage,appState,requestAnimationFrame,cancelAnimationFrame){\n'+bindActions+'\n'+scripts.join('\n;\n')+'\n;\n'+handlers.join('\n')+'\n});';
    const blob=URL.createObjectURL(new Blob([body],{type:'text/javascript'}));
    try{worker=new Worker(blob);}finally{URL.revokeObjectURL(blob);}
    worker.onerror=e=>{e.preventDefault();fail(e.message||'工作线程启动失败，请检查脚本语法。');};
    worker.onmessage=e=>{try {apply(e.data);if(checks.length&&checking&&e.data?.op==='property')window.dispatchEvent(new Event('looplane-render'));}catch(err){fail(err.message);}};
    for(const type of events){
      // Non-focusable boards leave the actual iframe body focused, outside
      // the model's rendered container. Listen inside this document only.
      const keyboard=type==='keydown'||type==='keyup';
      (keyboard?document:root).addEventListener(type,e=>{
        if(['submit','reset'].includes(type)||type==='click'&&e.target.closest('a'))e.preventDefault();
        const ref=ids.get(e.target) || (keyboard?ids.get(root):null);
        if(!ref)return;
        const event={key:e.key,code:e.code,keyCode:e.keyCode,which:e.which,repeat:e.repeat,
          button:e.button,ctrlKey:e.ctrlKey,metaKey:e.metaKey,altKey:e.altKey,shiftKey:e.shiftKey};
        worker.postMessage({op:'event',type,ref,event,value:typeof e.target.value==='string'?e.target.value:undefined,checked:typeof e.target.checked==='boolean'?e.target.checked:undefined});
      },true);
    }
    worker.postMessage({op:'init',tree:tree(root),tags:[...tags],title:document.title,state});
    timer=setTimeout(()=>fail('应用脚本启动超时。'),4000);
  }
  window.addEventListener('message',e=>{
    if(worker||failed||e.source!==parent||e.data?.channel!==channel||e.data.event!=='init')return;
    try{boot(e.data.state);}catch(err){fail(err.message);}
  });
  send('boot');
}

function wrapper(config) {
  'use strict';
  const iframe=document.querySelector('iframe');
  const key='looplane:generated:v1:'+config.projectId+':'+config.snapshot;
  let state={value:null,storage:{}};
  function clean(row){
    if(!row||row.id!=='app-state')return null;
    try {
      const saved=JSON.stringify({value:row.value??null,storage:row.storage??{}});
      if(saved.length>180000)return null;
      const result=JSON.parse(saved);
      if(!result.storage || typeof result.storage!=='object' || Array.isArray(result.storage) || !Object.values(result.storage).every(v=>typeof v==='string'))return null;
      return result;
    }catch{return null;}
  }
  function report(type,extra={}){if(config.embedded)parent.postMessage({type,projectId:config.projectId,...extra},'*');}
  state=clean(config.records.find(row=>row?.id==='app-state'))??state;
  if(!config.embedded){
    try{const stored=localStorage.getItem(key);if(stored)state=clean(JSON.parse(stored))??state;}catch{}
  }
  window.addEventListener('message',e=>{
    const msg=e.data;
    if(e.source!==iframe.contentWindow||msg?.channel!==config.channel)return;
    if(msg.event==='boot')iframe.contentWindow.postMessage({channel:config.channel,event:'init',state},'*');
    else if(msg.event==='ready')report('looplane:ready');
    else if(msg.event==='title'){document.title=msg.value;iframe.title=msg.value;}
    else if(msg.event==='error')report('looplane:error',{message:String(msg.message).slice(0,220)});
    else if(msg.event==='state'){
      const next=clean({id:'app-state',...msg.value});if(!next)return;
      state=next;
      const record={id:'app-state',...state};
      if(config.embedded)report('looplane:records',{records:[record]});
      else{try{localStorage.setItem(key,JSON.stringify(record));}catch{document.querySelector('output').textContent='当前浏览器无法保存应用记录。';}}
    }
  });
  iframe.srcdoc=config.inner;
}

export function compileGenerated(raw,{embedded=true,projectId='standalone',records=[],checks=[],interaction=null}={}) {
  const html=normalizeGeneratedHtml(raw);
  if(!Array.isArray(checks)||checks.length>3)throw new Error('每次构建最多验证三个样例。');
  const cases=embedded?checks.map(test=>{
    const digits=values=>Array.isArray(values)&&values.length>0&&values.length<=6&&values.every(v=>(typeof v==='number'||typeof v==='string')&&/^[+-]?\d{1,16}(?:\.\d{1,10})?$/.test(String(v)));
    if(!digits(test?.inputs)||!digits(test?.expected))throw new Error('验收样例需要有限的数字输入和期望值。');
    return {inputs:test.inputs.map(String),expected:test.expected.map(String)};
  }):[];
  const channel=Array.from(crypto.getRandomValues(new Uint8Array(18)),n=>n.toString(16).padStart(2,'0')).join('');
  const title=escape(readAppTitle(html) || '生成的应用');
  const csp="default-src 'none'; script-src 'nonce-"+channel+"'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; worker-src blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const head='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title>';
  const test=embedded && interaction?interaction:null;
  const inner=head+'</head><body><script nonce="'+channel+'">('+receiver.toString()+')('+scriptData(html)+','+scriptData(runGeneratedWorker.toString())+','+scriptData(channel)+','+scriptData(cases)+','+scriptData(test)+','+(test?runInteractionCheck.toString():'null')+');</script></body></html>';
  const rows=Array.isArray(records)?records.filter(r=>r?.id==='app-state').slice(0,1):[];
  const snapshot=[...html+JSON.stringify(rows)].reduce((n,c)=>Math.imul(n^c.charCodeAt(0),16777619),2166136261)>>>0;
  const config={inner,channel,snapshot,embedded:!!embedded,projectId:String(projectId).slice(0,180),records:rows};
  return head+'<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}output:not(:empty){position:fixed;bottom:0;left:0;background:white;color:#333;font:14px system-ui;padding:6px}</style></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="'+title+'"></iframe><output role="status"></output><script nonce="'+channel+'">('+wrapper.toString()+')('+scriptData(config)+');</script></body></html>';
}
