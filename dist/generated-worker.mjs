// Stringified into a dedicated Worker. The model never receives native DOM nodes.
export function runGeneratedWorker(program) {
  'use strict';
  const emit = self.postMessage.bind(self);
  const listen = self.addEventListener.bind(self);
  const later = self.setTimeout.bind(self);
  for (const api of ['fetch','XMLHttpRequest','WebSocket','WebTransport','EventSource','RTCPeerConnection','Worker','SharedWorker','BroadcastChannel','indexedDB','caches','importScripts']) {
    try { Object.defineProperty(self,api,{value:undefined,configurable:false}); } catch {}
  }
  const fail = err => emit({op:'error',message:String(err?.message || err || '应用脚本出错').slice(0,200)});
  listen('error',e=>{e.preventDefault();fail(e.message);});
  listen('unhandledrejection',e=>{e.preventDefault();fail(e.reason);});
  const byRef=new Map(), handlers=new WeakMap();
  let next=-1, root, document, window, storage, state, allowedTags;
  let resolveAction=()=>undefined, builtinWindowKeys;
  const tick=(op,ref,props={})=>emit({op,ref,...props});
  const selectorParts = selector => selector.trim().split(/\s*>\s*|\s+(?![^\[]*\])/).filter(Boolean);
  function simpleMatch(node,s) {
    if (!node || !s) return false;
    const tag=s.match(/^[a-z][\w-]*/i)?.[0];
    if (tag && node.tagName!==tag.toUpperCase()) return false;
    for(const match of s.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:\s*=\s*["']?([^\]"']*)["']?)?\]/g)){
      const [,id,cls,attr,value]=match;
      if(id && node.id!==id || cls && !node.classList.contains(cls) || attr && (!node.hasAttribute(attr) || value!==undefined && node.getAttribute(attr)!==value)) return false;
    }
    return /^(?:[a-z][\w-]*|\*)?(?:(?:[#.][\w-]+)|(?:\[[\w-]+(?:\s*=\s*["']?[^\]"']*["']?)?\]))*$/i.test(s);
  }
  function matches(node,selector) {
    return String(selector).split(',').some(group=>{
      const parts=selectorParts(group);
      if(!simpleMatch(node,parts.pop())) return false;
      let parent=node.parentElement;
      while(parts.length) {
        const part=parts.pop();
        while(parent && !simpleMatch(parent,part)) parent=parent.parentElement;
        if(!parent)return false;
        parent=parent.parentElement;
      }
      return true;
    });
  }
  const walk=node=>node.children.flatMap(child=>[child,...walk(child)]);
  const camel=key=>key.replace(/([A-Z])/g,'-$1').toLowerCase();
  function on(target,type,fn,options) {
    if(typeof fn!=='function' && typeof fn?.handleEvent!=='function')return;
    const map=handlers.get(target) || new Map();
    handlers.set(target,map);
    const list=map.get(type) || [];
    if(!list.some(item=>item.fn===fn))list.push({fn,once:!!options?.once});
    map.set(type,list);
  }
  function off(target,type,fn){const map=handlers.get(target);if(map)map.set(type,(map.get(type)||[]).filter(x=>x.fn!==fn));}
  function fire(target,event) {
    event.currentTarget=target;
    const property=target['on'+event.type];
    if(typeof property==='function')property.call(target,event);
    for(const {fn,once} of [...(handlers.get(target)?.get(event.type)||[])]){
      if(once)off(target,event.type,fn);
      if(typeof fn==='function')fn.call(target,event);else fn.handleEvent(event);
      if(event.immediate)break;
    }
  }
  function eventOf(type,target,more={}) {
    return {type,target,...more,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediate=true;}};
  }
  // A dynamic list often renders onclick="removeTask(2)". Interpret only
  // one named call with literal arguments or these event/element references.
  function dynamicAction(code) {
    const call=/^\s*(?:return\s+)?(?:window\.)?([$A-Z_a-z][$\w]*)\s*\(([\s\S]*)\)\s*;?\s*$/u.exec(String(code));
    const unsupported=()=>{throw new Error('动态按钮请使用 addEventListener 或已声明的命名函数调用。');};
    if(!call || call[2].length>1500 || call[1] in self || call[1] in Object.prototype)return unsupported;
    const args=[], source=call[2].trim();
    const token=/\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|this(?:\.(?:value|checked|parentElement|parentNode))?|event(?:\.target)?|true|false|null|[+-]?\d+(?:\.\d+)?)\s*(,|$)/gy;
    while(token.lastIndex<source.length){
      const match=token.exec(source);
      if(!match || args.length>=12 || (match[2]===',' && token.lastIndex===source.length))return unsupported;
      const value=match[1];
      if(/^(?:this|event)(?:\.|$)/u.test(value))args.push({ref:value});
      else if(value[0]==='"'||value[0]==="'")args.push({literal:value.slice(1,-1).replace(/\\(['"\\])/gu,'$1')});
      else args.push({literal:value==='true'?true:value==='false'?false:value==='null'?null:Number(value)});
    }
    return function(event){
      let fn=resolveAction(call[1]);
      if(!fn && !builtinWindowKeys.has(call[1]) && Object.hasOwn(window,call[1]))fn=window[call[1]];
      if(typeof fn!=='function')return unsupported();
      const refs={this:this,'this.value':this.value,'this.checked':this.checked,'this.parentElement':this.parentElement,
        'this.parentNode':this.parentNode,event,'event.target':event.target};
      return fn.apply(this,args.map(arg=>arg.ref?refs[arg.ref]:arg.literal));
    };
  }
  class Element {
    constructor(tag,ref,attrs={},value='',checked=false) {
      this.tagName=tag.toUpperCase();this.ref=ref;this.attributes={...attrs};this._items=[];this.parentElement=null;
      this._value=value;this._checked=checked;byRef.set(ref,this);
      this.dataset=new Proxy({}, {get:(_,key)=>this.getAttribute('data-'+camel(String(key)))??undefined,set:(_,key,v)=>{this.setAttribute('data-'+camel(String(key)),v);return true;}});
      const tokens=()=>String(this.className).split(/\s+/).filter(Boolean);
      this.classList={contains:key=>tokens().includes(key),add:(...v)=>{this.className=[...new Set([...tokens(),...v])].join(' ');},
        remove:(...v)=>{this.className=tokens().filter(x=>!v.includes(x)).join(' ');},toggle:(key,force)=>{const present=force??!tokens().includes(key);this.classList[present?'add':'remove'](key);return present;},
        replace:(a,b)=>{if(!tokens().includes(a))return false;this.className=tokens().map(x=>x===a?b:x).join(' ');return true;}};
      const css={};
      const setStyle=(key,value)=>{const k=String(key);css[k]=String(value);tick('style',ref,{key:k,value:css[k]});};
      this.style=new Proxy({setProperty:setStyle,getPropertyValue:key=>css[key]||'',removeProperty:key=>setStyle(key,'')},{get:(obj,key)=>obj[key]??css[camel(String(key))]??'',set:(_,key,val)=>{setStyle(camel(String(key)),val);return true;}});
    }
    get children(){return this._items.filter(n=>n instanceof Element);}
    get childNodes(){return this._items.slice();}
    get firstElementChild(){return this.children[0]||null;}
    get parentNode(){return this.parentElement;}
    get id(){return this.attributes.id||'';} set id(v){this.setAttribute('id',v);}
    get className(){return this.attributes.class||'';} set className(v){this.setAttribute('class',v);}
    get textContent(){return this._items.map(n=>n instanceof Element?n.textContent:n).join('');}
    set textContent(v){this._detachChildren();this._items=[String(v??'')];tick('text',this.ref,{value:this.textContent});}
    get innerText(){return this.textContent;} set innerText(v){this.textContent=v;}
    set innerHTML(value){this.textContent='';insertMarkup(this,String(value));}
    get innerHTML(){return this._items.map(item=>typeof item==='string'?encode(item):item.outerHTML).join('');}
    get outerHTML(){const tag=this.tagName.toLowerCase();const attrs=Object.entries(this.attributes).map(([k,v])=>' '+k+'="'+encode(v)+'"').join('');return '<'+tag+attrs+'>'+this.innerHTML+'</'+tag+'>';}
    insertAdjacentHTML(where,value){if(where!=='beforeend')throw new Error('请用 append 或 replaceChildren 更新此位置。');insertMarkup(this,String(value));}
    get value(){return this._value;} set value(v){this._value=String(v??'');tick('property',this.ref,{key:'value',value:this._value});}
    get valueAsNumber(){return this.value===''?NaN:Number(this.value);} set valueAsNumber(v){this.value=v;}
    get checked(){return this._checked;} set checked(v){this._checked=!!v;tick('property',this.ref,{key:'checked',value:this._checked});}
    get disabled(){return this.hasAttribute('disabled');} set disabled(v){v?this.setAttribute('disabled',''):this.removeAttribute('disabled');}
    get hidden(){return this.hasAttribute('hidden');} set hidden(v){v?this.setAttribute('hidden',''):this.removeAttribute('hidden');}
    get type(){return this.getAttribute('type')||'';} set type(v){this.setAttribute('type',v);}
    get name(){return this.getAttribute('name')||'';} set name(v){this.setAttribute('name',v);}
    getAttribute(k){return Object.hasOwn(this.attributes,k)?this.attributes[k]:null;}
    hasAttribute(k){return Object.hasOwn(this.attributes,k);}
    setAttribute(k,v){
      this.attributes[k]=String(v);
      if(/^on/i.test(k)){
        if(/^on(?:click|dblclick|input|change|submit|keydown|keyup|pointerdown|pointerup|focusin|focusout|reset|toggle)$/i.test(k))this[k.toLowerCase()]=dynamicAction(v);
        return;
      }
      tick('attr',this.ref,{key:k,value:String(v)});
    }
    removeAttribute(k){
      delete this.attributes[k];
      if(/^on/i.test(k)){this[k.toLowerCase()]=null;return;}
      tick('attr',this.ref,{key:k,value:null});
    }
    querySelectorAll(s){return walk(this).filter(e=>matches(e,s));}
    querySelector(s){return this.querySelectorAll(s)[0]||null;}
    matches(s){return matches(this,s);}
    closest(s){let node=this;while(node&&!matches(node,s))node=node.parentElement;return node;}
    contains(node){return this===node||walk(this).includes(node);}
    _detachChildren(){this.children.forEach(child=>{child.parentElement=null;});this._items=[];}
    _take(child){if(child.parentElement)child.parentElement._items=child.parentElement._items.filter(x=>x!==child);child.parentElement=this;}
    appendChild(child){this.append(child);return child;}
    append(...items){for(const item of items){if(item instanceof Element){if(item===this||item.contains(this))throw new Error('不能循环嵌套元素。');this._take(item);this._items.push(item);tick('append',this.ref,{child:item.ref});}else{this._items.push(String(item));tick('addText',this.ref,{value:String(item)});}}}
    replaceChildren(...items){this.textContent='';this.append(...items);}
    remove(){if(this.parentElement)this.parentElement._items=this.parentElement._items.filter(item=>item!==this);this.parentElement=null;tick('remove',this.ref);}
    removeChild(child){if(child.parentElement!==this)throw new Error('找不到子节点。');child.remove();return child;}
    addEventListener(t,f,opt){on(this,t,f,opt);} removeEventListener(t,f){off(this,t,f);}
    focus(){tick('focus',this.ref);}
    click(){dispatch('click',this,{});}
  }
  const encode=value=>String(value).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  function decode(value){
    return value.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,entity=>{
      const named={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '},key=entity.toLowerCase();
      if(Object.hasOwn(named,key))return named[key];
      const n=key.startsWith('&#x')?parseInt(key.slice(3,-1),16):Number(key.slice(2,-1));
      return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';
    });
  }
  function insertMarkup(target,source){
    // Parse ordinary form/list fragments into the same synchronous virtual DOM.
    // The renderer validates each created tag and attribute again at its own boundary.
    const stack=[target], voids=new Set(['br','img','input','hr','col']);
    const markup=source.slice(0,100000).replace(/<!--[\s\S]*?-->|<(script|style|iframe|object|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
    const tokens=markup.match(/<\/?[a-z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi)||[];
    for(const token of tokens){
      const tag=/^<(\/?)([a-z][\w:-]*)/i.exec(token);
      if(!tag){stack.at(-1).append(decode(token));continue;}
      const name=tag[2].toLowerCase();
      if(!allowedTags.has(name))continue;
      if(tag[1]){for(let i=stack.length-1;i>0;i--)if(stack[i].tagName===name.toUpperCase()){stack.length=i;break;}continue;}
      const node=document.createElement(name), params=token.slice(tag[0].length,-1);
      for(const match of params.matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)){
        const key=match[1].toLowerCase(),value=decode(match[2]??match[3]??match[4]??'');
        node.setAttribute(key,value);if(key==='value')node._value=value;if(key==='checked')node._checked=true;
      }
      stack.at(-1).append(node);if(!voids.has(name)&&!token.endsWith('/>'))stack.push(node);
    }
  }
  function fromTree(tree,parent) {
    const node=new Element(tree.tag,tree.ref,tree.attrs,tree.value,tree.checked);node.parentElement=parent;
    node._items=tree.items.map(item=>typeof item==='string'?item:fromTree(item,node));return node;
  }
  function dispatch(type,target,more) {
    const event=eventOf(type,target,more);
    for(let n=target;n&&!event.stopped;n=n.parentElement)fire(n,event);
    if(!event.stopped)fire(document,event);if(!event.stopped)fire(window,event);
  }
  function persist(value,kv) {
    const encoded=JSON.stringify({value,storage:kv});
    if(!encoded||encoded.length>180000)throw new Error('应用状态最多可保存 180,000 个字符。');
    state=JSON.parse(encoded);emit({op:'state',value:state});
  }
  listen('message',({data})=>{
    try {
      if(data.op==='event') {
        const node=byRef.get(data.ref);if(!node)return;
        if(typeof data.value==='string')node._value=data.value;if(typeof data.checked==='boolean')node._checked=data.checked;
        dispatch(data.type,node,data.event||{});return;
      }
      if(data.op!=='init'||root)return;
      root=fromTree(data.tree,null);state=data.state;allowedTags=new Set(data.tags||[]);
      const appState={load:(fallback=null)=>structuredClone(state.value??fallback),save:value=>persist(value,state.storage)};
      const kv={
        getItem:key=>Object.hasOwn(state.storage,key)?state.storage[key]:null,
        setItem:(key,v)=>persist(state.value,{...state.storage,[String(key)]:String(v)}),
        removeItem:key=>{const next={...state.storage};delete next[key];persist(state.value,next);},
        clear:()=>persist(state.value,{}),key:index=>Object.keys(state.storage)[index]??null,get length(){return Object.keys(state.storage).length;}
      };
      storage=new Proxy(kv,{get:(o,k)=>k in o?o[k]:kv.getItem(k),set:(_,k,v)=>{kv.setItem(k,v);return true;},deleteProperty:(_,k)=>{kv.removeItem(k);return true;}});
      let pageTitle=String(data.title??'');
      document={
        get title(){return pageTitle;},
        set title(value){pageTitle=String(value).slice(0,2000);tick('title',0,{value:pageTitle});},
        body:root,documentElement:root,readyState:'interactive',__ref:ref=>byRef.get(ref),
        __resolveAction:lookup=>{if(typeof lookup==='function')resolveAction=lookup;},
        getElementById:id=>[root,...walk(root)].find(n=>n.id===id)||null,
        querySelectorAll:s=>[root,...walk(root)].filter(n=>matches(n,s)),querySelector(s){return this.querySelectorAll(s)[0]||null;},
        getElementsByClassName:c=>[root,...walk(root)].filter(n=>n.classList.contains(c)),
        createElement:tag=>{const n=new Element(String(tag),next--);tick('create',n.ref,{tag:String(tag)});return n;},createTextNode:v=>String(v),
        addEventListener(t,f,opt){on(this,t,f,opt);},removeEventListener(t,f){off(this,t,f);}
      };
      window={document,appState,localStorage:storage,setTimeout:self.setTimeout.bind(self),clearTimeout:self.clearTimeout.bind(self),setInterval:self.setInterval.bind(self),clearInterval:self.clearInterval.bind(self),
        requestAnimationFrame:fn=>later(()=>fn(performance.now()),16),cancelAnimationFrame:self.clearTimeout.bind(self),
        addEventListener(t,f,opt){on(this,t,f,opt);},removeEventListener(t,f){off(this,t,f);}};
      window.window=window;window.self=window;builtinWindowKeys=new Set(Object.keys(window));
      program.call(window,document,window,storage,appState,window.requestAnimationFrame,window.cancelAnimationFrame);
      document.readyState='complete';fire(document,eventOf('DOMContentLoaded',document));fire(window,eventOf('DOMContentLoaded',document));fire(window,eventOf('load',window));
      later(()=>emit({op:'ready'}),0);
    }catch(error){fail(error);}
  });
}
