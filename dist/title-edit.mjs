const voidTags=new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const rawTags=new Set('title script style textarea xmp iframe noembed noframes noscript'.split(' '));
const inertTags=new Set('template svg math textarea style noscript iframe xmp noembed noframes'.split(' '));
const titleVariable=/^(?:APP_TITLE|GAME_TITLE|PAGE_TITLE|appTitle|gameTitle|pageTitle)$/u;
const titleId=/^(?:(?:app|game|page|main)[-_]?)?title$/iu;
const escapeText=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const scriptString=value=>JSON.stringify(value).replace(/[<>&\u2028\u2029]/gu,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
const unclear=()=>new Error('当前源码动态生成或组合了应用标题，无法单独改名并确认保留原功能。');

function endOfTag(html,start) {
  let quote='';
  for(let i=start;i<html.length;i++){
    const ch=html[i];
    if(quote){if(ch===quote)quote='';}
    else if(ch==='"'||ch==="'")quote=ch;
    else if(ch==='>')return i+1;
  }
  throw unclear();
}

// Retain source offsets so comments, formatting, entities, scripts, and form
// elements survive a rename. Raw HTML elements never contribute fake headings.
function markup(html) {
  const root={name:'',children:[],start:0,open:0},stack=[root],elements=[];
  let at=0;
  while(at<html.length){
    const parent=stack.at(-1);
    if(html[at]!=='<'){
      let end=html.indexOf('<',at);if(end<0)end=html.length;
      parent.children.push({start:at,end});at=end;continue;
    }
    if(html.startsWith('<!--',at)){
      const end=html.indexOf('-->',at+4);at=end<0?html.length:end+3;continue;
    }
    const tag=/^<(\/?)([A-Za-z][\w:-]*)(?=[\s/>])/u.exec(html.slice(at,at+160));
    if(!tag){
      if(/^<[!?]/u.test(html.slice(at,at+2)))at=endOfTag(html,at+2);
      else at++;
      continue;
    }
    const name=tag[2].toLowerCase(),end=endOfTag(html,at+tag[0].length);
    if(tag[1]){
      const idx=stack.findLastIndex(el=>el.name===name);
      if(idx>0){stack[idx].close=at;stack[idx].end=end;stack.length=idx;}
      at=end;continue;
    }
    const attrs={};
    const attrText=html.slice(at+tag[0].length,end-1);
    for(const item of attrText.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu)){
      const key=item[1].toLowerCase();
      if(!Object.hasOwn(attrs,key))Object.defineProperty(attrs,key,{value:item[2]??item[3]??item[4]??'',enumerable:true});
    }
    const el={name,attrs,start:at,open:end,children:[],inert:parent.inert||inertTags.has(parent.name),hidden:parent.hidden||Object.hasOwn(attrs,'hidden')||attrs['aria-hidden']==='true'};
    elements.push(el);parent.children.push(el);at=end;
    if(rawTags.has(name)){
      const close=new RegExp('</'+name+'(?=[\\s/>])[^>]*>','igu');close.lastIndex=end;
      const match=close.exec(html);
      el.closed=Boolean(match);el.close=match?.index??html.length;el.end=match?close.lastIndex:html.length;
      el.children.push({start:end,end:el.close});at=el.end;
    }else if(!voidTags.has(name))stack.push(el);
  }
  return elements.filter(el=>!el.inert);
}

function decoded(text) {
  if(typeof document!=='undefined'&&text.includes('&')){
    const decoder=document.createElement('textarea');
    decoder.innerHTML=text.replaceAll('<','&lt;');
    return decoder.value.trim();
  }
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-f]+);/giu,token=>{
    const entity=token.slice(1,-1).toLowerCase();
    if(entity[0]!=='#')return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[entity];
    const point=entity[1]==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1));
    return point>0&&point<=0x10ffff?String.fromCodePoint(point):token;
  }).trim();
}

function textLabels(el,html) {
  if(!el.name)return decoded(html.slice(el.start,el.end))?[el]:[];
  if(/^(?:button|input|select|script|style|svg|template)$/u.test(el.name)||
     Object.hasOwn(el.attrs,'hidden')||el.attrs['aria-hidden']==='true')return [];
  return el.children.flatMap(child=>textLabels(child,html));
}

