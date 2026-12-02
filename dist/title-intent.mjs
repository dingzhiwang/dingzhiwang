import {isRetryFeedback} from './task-priority.mjs';

const noun=String.raw`(?:标题|標題|名称|名字|游戏名|应用名)`;
const object=String.raw`(?:(?:这个|当前|现在的|我的|整个|该)?(?:游戏|应用|网页|页面|项目|网站|工具|看板|清单|小程序|app)?的?)`;
const subject=String.raw`(?:把|将)?\s*${object}\s*${noun}`;
const change=String.raw`(?:修改|更改|改|换|设(?:置)?|调(?:整)?|变)`;
const destination=String.raw`(?:为|成|到|作|做|叫(?:作|做)?)`;
const englishObject=String.raw`(?:(?:the|this|my|current|our)\s+)?(?:(?:game|app|application|page|project|site|board|list)(?:['’]s)?\s+)?(?:title|name)`;
const englishRef=String.raw`(?:${englishObject}|it|(?:the|this|my)\s+(?:game|app|application|page|project|site|board|list))`;
// From/to is handled before the shorter destination forms. An old quoted title
// may contain commas and words such as "to" without introducing a new request.
const quotedOld=String.raw`(?:「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'|《[^》]*》)`;
const old=String.raw`(?:${quotedOld}|[^，,。；;!！?？\n]{1,100}?)`;
const leads=[
  String.raw`${subject}\s*从\s*${old}\s*${change}(?:成|为|到)\s*`,
  String.raw`${subject}\s*(?:给我|帮我|就|只)?\s*(?:${change}${destination}|叫(?:作|做)?|[：:])\s*`,
  String.raw`(?:修改|更改|改个|改一下|改下|改|换个|换|设置|调整)\s*(?:一下|这个)?\s*${object}\s*${noun}\s*(?:，\s*)?(?:叫(?:作|做)?|(?:改|设)?[为成到]|[：:])\s*`,
  String.raw`(?:改名|更名|重命名|命名|取名|起名)(?:称)?(?:为|成|叫(?:作|做)?|作|做|[：:])\s*`,
  String.raw`\b(?:change|set|update|rename|switch|retitle)\s+(?:only\s+|just\s+)?${englishRef}\s+from\s+${old}\s+to\s+`,
  String.raw`\b(?:change|set|update|rename|switch|retitle)\s+(?:only\s+|just\s+)?${englishRef}\s+(?:to|as)\s+`,
  String.raw`\b(?:rename|retitle)\s+(?:to\s+)?(?=["“「‘'])`,
  String.raw`\b(?:call|name)\s+(?:it|this (?:app|game|project)|${englishObject})\s+`
].map(source=>new RegExp(source,'giu'));

