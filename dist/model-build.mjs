// Optional numeric acceptance cases from the visitor. Preserve output precision so the
// displayed values are checked exactly. Plain-language requests still get a startup check.
export function readAcceptanceCases(prompt){
  const checks=[];
  for(const line of prompt.split(/[\n；;]/u)){
    const marker=/(?:验算|\bcheck)\s*[：:]/iu.exec(line);
    if(!marker)continue;
    const raw=line.slice(marker.index+marker[0].length).trim().replace(/[。.！!]$/u,'');
    const sides=raw.split(/→|=>|->/u);
    const values=side=>side.trim().split(/[,，、\s]+/u).filter(Boolean);
    const inputs=values(sides[0]),expected=values(sides[1] || '');
    if(sides.length!==2 || !inputs.length || inputs.length>6 || !expected.length || expected.length>6 ||
      ![...inputs,...expected].every(n=>/^[+-]?\d{1,16}(?:\.\d{1,10})?$/.test(n)))
      throw new Error('验算示例格式为「验算：90,20,3 → 36.00」，两侧各支持 1–6 个数值。');
    if(checks.length===3)throw new Error('每次生成最多支持三组验算。');
    checks.push({inputs,expected});
  }
  return checks;
}

// Keep model inference separate from execution. Publish only a version that passed the preview check.
export async function buildModelVersion({prompt,previous,records,signal,generate,normalizeHtml,check,report,engine}) {
  let candidate='', repairNote='';
  for(let attempt=0;attempt<2;attempt++){
    signal.throwIfAborted();
    candidate=await generate({prompt,previousHtml:attempt?candidate:previous?.html || '',signal,onProgress:report,repairNote});
    signal.throwIfAborted();
    try {
      const html=normalizeHtml(candidate);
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