function jsTokens(source) {
  // Only simple literal assignments are editable. Strings, comments, regular
  // expressions and template text are opaque to identifier matching.
  const tokens=[];
  function scan(start,interpolation=false) {
    let i=start,depth=0,prior='';
    function quoted(quote) {
      i++;
      while(i<source.length){
        const ch=source[i++];
        if(ch==='\\'){i++;continue;}
        if(ch===quote)return;
        if(quote==='\x60'&&ch==='$'&&source[i]==='{')i=scan(i+1,true);
      }
      throw unclear();
    }
    function regexp() {
      let end=i+1,inClass=false;
      for(;end<source.length;end++){
        const ch=source[end];
        if(ch==='\n'||ch==='\r')break;
        if(ch==='\\'){end++;continue;}
        if(ch==='[')inClass=true;
        else if(ch===']')inClass=false;
        else if(ch==='/'&&!inClass){
          do{end++;}while(/[a-z]/iu.test(source[end]||' '));return end;
        }
      }
      return i+1;
    }
    while(i<source.length){
      const from=i,ch=source[i];
      if(/\s/u.test(ch)){i++;continue;}
      if(source.startsWith('//',i)){const next=source.indexOf('\n',i+2);i=next<0?source.length:next+1;continue;}
      if(source.startsWith('/*',i)){const next=source.indexOf('*/',i+2);i=next<0?source.length:next+2;continue;}
      let kind='punct';
      if(ch==='"'||ch==="'"||ch==='\x60'){quoted(ch);kind='string';}
      else if(ch==='/'&&(!prior||/^(?:[\[({=:,;!?&|)}]|return|throw|case|yield|=>)$/u.test(prior))){
        i=regexp();kind='opaque';
      }else if(/[a-zA-Z_$0-9]/u.test(ch)){
        do{i++;}while(/[a-zA-Z_$0-9]/u.test(source[i]||' '));kind='word';
      }else{
        i++;
        if(ch==='{')depth++;
      }
      const value=source.slice(from,i);
      if(ch==='}'&&kind==='punct'){if(interpolation&&!depth)return i;depth--;}
      if(!interpolation)tokens.push({kind,value,start:from,end:i});
      prior=value;
    }
    if(interpolation)throw unclear();
    return i;
  }
  scan(0);
  return tokens;
}

function titleScriptEdits(source,offset,headingId,title) {
  if(!/(?:title|heading|h1|textContent|innerText)/iu.test(source))return [];
  const tokens=jsTokens(source),edits=new Set(),definitions=new Map(),domNames=new Set(),titleUses=new Map();
  const value=i=>tokens[i]?.value;
  const literal=i=>tokens[i]?.kind==='string'&&!value(i).includes('${');
  const simple=i=>literal(i)&&(i+1===tokens.length||/^[;,})]$/u.test(value(i+1))||
    /[\r\n]/u.test(source.slice(tokens[i].end,tokens[i+1].start))&&!/^[+?.[(]/u.test(value(i+1)));
  function selectorEnd(i){
    if(value(i)!=='document'||value(i+1)!=='.'||value(i+3)!=='('||!literal(i+4)||value(i+5)!==')')return null;
    const selector=value(i+4).slice(1,-1),id=selector.replace(/^#/u,'');
    const knownId=(headingId&&id===headingId)||titleId.test(id);
    if(value(i+2)==='getElementById'&&knownId)return i+6;
    if(value(i+2)==='querySelector'&&(selector==='h1'||selector.startsWith('#')&&knownId))return i+6;
    return null;
  }
  for(let i=0;i<tokens.length;i++){
    if(!['const','let','var'].includes(value(i))||value(i+2)!=='=')continue;
    if(simple(i+3)){
      const name=value(i+1);
      definitions.set(name,definitions.has(name)?null:i+3);
    }
    if(selectorEnd(i+3)!==null)domNames.add(value(i+1));
  }
  for(let i=0;i<tokens.length;i++){
    let rhs=null;
    if(value(i)==='document'&&value(i+1)==='.'&&value(i+2)==='title'&&value(i+3)==='=')rhs=i+4;
    const end=selectorEnd(i)??(domNames.has(value(i))?i+1:null);
    if(end!==null&&value(end)==='.'&&['textContent','innerText','innerHTML','outerHTML'].includes(value(end+1))&&value(end+2)==='=')rhs=end+3;
    if(rhs===null||value(rhs)==='=')continue;
    if(['innerHTML','outerHTML'].includes(value(rhs-2)))throw unclear();
    if(simple(rhs)){edits.add(rhs);continue;}
    if(definitions.get(value(rhs))!=null&&(/^[;})]$/u.test(value(rhs+1))||rhs+1===tokens.length)){
      // A general-purpose label may also name a button, record or storage key.
      // Only substitute its use on the heading, leaving other callers intact.
      const name=value(rhs);
      if(titleVariable.test(name)){
        const uses=titleUses.get(name)??new Set();
        uses.add(rhs);titleUses.set(name,uses);
      }else edits.add(rhs);
      continue;
    }
    if(value(rhs)==='document'&&value(rhs+1)==='.'&&value(rhs+2)==='title'&&[';',')','}',undefined].includes(value(rhs+3)))continue;
    throw unclear();
  }
  for(const [name,uses] of titleUses){
    const definition=definitions.get(name);
    const shared=tokens.some((token,index)=>token.value===name&&index!==definition-2&&!uses.has(index));
    if(shared){
      for(const use of uses)edits.add(use);
    }else edits.add(definition);
  }
  return [...edits].map(i=>({start:offset+tokens[i].start,end:offset+tokens[i].end,text:scriptString(title)}));
}

