import {limitAppTitle} from './title-edit.mjs';
import {create2048Html} from './game-2048.mjs';
import {renderTaskApp} from './task-app.mjs';
import {parseTitle,findAccent} from './planner.mjs';
import {readPriorityRequest,isRetryFeedback} from './task-priority.mjs';

const gameRequest=/(?:\b2048\b|二零四八)/iu;
const taskRequest=/(?:待办|待辦|todo\b|to-do\b|任务(?:清单|列表|应用|管理|工具|\s*app)|task\s*(?:list|app|manager|tracker)|(?:勾选|完成|删除).{0,6}任务)/iu;
const boardRequest=/看板|kanban|按阶段|拖拽换列|自定义字段|字段(?:有|包括)/iu;
export const repairRequest=/修(?:复|好|正)|重试|失败|重[新做写]|再试|不(?:对|能|正确|工作|好用)|(?:不能|无法)|有(?:问题|误)|坏了|全[是为]零|\b(?:fix|repair|broken|retry|incorrect|bug)\b/iu;

function namedComponent(text){
  if(gameRequest.test(text) && !/2048\s*(?:年|元|字节|字数|bytes?|MB|GB)/iu.test(text))return '2048';
  if(!boardRequest.test(text) && (taskRequest.test(text) ||
    (/(?:任务|tasks?\b)/iu.test(text) && readPriorityRequest(text)!==undefined)))return 'tasks';
  return null;
}

export function componentForRequest(prompt,previous,history=[]){
  if(previous && previous.kind!=='generated')return null;
  const named=namedComponent(prompt);
  if(named)return named;
  if(boardRequest.test(prompt))return null;
  if(previous?.component)return previous.component.kind;
  if(previous?.behavior)return previous.behavior;
  if(!repairRequest.test(prompt) && !isRetryFeedback(prompt) && readPriorityRequest(prompt)===undefined)return null;
  if(previous){
    // Old model projects have only a title and raw HTML. Look at their
    // heading too: a generic page title is common in 1.5B output.
    const heading=previous.html?.match(/<h1\b[^>]*>([^<]{1,100})<\/h1>/iu)?.[1] || '';
    const fromPage=namedComponent(previous.title+' '+heading);
    if(fromPage)return fromPage;
  }
  const last=history.filter(m=>m.role==='user' && !repairRequest.test(m.text) && !isRetryFeedback(m.text)).at(-1);
  return last?namedComponent(last.text):null;
}

const labels={'2048':'2048','tasks':'任务清单'};
function configFor(kind,source,prior={}){
  const out={...prior};
  const fields=kind==='2048'?['title','instructions']:['title','placeholder','addLabel','emptyText'];
  for(const key of fields)if(typeof source[key]==='string' && source[key].trim())
    out[key]=key==='title'?limitAppTitle(source[key]):source[key].trim().slice(0,160);
  if(/^#[a-f\d]{6}$/iu.test(source.accent))out.accent=source.accent;
  if(['light','dark'].includes(source.theme))out.theme=source.theme;
  if(kind==='tasks' && Array.isArray(source.initialTasks))
    out.initialTasks=source.initialTasks.filter(v=>typeof v==='string' && v.trim()).slice(0,40).map(v=>v.trim().slice(0,128));
  out.title ||= labels[kind];
  return out;
}

function applyExplicitSettings(config,prompt){
  const {title,prompt:rest}=parseTitle(prompt);
  if(title)config.title=title;
  if(/深色|暗色|夜间|dark theme/iu.test(prompt))config.theme='dark';
  if(/浅色|亮色|日间|light theme/iu.test(prompt))config.theme='light';
  const color=findAccent(rest);
  if(color)config.accent=color;
  return config;
}

export async function buildInteractiveApp({kind,prompt,previous,mode,generate,report,signal,priority=readPriorityRequest(prompt)}){
  const prior=previous?.component?.kind===kind?previous.component.config:
    (previous && componentForRequest('修复',previous)===kind?{title:previous.title}:{});
  let config=configFor(kind,{},prior);
  if(kind==='tasks' && priority!==undefined)config.priority=priority;
  if(mode==='model'){
    let output;
    for(let attempt=0;attempt<2;attempt++){
      signal.throwIfAborted();
      const raw=await generate({prompt,component:{kind,config},signal,onProgress:report,
        repairNote:attempt?'Return one valid JSON object with the component settings, without markdown or explanation.':''});
      signal.throwIfAborted();
      try{
        output=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/iu,'').replace(/\s*```$/u,''));
        if(!output || typeof output!=='object' || Array.isArray(output))throw Error();
        break;
      }catch{if(attempt)throw new Error('模型配置格式有误，未创建版本。可以重试或在新项目中使用快速生成。');}
    }
    if(output.freeform===true)return null;
    config=configFor(kind,output,config);
  }
  applyExplicitSettings(config,prompt);
  const html=kind==='2048'?create2048Html(config):renderTaskApp(config);
  const name=kind==='2048'?'2048 规则组件':'任务清单组件';
  return {
    spec:{kind:'generated',title:config.title,html,component:{kind,config,mode}},
    engine:(mode==='model'?'Qwen2.5-Coder 1.5B + ':'快速生成 · ')+name,
    steps:[mode==='model'?'本机模型根据要求生成配置，工作台将配置和交互组件编译为完整 HTML':'使用内置交互组件生成可导出的 HTML'],
    behavior:kind
  };
}