const quoteEnds=new Map([['「','」'],['『','』'],['《','》'],['“','”'],['‘','’'],['"','"'],["'","'"],['\x60','\x60']]);
const separator=/[，,。；;！!?？\n]|\.(?=\s|$)|\s+(?:and|then|but|while|with)\s+(?=(?:please\s+)?(?:add|remove|keep|preserve|set|switch|change|enable|disable|hide|show|make|use|fix|update|turn|leave|create|build|without|dark|light|nothing else)\b)|(?:并且|并|同时|然后|顺便|再|且|但是|但)(?=(?:把|将|给|加|增加|添加|改|换|调|重|修|保留|保持|不|移除|删除|开启|关闭|去掉|设置|显示|隐藏|支持|切换|使用|实现|扩展|更新|设|打开|启用|禁用))/iu;
const outerPunctuation=/^[\s，,。；;！!?？.、：:]+|[\s，,。；;！!?？.、：:]+$/gu;
const softPrefix=/^(?:(?:我只想|我只需要|我只让你|我想|请|麻烦|帮我|请你|只要|只需|只想|只用|仅仅|仅需|只|仅|就|先|一下|其他的不动)|(?:please help me|i just want to|i want to|i would like to|i[’']d like to|please|just|only|simply|can you|could you)\b|\s)+/iu;
const keepOnly=/^(?:(?:请|其余|其他|其它|别的|剩下的|已有|现有|原有|原本|所有|全部|游戏|应用|功能|代码|交互|逻辑|规则|玩法|操作|任务|勾选|完成|棋局|记录|计分|得分|历史|按钮|界面|控件|输入|布局|配色|主题|内容|样式|状态|数据|和|与|及|任何|东西|照旧|原样|不变|保留|保持|不动|不改|别动|别改|不需要动|不要改动|不要动|不要改|都|的|一切|不做任何改动)|[\s，,、。；;！!?？.])*$/u;
const giveObject=/^(?:给|为)(?:(?:这个|当前|该|我的)?(?:游戏|应用|网页|页面|项目|网站|工具|app))$/iu;
const keepEnglish=/^(?:(?:please\s+)?(?:do not|don't|don’t)\s+(?:change|touch|alter)\s+anything else|(?:keep|leave|preserve)\s+(?:all\s+)?(?:everything else|the rest|other (?:features|functionality)|existing (?:functionality|behavior|behaviour|features))(?:\s+(?:unchanged|as is|alone|intact))?|(?:and\s+)?nothing else)$/iu;
const missingTarget='请写出新的应用标题，例如“只把标题改为「周末挑战」”。';
const noTarget=/^(?:(?:把|将)\s*)?(?:(?:当前|这个|该)?(?:游戏|应用|页面|项目|网页|网站|工具|app)(?:的)?\s*)?(?:标题|標題|名称|名字)\s*(?:改|修改|更改|换|调整)(?:一下|一改|改|了)?$|^(?:只|仅)?(?:改个?|改一下|修改|更改|换个?|调整|设置)\s*(?:(?:这个|当前)?(?:游戏|应用|页面|项目|网页|网站|工具|app)(?:的)?)?\s*(?:标题|標題|名称|名字)(?:就好|即可|而已)?$|^(?:改名|更名|重命名)$|^(?:change|update|set|rename|retitle)\s+(?:(?:the|this|my|only|just)\s+)*(?:(?:game|app|project|page)(?:['’]s)?\s+)?(?:title|name|it)$/iu;
function cleanup(value){return value.replace(outerPunctuation,'').trim();}
function prefix(value){
  const clean=cleanup(value).replace(softPrefix,'').trim();
  return giveObject.test(clean)?'':clean;
}
function isOnly(remainder){
  let clause=prefix(remainder).replace(/^(?:并(?:且)?|同时|然后|顺便|and\b|but\b|while\b)\s*/iu,'');
  clause=cleanup(clause.replace(/^[（(]([\s\S]*)[）)]$/u,'$1'));
  return !clause || (/保留|保持|不动|不改|不变|照旧|别动|别改|不要|不做/u.test(clause) && keepOnly.test(clause)) || keepEnglish.test(clause);
}
function failedTarget(request,rest,message=missingTarget){
  return {title:null,auto:false,only:isOnly(rest),rest,request,inherited:false,message};
}

export function readTitleIntent(value){
  if(typeof value!=='string' || !value.trim())return null;
  const request=value.trim();
  const matches=leads.flatMap(pattern=>[...request.matchAll(pattern)]).sort((a,b)=>a.index-b.index || b[0].length-a[0].length);
  for(const match of matches){
    const before=request.slice(0,match.index);
    let closingQuote;
    for(let i=0;i<before.length;i++){
      const ch=before[i];
      if(closingQuote){if(ch===closingQuote)closingQuote=null;continue;}
      if((ch==="'" || ch==='’') && /[a-z]/iu.test(before[i-1]||'') && /[a-z]/iu.test(before[i+1]||''))continue;
      closingQuote=quoteEnds.get(ch);
    }
    if(closingQuote)continue;
    if(/(?:不要|别|无需|不用|不用再|不必|不需要|不(?:要|用)再|do not|don't|don’t|never)\s*$/iu.test(before))continue;
    if(/(?:按钮|字段|卡片|文章|任务|行|列|输入框)(?:的)?\s*$/u.test(before))continue;
    const tail=request.slice(match.index+match[0].length).trimStart().replace(/^[:：]\s*/u,'');
    const end=quoteEnds.get(tail[0]);
    let title,consumed;
    if(end){
      const closing=tail.indexOf(end,1);
      if(closing<0)return failedTarget(request,cleanup(before),'请补齐新标题的引号，或直接写出完整标题。');
      title=tail.slice(1,closing).trim();consumed=closing+1;
    }else{
      const stop=separator.exec(tail)?.index??tail.length;
      title=tail.slice(0,stop).trim();consumed=stop;
    }
    const rest=[prefix(before),cleanup(tail.slice(consumed))].filter(Boolean).join('，');
    if(!title || /^[.…。]+$/u.test(title))return failedTarget(request,rest);
    if([...title].length>60 || /[\u0000-\u001f\u007f]/u.test(title))
      return failedTarget(request,rest,'请提供 1 至 60 个字符的单行应用标题。');
    return {title,auto:false,only:isOnly(rest),rest,request,inherited:false};
  }
  const clauses=request.split(/[，,。；;！!?？\n]|(?:然后|同时|并且|并(?=把|将|再|改|加|开|关|保持|保留|修))|\s+and\s+(?=add|set|enable|disable|change|keep|leave)/iu);
  const open=clauses.findIndex(clause=>{
    const phrase=prefix(clause).replace(/^(?:给|为)(?:这个|该|我的)?(?:游戏|应用|页面|项目|工具)\s*/u,'');
    return noTarget.test(phrase) || /^(?:改|换|取|起)(?:个|一下|一个)?(?:新的?)?(?:游戏名|应用名|项目名|标题|名字)(?:吧|即可|就好)?$/u.test(phrase) ||
      /^(?:rename|retitle) (?:this|the|my) (?:game|app|project|page)$|^give (?:this|the|my) (?:game|app|project|page) a new (?:name|title)$/iu.test(phrase);
  });
  if(open>=0){
    const rest=clauses.filter((c,i)=>i!==open && cleanup(c)).map(cleanup).join('，');
    return {title:null,auto:true,only:isOnly(rest),rest,request,inherited:false};
  }
  return null;
}

function genericRetry(value){
  if(isRetryFeedback(value))return true;
  // A title-specific complaint is still a retry if removing the title reference
  // leaves nothing but a generic failure, not another feature request.
  const withoutTitle=value.replace(/(?:游戏|应用|页面)?(?:的)?(?:标题|名称|名字)/gu,'');
  if(withoutTitle!==value && isRetryFeedback(withoutTitle))return true;
  const text=withoutTitle.trim().toLowerCase().replace(/[，,。；;！!?？.]/gu,' ').replace(/\s+/gu,' ').trim();
  if(/^(?:(?:请你?|帮我|麻烦|还是|又|仍然|依然|一直|刚才|之前|上轮|上次|这次|这项|本次|该次|的|修改|改动|更改|现在|显示|提示|同一个|一样的|这个|那个|同样的|报错了?|错误|失败了?|(?:没(?:有)?|未)(?:修改|改)(?:好|成)?|没有变化|了|修复|修一下|改好|重试|再试一次|重新试试|解决|一下|吧|仍|再|还|又)\s*)+$/u.test(text) && /报错|错误|失败|修复|重试|再试|没(?:有)?改|未改|没有变化/u.test(text))return true;
  return /^(?:it(?:'s| is)?\s+)?(?:still (?:getting (?:an? )?|showing (?:an? )?|has an? |throws an? )?(?:error|errors|failing|broken|not working)|(?:the )?same error(?: again)?|it failed again)(?:\s+(?:please\s+)?(?:fix(?: it| this)?|retry|try again))?$/iu.test(text);
}
const failedBuild=/^(?:本轮未生成新版本|生成失败|构建失败|build failed|generation failed)(?:$|[\s，,。.!：:])/iu;
// Only an explicit failed build can make an earlier user request pending.
// Every other assistant result (success, restore, cancellation or unknown) is a boundary.
function lastFailedTitle(history){
  let failure=false,open=null;
  for(let i=history.length-1;i>=0;i--){
    const m=history[i];
    if(!m || typeof m.text!=='string')continue;
    if(m.role==='assistant'){
      if(!failedBuild.test(m.text.trim()))return open;
      failure=true;
    }else if(m.role==='user'){
      if(!failure)return open;
      const earlier=readTitleIntent(m.text);
      if(earlier?.title || (earlier && !earlier.auto))return earlier;
      if(earlier?.auto){open??=earlier;failure=false;continue;}
      if(!genericRetry(m.text))return open;
      failure=false;
    }
  }
  return open;
}

export function titleIntentForTurn(text,history=[]){
  const direct=readTitleIntent(text);
  if(direct && (!direct.auto || !direct.only))return direct;
  if(typeof text!=='string' || (!direct && !genericRetry(text)) || !Array.isArray(history))return direct;
  const previous=lastFailedTitle(history);
  if(direct){
    return previous?.title ? {...direct,title:previous.title,auto:false,inherited:true} : direct;
  }
  return previous ? {...previous,inherited:true} : null;
}

// A report supplies a candidate for inspecting the live heading. It alone
// cannot establish that the previous change failed or authorize a new version.
export function lastReportedTitle(text,history=[]){
  if(typeof text!=='string' || !genericRetry(text) || !Array.isArray(history))return null;
  for(let i=history.length-1;i>0;i-=2){
    const response=history[i],message=history[i-1];
    if(response?.role!=='assistant' || message?.role!=='user' || typeof response.text!=='string' || typeof message.text!=='string')return null;
    const report=response.text.trim();
    const sameVersion=/^(?:沿用当前版本|本轮没有代码改动|当前版本(?:已满足|已经使用|已是)|(?:与|和)当前版本(?:相同|一致))/u;
    const same= sameVersion.test(report) || (failedBuild.test(report) && response.steps?.some?.(s=>typeof s==='string' && sameVersion.test(s)));
    const rename=readTitleIntent(message.text);
    const confirmed=/^(?:已生成(?:\s|$)|当前标题已经是)/u.test(report);
    if(confirmed && (rename?.only || genericRetry(message.text)) && typeof response.editedTitle==='string'){
      const target=response.editedTitle.trim();
      if(target && [...target].length<=60 && !/[\u0000-\u001f\u007f]/u.test(target))return target;
    }
    if(/^已生成(?:\s|$)/u.test(report) || same)return rename?.only && rename.title ? rename.title : null;
    if(!failedBuild.test(report) || rename || !genericRetry(message.text))return null;
  }
  return null;
}

export function suggestAppTitle(previousSpec={}){
  const current=typeof previousSpec?.title==='string'?previousSpec.title.trim().replace(/[\u0000-\u001f\u007f]/gu,' ').replace(/\s+/gu,' '):'';
  const english=/[a-z]/iu.test(current) && !/[\u3400-\u9fff]/u.test(current);
  const raw=typeof previousSpec?.html==='string'?previousSpec.html:'';
  const heading=raw.match(/<h1\b[^>]*>\s*([^<]{1,100})</iu)?.[1] || '';
  const documentTitle=raw.match(/<title\b[^>]*>([^<]{1,100})</iu)?.[1] || '';
  const known=previousSpec?.component?.kind || previousSpec?.behavior || previousSpec?.kind;
  const names=(zh,en)=>english?en:zh;
  let choices;
  const legacy=known==='generated' || !known;
  const gameTitle=[current,heading,documentTitle].some(text=>/(?:\b2048\b|二零四八)/u.test(text) && !/2048\s*(?:年|元|字节|bytes?)/iu.test(text));
  const gameMarkup=raw.includes('2048') && /(?:ArrowLeft|ArrowRight)/u.test(raw) && /(?:tile|合并|棋盘)/iu.test(raw);
  if(known==='2048' || (legacy && (gameTitle || gameMarkup))){
    choices=names(['方块合并 2048','2048 挑战'],['2048 Tile Challenge','2048 Merge']);
  }else if(known==='tasks' || (legacy && /(?:待办|任务清单|to-?do|task list)/iu.test(current+' '+heading))){
    choices=names(['今日待办','行动清单'],['Daily Tasks','Action List']);
  }else if(known==='board'){
    choices=names(['项目进度板','任务进度看板'],['Project Board','Team Tasks']);
  }else if(known==='reading'){
    choices=names(['我的阅读手记','随身书架'],['Reading Journal','My Bookshelf']);
  }else if(known==='ledger'){
    choices=names(['日常收支簿','随身账本'],['Daily Ledger','Expense Journal']);
  }else{
    const suffixes=names([' · 新版',' · 日常版'],[' II',' Next']);
    const base=(current || '我的应用').replace(/(?: · (?:新版|日常版)| II| Next)$/u,'') || current;
    choices=suffixes.map(suffix=>base.slice(0,60-suffix.length).replace(/[\uD800-\uDBFF]$/u,'')+suffix);
  }
  return choices.find(name=>name.toLocaleLowerCase()!==current.toLocaleLowerCase());
}