export function limitAppTitle(value,fallback='') {
  return typeof value==='string'&&value.trim()?[...value.trim()].slice(0,60).join(''):fallback;
}

export function readAppTitle(html) {
  if(typeof html!=='string')return '';
  try {
    const title=markup(html).find(el=>el.name==='title');
    return title?decoded(html.slice(title.open,title.close)):'';
  } catch {return '';}
}

export function renameAppTitle(previous,title) {
  if(!previous||typeof previous!=='object')throw new Error('需要已有应用才能改名。');
  if(typeof title!=='string'||!title.trim()||[...title.trim()].length>60||/[\u0000-\u001f\u007f]/u.test(title))throw new Error('标题需要 1 到 60 个可显示字符。');
  title=title.trim();
  const next={...previous,title};
  if(previous.kind!=='generated')return next;
  const html=previous.html;
  if(typeof html!=='string'||!html.trim())throw unclear();
  const elements=markup(html), docTitle=elements.find(el=>el.name==='title');
  const oldNames=new Set([previous.title,docTitle&&decoded(html.slice(docTitle.open,docTitle.close))].filter(Boolean));
  const headings=elements.filter(el=>el.name==='h1'&&!el.hidden);
  const explicit=elements.find(el=>!el.hidden&&(/^(?:div|span|p|h2|h3)$/u.test(el.name)&&titleId.test(el.attrs.id||'')||el.attrs.role==='heading'&&el.attrs['aria-level']==='1'));
  const labels=el=>textLabels(el,html);
  const matches=el=>labels(el).some(leaf=>oldNames.has(decoded(html.slice(leaf.start,leaf.end))));
  const heading=headings.find(matches)??explicit??headings[0]??elements.find(el=>el.name==='h2'&&!el.hidden&&matches(el));
  const head=elements.find(el=>el.name==='head'),body=elements.find(el=>el.name==='body');
  const root=elements.find(el=>el.name==='html');
  const first=elements[0]?.start??0;
  const escaped=escapeText(title),edits=[];
  function add(start,end,text){edits.push({start,end,text});}
  if(docTitle&&!docTitle.closed)throw unclear();
  if(docTitle)add(docTitle.open,docTitle.close,escaped);
  else if(head)add(head.open,head.open,'<title>'+escaped+'</title>');
  else if(root)add(root.open,root.open,'<head><title>'+escaped+'</title></head>');
  else add(first,first,'<title>'+escaped+'</title>');
  if(heading){
    const leaves=labels(heading);
    const leaf=leaves.find(part=>oldNames.has(decoded(html.slice(part.start,part.end))))??(leaves.length===1?leaves[0]:null);
    if(leaf){
      const prior=html.slice(leaf.start,leaf.end);
      add(leaf.start,leaf.end,prior.match(/^\s*/u)[0]+escaped+prior.match(/\s*$/u)[0]);
    }else if(!leaves.length)add(heading.open,heading.open,escaped);
    else throw unclear();
  }else{
    const at=body?.open??head?.end??root?.open??first;
    add(at,at,'<h1>'+escaped+'</h1>');
  }
  for(const script of elements.filter(el=>el.name==='script'&&!el.attrs.src&&(!el.attrs.type||/^(?:module|(?:text|application)\/javascript)$/iu.test(el.attrs.type)))){
    edits.push(...titleScriptEdits(html.slice(script.open,script.close),script.open,heading?.attrs.id,title));
  }
  let result='',cursor=0;
  for(const edit of edits.sort((a,b)=>a.start-b.start)){
    result+=html.slice(cursor,edit.start)+edit.text;cursor=edit.end;
  }
  next.html=result+html.slice(cursor);
  if(previous.component)next.component={...previous.component,config:{...previous.component.config,title}};
  return next;
}
