// Preserve the author's displayed precision. Numeric acceptance is opt-in via an
// explicit check or an example with ordered numeric inputs and labeled outputs.
const numberToken = String.raw`[+-]?\d{1,16}(?:\.\d{1,10})?`;
const validNumber = new RegExp('^' + numberToken + '$');
const separator = String.raw`\s*[、，,]\s*`;
const money = '(' + numberToken + ')' + String.raw`\s*(?:元)?`;
const examplePattern = new RegExp(
  String.raw`(?:例如|比如)\s*[：:]?\s*` + money + separator +
  '(' + numberToken + ')' + String.raw`\s*(?:[%％])?` + separator +
  String.raw`(\d{1,16})\s*(?:人|位)?\s*[、，,：:]\s*` +
  String.raw`(?:应(?:该)?显示|显示|结果为)?\s*[：:]?\s*[「『“"]?\s*人均(?:金额)?\s*(?:为|[：:])?\s*` + money +
  '(?:' + separator + String.raw`全桌合计\s*(?:为|[：:])?\s*` + money + ')?' +
  String.raw`\s*[」』”"]?\s*$`, 'u'
);

function explicitCase(raw){
  const sides=raw.trim().split(/→|=>|->/u);
  const values=side=>side.trim().split(/[,，、\s]+/u).filter(Boolean);
  const inputs=values(sides[0]),expected=values(sides[1]||'');
  if(sides.length!==2 || !inputs.length || inputs.length>6 || !expected.length || expected.length>6 ||
     ![...inputs,...expected].every(n=>validNumber.test(n)))
    throw new Error('验算示例格式为「验算：90,20,3 → 36.00」，两侧各支持 1–6 个数值。');
  return {inputs,expected};
}

export function readAcceptanceCases(prompt){
  const explicit=[],examples=[];
  for(const line of prompt.split(/[\n；;。！!？?]|\.(?=\s|$)/u)){
    const marker=/(?:验算|\bcheck)\s*[：:]/iu.exec(line);
    if(marker){explicit.push(explicitCase(line.slice(marker.index+marker[0].length)));continue;}
    const match=examplePattern.exec(line);
    if(match){
      const [,bill,tip,people,perPerson,total]=match;
      examples.push({inputs:[bill,tip,people],expected:total?[perPerson,total]:[perPerson]});
    }
  }
  const checks=[],byInput=new Map();
  for(const item of explicit){
    const key=item.inputs.map(Number).join(',');
    const existing=byInput.get(key);
    if(existing){
      if(existing.expected.join(',')!==item.expected.join(','))throw new Error('同一组输入的显式验算结果不一致。');
      continue;
    }
    if(checks.length===3)throw new Error('每次生成最多支持三组验算。');
    checks.push(item);byInput.set(key,item);
  }
  // Two different expected lists for the same inferred input are ambiguous.
  // An explicit check above is authoritative; otherwise omit that input.
  const inferred=new Map();
  for(const item of examples){
    const key=item.inputs.map(Number).join(',');
    if(byInput.has(key))continue;
    if(!inferred.has(key))inferred.set(key,item);
    else if(inferred.get(key)?.expected.join(',')!==item.expected.join(','))inferred.set(key,null);
  }
  for(const item of inferred.values()){
    if(checks.length===3)break;
    if(item)checks.push(item);
  }
  return checks;
}

// Keep model inference separate from execution. Publish only a version that passed the preview check.
export async function buildModelVersion({prompt,previous,records,signal,generate,normalizeHtml,check,report,engine}) {
  let source=previous?.html || '', repairNote='';
  for(let attempt=0;attempt<2;attempt++){
    signal.throwIfAborted();
    let candidate;
    try {
      candidate=await generate({prompt,previousHtml:source,signal,onProgress:report,repairNote});
    }catch(error){
      signal.throwIfAborted();
      if(error?.code!=='INCOMPLETE_HTML')throw error;
      if(attempt)throw new Error('模型修正后仍未输出完整 HTML。');
      repairNote='Return a complete HTML document, including <!doctype html> and the closing </html>. Keep the existing page and implement the original request.';
      report({phase:'repair',progress:null,text:'模型返回了不完整的网页，正在基于原需求和已有源码重试…'});
      continue;
    }
    signal.throwIfAborted();
    try {
      const html=normalizeHtml(candidate);
      source=html;
      const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu)];
      if(scripts.some(([,attrs])=>/\bsrc\s*=/iu.test(attrs)) &&
        !scripts.some(([,attrs,body])=>!(/\bsrc\s*=/iu.test(attrs))&&body.trim())){
        throw new Error('页面的脚本来自外部文件，导出后无法运行。请把交互代码内联到 HTML 的 script 标签里。');
      }
      if(previous?.html===html) throw new Error('源码与上一版本相同');
      const titleMatch=/<title\b[^>]*>([^<]{1,160})<\/title>/iu.exec(html) || /<h1\b[^>]*>([^<]{1,160})<\/h1>/iu.exec(html);
      const title=(titleMatch?.[1]?.trim() || previous?.title || prompt).slice(0,60);
      const spec={kind:'generated',title,html};
      report({phase:'verify',progress:null,text:attempt?'重新运行修正后的网页…':'正在运行生成的网页…'});
      await check(spec,records,signal);
      signal.throwIfAborted();
      return {spec,engine,verified:true,steps:['模型根据本轮需求生成 HTML、CSS 和 JavaScript',...(attempt?['运行检查发现问题，模型已根据错误报告修正源码']:[]),'已在隔离预览中启动']};
    } catch(error){
      signal.throwIfAborted();
      if(attempt) throw new Error('模型修正后仍未通过运行检查：'+error.message);
      repairNote=String(error.message || error).slice(0,360);
      report({phase:'repair',progress:null,text:'首次运行未通过，已把错误发回本机模型修正…'});
    }
  }
}
