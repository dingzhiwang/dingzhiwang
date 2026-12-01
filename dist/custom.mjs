import { planLocal, seedSpec } from './planner.mjs';

const types = new Set(['text', 'number', 'date']);
const labelRule = /^[\p{L}\p{N}][\p{L}\p{N}\s_-]{0,23}$/u;
const fieldList = /(?:字段(?:分别)?(?:包括|包含|有|为|是|设为|设置为)?|fields?\s*(?:are|include|with)?)[\s：:]*([^。；;！!\n]+)/iu;
const addField = /(?:新增|增加|添加|加上?|add)\s*(?:一个|一项|a\s+)?\s*(?:字段|fields?)\s*[：:]?\s*(.+)/iu;
const removeField = /(?:移除|隐藏|删除|去掉|remove)\s*(?:字段|field)\s*[：:]?\s*(.+)/iu;
const builtinColumns = {
  reading: [['书名','title'],['作者','byline'],['阅读状态','stage']],
  board: [['任务','title'],['说明','byline'],['阶段','stage']],
  ledger: [['项目','title'],['金额','amount'],['日期','date'],['分类','stage']]
};

function unquote(s) {
  return s.trim().replace(/^[「『“"']|[」』”"']$/gu, '').trim();
}

function readFields(words) {
  const labels = words.replace(/[。.!！]+$/gu, '').split(/\s*(?:[、,，|]|\s+and\s+|以及)\s*/iu);
  return labels.map(raw => {
    const match = /^(.*?)(?:[（(：:]\s*(数字|数值|金额|文本|日期|text|number|date)\s*[）)]?)?$/iu.exec(raw.trim());
    const label = unquote(match?.[1] || '');
    if (!labelRule.test(label)) throw new Error('字段名可用 1–24 个汉字、字母、数字、空格或短横线。请用顿号分隔多个字段。');
    const hint = (match[2] || '').toLowerCase();
    let type = 'text';
    if (/日期|date/u.test(hint) || !hint && /日期|截止日|date$/iu.test(label)) type = 'date';
    if (/数字|数值|金额|number/u.test(hint) || !hint && /数量|金额|温度|价格|次数|时长|评分|重量|数量|price|amount|quantity/i.test(label)) type = 'number';
    // Labels supply stable keys across field additions, removal and restoration.
    const key = 'f_' + [...label.toLowerCase()].map(c => c.codePointAt(0).toString(36)).join('_');
    return { key, label, type };
  });
}

export function normalizeCustom(input) {
  if (!input || input.kind !== 'custom' || typeof input.title !== 'string' || !input.title.trim() || input.title.length > 60) throw new Error('请提供简短的应用名称。');
  if (!Array.isArray(input.fields) || input.fields.length < 1 || input.fields.length > 8) throw new Error('每个应用支持 1 到 8 个字段。');
  const fields = input.fields.map(f => {
    if (!f || !labelRule.test(f.label) || !/^f_[\da-z_]{1,150}$/u.test(f.key) || !types.has(f.type)) throw new Error('字段描述无效。');
    return { key:f.key, label:f.label, type:f.type };
  });
  if (new Set(fields.map(f => f.key)).size !== fields.length) throw new Error('字段名称重复，请给每个字段一个不同的名字。');
  return { kind:'custom', title:input.title.trim(), accent:/^#[a-f\d]{6}$/iu.test(input.accent) ? input.accent : '#315f50',
    search:input.search !== false, stats:input.stats !== false, dark:input.dark === true, fields };
}

export function parseCustom(prompt, previous) {
  const text = String(prompt).trim();
  const changed = (draft, steps) => ({spec:normalizeCustom(draft),steps,engine:'字段编排器'});
  const existing = previous?.kind === 'custom';
  const extend = addField.exec(text);
  if (previous && !existing && extend && builtinColumns[previous.kind]) {
    const originalFields = readFields(builtinColumns[previous.kind].map(([label])=>label).join('、'));
    const extra = readFields(extend[1]);
    const spec = {...previous,kind:'custom',fields:[...originalFields,...extra]};
    return {...changed(spec,['将现有记录复制为可扩展的档案表','新增字段：'+extra.map(f=>f.label).join('、'),'原版仍保留在版本历史中']),promoteFrom:previous.kind};
  }
  if (existing) {
    const add = addField.exec(text);
    if (add) {
      const extra = readFields(add[1]);
      return changed({...previous,fields:[...previous.fields,...extra]}, ['扩展录入表单和列表', '新增字段：' + extra.map(f=>f.label).join('、')]);
    }
    const remove = removeField.exec(text);
    if (remove) {
      const name = unquote(remove[1].replace(/[。.!！]+$/u, ''));
      if (!previous.fields.some(f => f.label === name)) throw new Error('当前应用中找不到字段「' + name + '」。');
      return changed({...previous, fields:previous.fields.filter(f=>f.label !== name)}, ['从表单和列表移除「'+name+'」', '已填写的字段值随项目保留']);
    }
  }
  const match = fieldList.exec(text);
  if (match) {
    const prefix = text.slice(0,match.index).trim().replace(/[，,。:：；;\s]+$/gu,'');
    const quoted = /[「『“"]([^」』”"]{1,60})[」』”"]/u.exec(prefix);
    const derived = prefix.replace(/^(?:请|帮我|给我|我想要|想要|我想|帮忙|麻烦|请帮我|做|制作|新建|建立|创建|生成|搭建|设计|开发|一个|一份|一款|build\s+|create\s+|an?\s+)+/iu,'').trim();
    const title = quoted?.[1] || derived || previous?.title || '我的记录';
    const fields = readFields(match[1]);
    return changed({kind:'custom',title,fields,accent:previous?.accent}, ['解析 '+fields.length+' 个自定义字段', '生成录入、编辑、搜索和列表界面']);
  }
  if (!existing) return null;
  // Reuse the same title, colour and feature vocabulary as the built-in applications.
  const proxy = {...seedSpec('reading'), title:previous.title, accent:previous.accent, search:previous.search, stats:previous.stats, dark:previous.dark};
  try {
    const update = planLocal(text,proxy);
    if (update.spec.kind !== proxy.kind) return null;
    const {title,accent,search,stats,dark,lanes} = update.spec;
    if (JSON.stringify(lanes) !== JSON.stringify(proxy.lanes)) throw new Error();
    return changed({...previous,title,accent,search,stats,dark},update.steps);
  } catch {
    throw new Error('可以说“新增字段 备注”“移除字段 温度”“改名为「样本档案」”或“改为深色”。');
  }
}

export function promoteRecords(rows, previous, next) {
  return rows.map(row => {
    const values={};
    for (const [i,[,prop]] of builtinColumns[previous.kind].entries()) {
      const value=prop==='stage' ? previous.lanes[row.stage] || previous.lanes[0] : row[prop];
      values[next.fields[i].key]=String(value ?? '');
    }
    return {id:row.id,values};
  });
}
