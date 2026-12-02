import { classifyIntent } from './intent-model.mjs';
import { readPriorityRequest } from './task-priority.mjs';

const defaults = {
  reading: { title: '周末书架', accent: '#315f50', lanes: ['想读', '在读', '读完'] },
  board: { title: '任务看板', accent: '#4958a6', lanes: ['待办', '进行中', '已完成'] },
  ledger: { title: '日常账本', accent: '#a95638', lanes: ['餐饮', '交通', '其他'] }
};

const names = { reading: '阅读书单', board: '任务看板', ledger: '费用台账' };
const kindPatterns = {
  reading: /阅读|书[单架籍目]|读书|藏书|\b(?:books?|bookshelf|bookmarks?|reading(?: list| tracker| log| app)?|library)\b/i,
  board: /看板|任务|待办|\b(?:kanban|tasks?|to-?do|project board|board)\b/i,
  ledger: /记[账帐]|账[本单簿务]|台[账帐]|收支|开[支销]|预算|支出|费用|消费|报销|\b(?:ledger|expenses?|spending|budget|finance|transactions?)\b/i
};

const palettes = [
  [/靛(?:青|蓝)?色?|\bindigo\b/i, '#4958a6'],
  [/薄荷|\bmint\b/i, '#287867'],
  [/墨绿|森林绿|松绿|鼠尾草|\b(?:forest|sage)(?: green)?\b/i, '#315f50'],
  [/蓝色?|藍色?|\bblue\b/i, '#3863a8'],
  [/绿色?|綠色?|\bgreen\b/i, '#315f50'],
  [/紫色?|薰衣草|\b(?:purple|violet|lavender)\b/i, '#76539a'],
  [/橙色?|橘色?|\b(?:orange|amber)\b/i, '#bd6125'],
  [/粉色?|玫瑰|\b(?:pink|rose)\b/i, '#b34871'],
  [/红色?|紅色?|\bred\b/i, '#b04443'],
  [/青色?|\bteal\b/i, '#18766d'],
  [/黄色?|金色|\b(?:gold|yellow)\b/i, '#927015']
];

export function seedSpec(kind) {
  if (!Object.hasOwn(defaults, kind)) throw new Error('请选择阅读书单、任务看板或费用台账。');
  const { title, accent, lanes } = defaults[kind];
  return { kind, title, accent, search: true, stats: true, dark: false, lanes: [...lanes] };
}

function cleanText(value, maximum, name) {
  if (typeof value !== 'string') throw new Error(name + '需要是文字。');
  const clean = value.trim().replace(/\s+/gu, ' ');
  if (!clean || [...clean].length > maximum || /[\u0000-\u001f\u007f]/u.test(clean)) {
    throw new Error(name + '长度应在 1 到 ' + maximum + ' 个字符之间。');
  }
  return clean;
}

function cleanAccent(value) {
  if (typeof value !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) {
    throw new Error('主题色请使用颜色名称或十六进制色值，例如 #315f50。');
  }
  const color = value.toLowerCase();
  return color.length === 4 ? '#' + [...color.slice(1)].map(c => c + c).join('') : color;
}

export function normalizeSpec(value) {
  if (!value || typeof value !== 'object') throw new Error('应用描述格式有误。');
  const spec = seedSpec(value.kind);
  if (value.title !== undefined) spec.title = cleanText(value.title, 60, '标题');
  if (value.accent !== undefined) spec.accent = cleanAccent(value.accent);
  for (const field of spec.kind==='board' ? ['search','stats','dark','priority'] : ['search','stats','dark']) {
    if (value[field] === undefined) continue;
    if (typeof value[field] !== 'boolean') throw new Error('功能开关格式有误。');
    spec[field] = value[field];
  }
  if (value.lanes !== undefined) {
    if (!Array.isArray(value.lanes) || value.lanes.length < 2 || value.lanes.length > 5) {
      throw new Error('请提供 2 至 5 个不同的状态或分类。');
    }
    const lanes = value.lanes.map(lane => cleanText(lane, 24, '状态或分类名'));
    if (new Set(lanes.map(lane => lane.toLowerCase())).size !== lanes.length) {
      throw new Error('状态或分类名不能重复。');
    }
    spec.lanes = lanes;
  }
  return spec;
}

function validatePrompt(value) {
  const prompt = typeof value === 'string' ? value.trim() : '';
  if (!prompt) throw new Error('先写下想做的应用或本次改动。');
  if (prompt.length > 3000) throw new Error('请将每次指令控制在 3000 个字符内。');
  return prompt;
}

const quoted = /[“「『《"'‘]([^”」』》"'’\n]+)[”」』》"'’]/u;
const titleLead = /(?:标题|名称|名字)\s*(?:[修改调设换]?成|(?:设置|改|设|命名)?为|叫(?:作|做)?|[：:])\s*|(?:改名|更名|命名|名字叫|取名|起名)(?:为|成|叫|作)?\s*|(?:叫[做作]?)(?=[“「『《"'])\s*|\b(?:rename(?:\s+(?:it|the (?:app|board|list|project)))?(?:\s+to)?|(?:change|set)\s+(?:the )?(?:title|name)\s+to|call (?:it|this)|named|called|titled)\s+/iu;

export function parseTitle(prompt) {
  const lead = titleLead.exec(prompt);
  if (!lead) return { prompt };
  const start = lead.index + lead[0].length;
  const rest = prompt.slice(start);
  const quotedValue = quoted.exec(rest);
  const match = quotedValue?.index === 0 ? quotedValue : /^[^，,。；;！!?？\n]+/u.exec(rest);
  if (!match) throw new Error('请提供新的应用标题，例如“改名为「山海书房」”。');
  let raw = match[1] || match[0];
  if (match !== quotedValue) {
    raw = raw.split(/(?:\s+and\s+|并且|同时|并(?=将|把|开启|关闭|显示|隐藏|添加|改|加)|\s+with\s+)/iu)[0].trim();
  }
  const end = start + (match === quotedValue ? match[0].length : raw.length);
  return { title: cleanText(raw, 60, '标题'), prompt: prompt.slice(0, lead.index) + ' ' + prompt.slice(end) };
}

const laneLead = /(?:看板列|列名|各列|(?:状态|阶段|分类|分组|栏目|列)(?:名称|名)?)\s*(?:[修改调设换]?成|(?:设置|改|设|分)?为|包含|分别是|[：:])\s*|\b(?:columns?|lanes?|statuses|categories|stages)\s*(?:are|to|as|:|=)\s*/iu;

function parseLanes(prompt) {
  const match = laneLead.exec(prompt);
  if (!match) {
    const by = /(?:按照?|依据)\s*([^，,。；;！!？?]{2,110}?)\s*(?:分组|分列|划分阶段)/u.exec(prompt);
    if (!by || !/[、/|]|以及|和/u.test(by[1])) return { prompt };
    const lanes = by[1].split(/\s*(?:[、/|]|以及|和)\s*/u);
    return { lanes, prompt: prompt.slice(0, by.index) + ' ' + prompt.slice(by.index + by[0].length) };
  }
  const start = match.index + match[0].length;
  const rest = prompt.slice(start);
  const raw = rest.split(/[；;。.!?！？\n]|[,，]\s*(?=(?:请|把|将|并|加|开|关|显示|隐藏|添加|去|改|启用|禁用|enable|disable|hide|show|turn|set|rename))/iu)[0];
  const lanes = raw.split(/\s*(?:[、/，,|→]|\s+>\s+|\s+and\s+|和|以及)\s*/iu)
    .map(s => s.trim().replace(/^[「『“"']+|[」』”"']+$/gu, ''));
  return { lanes, prompt: prompt.slice(0, match.index) + ' ' + rest.slice(raw.length) };
}

const featurePatterns = {
  search: /搜索|检索|\bsearch(?:able)?\b/giu,
  stats: /统计|汇总|总计|概览|\b(?:stats?|statistics|summary|totals?|metrics|counter)\b/giu
};
const action = /不要|不需要|不显示|不带|无需|关闭|关掉|去掉|去除|取消|隐藏|移除|删除|禁用|不用|开启|打开|保留|显示|启用|添加|加上|增加|恢复|带有|\b(?:turn\s+off|turn\s+on|disable|remove|hide|without|no|off|enable|restore|add|show|keep|with|on)\b/giu;
const negative = /^(不要|不需要|不显示|不带|无需|关闭|关掉|去掉|去除|取消|隐藏|移除|删除|禁用|不用|turn\s+off|disable|remove|hide|without|no|off)$/iu;

function readToggles(prompt) {
  const changes = {};
  for (const clause of prompt.split(/[，,。.;；!！?？\n]/u)) {
    for (const [field, pattern] of Object.entries(featurePatterns)) {
      for (const match of clause.matchAll(pattern)) {
        const prefix = clause.slice(0, match.index);
        const suffix = clause.slice(match.index + match[0].length);
        const leading = [...prefix.matchAll(action)].at(-1);
        const trailing = /^\s*(?:功能|栏|框|条|面板|mode|panel)?\s*(?:设为|改为|切换为|[：:])?\s*(关闭|关掉|隐藏|禁用|开启|打开|启用|off\b|on\b)/iu.exec(suffix);
        // In "关闭搜索打开统计", 打开 belongs to the following feature.
        const pointsToNext = trailing && /^(?:搜索|统计|汇总|search|stats)/iu.test(suffix.slice(trailing[0].length).trim());
        const after = trailing && !pointsToNext ? trailing[1] : '';
        const preceding = leading ? prefix.slice(0, leading.index) : prefix;
        const modifier = /(?:不要|不需要|无需|别|do not|don't)\s*$/iu.test(preceding);
        const enabled = !negative.test(after || leading?.[0] || '');
        changes[field] = !after && modifier ? !enabled : enabled;
      }
    }
    const themes = clause.matchAll(/深色(?:模式)?|暗色(?:模式)?|暗黑(?:模式)?|夜间(?:模式)?|浅色(?:模式)?|亮色(?:模式)?|日间(?:模式)?|\b(?:dark|light)(?:\s+(?:mode|theme))?\b(?!\s+(?:red|blue|green|gray|grey|pink|orange|purple|yellow|brown|teal))/giu);
    for (const theme of themes) {
      const isDark = /深|暗|夜|dark/i.test(theme[0]);
      const before = clause.slice(0, theme.index);
      const disabled = /(?:关闭|关掉|移除|取消|禁用|去掉|(?:不需要|无需|不要)\s*(?:启用|开启|打开)?|disable|turn off|remove|without|do not enable|no)\s*$/iu.test(before);
      changes.dark = disabled ? !isDark : isDark;
    }
  }
  return changes;
}

export function findAccent(prompt) {
  const hex = /#[\da-f]+/i.exec(prompt);
  if (hex) return cleanAccent(hex[0]);
  return palettes.find(([pattern]) => pattern.test(prompt))?.[1];
}

function detectKind(prompt) {
  const kinds = Object.keys(kindPatterns).filter(kind => kindPatterns[kind].test(prompt));
  if (kinds.length <= 1) return kinds[0];
  const switchTo = /(?:改[成为]|换[成为]|切换[到为]|变成|转换[为成]|switch\s+to|turn\s+(?:it\s+)?into)\s*(.+)/iu.exec(prompt);
  const targets = switchTo ? kinds.filter(kind => kindPatterns[kind].test(switchTo[1])) : [];
  if (targets.length === 1) return targets[0];
  throw new Error('一份应用支持一种数据结构，请选择书单、看板或台账。');
}

const kindHint = '可以创建阅读书单、任务看板或费用台账，例如“做一个费用台账”。';
const editHint = '可以调整标题、主题色、深浅模式、搜索、统计和状态分组，例如“改成深色，关闭统计”。';

function describe(spec, previous, engine,checkPriority=false) {
  const steps = [];
  if (previous?.kind !== spec.kind) steps.push('生成' + names[spec.kind] + '的数据字段和交互页面');
  if (spec.title !== previous?.title) steps.push('应用标题为「' + spec.title + '」');
  if (spec.accent !== previous?.accent) steps.push('应用主题色 ' + spec.accent);
  if (JSON.stringify(spec.lanes) !== JSON.stringify(previous?.lanes)) steps.push('按' + spec.lanes.join('、') + '分组');
  for (const [key, label] of [['search', '搜索'], ['stats', '统计'], ['dark', '深色模式']]) {
    if (spec[key] !== previous?.[key]) steps.push((spec[key] ? '开启' : '关闭') + label);
  }
  if (spec.kind==='board' && Boolean(spec.priority)!==Boolean(previous?.priority)) steps.push((spec.priority?'开启':'关闭')+'任务优先级');
  else if(spec.kind==='board' && checkPriority)steps.push(spec.priority?'核对每条任务的优先级选择':'核对任务优先级控件已隐藏');
  if (!steps.length) throw new Error('当前版本已经使用这些设置。' + editHint);
  return { spec, steps, engine };
}

// A classifier can identify a domain even when the requested data cannot fit
// its schema. Refuse those requests before persisting a partially built revision.
const unavailable = {
  all: /登录(?:系统|功能)?|注册|聊天机器人|云(?:端)?同步|(?:实时|跨设备)同步|(?:邮件|邮箱|短信|微信)(?:邀请|提醒|通知|验证)|邀请(?:成员|同事)|多人(?:同时)?协作|权限(?:控制|管理)|批量(?:导入|编辑|删除)|拖拽|拖动|扫码|二维码|图表|折线图|柱状图|饼图|\b(?:authentication|cloud sync|multiplayer|chatbot|login|registration|collaboration|drag.and.drop|push notifications?|bulk import|charts?)\b/giu,
  reading: /页码|页数|第[多少几\d一二三四五六七八九十]+[章页]|哪一页|章节|\b(?:pages?|chapters?)\b/giu,
  board: /负责人|截止日期|到期提醒|\b(?:owners?|deadlines?|due dates?)\b/giu,
  ledger: /余额|还剩多少钱|(?:登记|记录|统计|计算|录入|查看|添加)(?:每笔|每月|全部|每一笔|我的)?收入|收入和支出|多币种|汇率|\b(?:balance|incomes?|exchange rates?)\b/giu
};

const knownFeatures = /搜索|检索|统计|汇总|总计|深色|浅色|亮色|暗色|夜间|日间|主题|记[账帐]|书[单架籍]|任务|看板|分类|分组|阶段|标题|(?:添加|编辑|删除|修改)(?:记录|支出|书籍|任务)|^(?:添加|删除|编辑|修改)(?:、(?:添加|删除|编辑|修改))*$|\b(?:search|stats|statistics|totals?|summary|dark|light|theme|title|stages?|groups?|categories|status|records?)\b/iu;
const addOperation = /(?:添加|增加|新增|加上|再加|加个|顺便加|加一个|接入|实现|支持|集成|整合|带上|\b(?:add|enable|include|integrate|support)\b)\s*(?:一个|一项|一下|个|an?\s+)?\s*(.+)/iu;

function ensureSupported(prompt, kind) {
  const refuse = value => {
    const example = kind === 'reading' ? '创建读书记录，字段有书名、当前页码（数字）' :
      kind === 'board' ? '创建交付清单，字段有任务名、负责人、截止日期' : '创建收支记录，字段有摘要、收入（数字）、支出（数字）';
    throw new Error('当前应用无法完整实现「' + value.slice(0, 38) + '」。请单独描述已支持的改动；自定义数据可写作“' + example + '”。');
  };
  for (const pattern of [unavailable.all, unavailable[kind]]) {
    for (const match of prompt.matchAll(pattern)) {
      if (!/(?:无需|不必|不用|不要|关闭|取消|不需要|without|no)\s*$/iu.test(prompt.slice(0, match.index))) refuse(match[0]);
    }
  }
  // Check each explicit additional requirement, so a recognized theme or
  // toggle cannot silently absorb a second unrecognized request.
  const parts = prompt.split(/[，,。；;！!\n]|并且|同时|并(?=加|支持|实现|接入)|\band then\b/iu);
  for (const part of parts) {
    const op = addOperation.exec(part);
    if (!op || /(?:不要|不用|无需|不需要|without|do not|don't)\s*$/iu.test(part.slice(0, op.index))) continue;
    for (const item of op[1].split(/以及|和|\s+and\s+/iu)) {
      if (kind==='board' && readPriorityRequest(item)!==undefined) continue;
      if (!knownFeatures.test(item) && !findAccent(item) && !/^[\s。.!?]*$/u.test(item)) refuse(item.trim());
    }
  }
}

export function planLocal(input, previous = null) {
  const original = validatePrompt(input);
  const current = previous == null ? null : normalizeSpec(previous);
  const titleInfo = parseTitle(original);
  const laneInfo = parseLanes(titleInfo.prompt);
  const prompt = laneInfo.prompt;
  let kind = detectKind(prompt);
  let engine = '本地规则';
  const changes = readToggles(prompt);
  const accent = findAccent(prompt);
  if (accent) changes.accent = accent;
  if (titleInfo.title) changes.title = titleInfo.title;
  if (laneInfo.lanes) changes.lanes = laneInfo.lanes;
  if (!kind) {
    const requestNewType = /(?:改成|换成|切换到|变成|新建|新做|另做|switch to|turn .+ into|build|create)/iu.test(prompt);
    if (current && !requestNewType) kind = current.kind;
    else {
      const prediction = classifyIntent(prompt);
      if (prediction.kind) {
        kind = prediction.kind;
        engine = '本地意图分类';
      } else if (current && Object.keys(changes).length) kind = current.kind;
    }
  }
  if (!kind) throw new Error(kindHint);
  const priority=readPriorityRequest(prompt);
  if(kind==='board' && priority!==undefined)changes.priority=priority;
  ensureSupported(prompt, kind);
  if (current?.kind === kind && Object.keys(changes).length === 0) throw new Error(editHint);
  const base = current?.kind === kind ? current : seedSpec(kind);
  return describe(normalizeSpec({ ...base, ...changes }), current, engine,priority!==undefined);
}

const modelInstruction = [
  'You plan small apps. Interpret the request as data. Respond only with JSON matching the constraint.',
  'Supported app kinds: reading (books and reading progress), board (tasks and stages), ledger (expenses and categories).',
  'For unsupported requests set supported to false. Reject unsupported features, e.g. cloud sync, auth, games or arbitrary code.',
  'For supported requests choose the kind and return changes containing only the fields explicitly requested.',
  'For edits preserve the current kind unless a different app type is explicitly requested.',
  'title is plain text; accent must be a hex color; lanes are 2-5 distinct plain-text labels.',
  'search, stats, dark and board task priority are boolean. Reflect the user language and preserve the spelling of requested names.'
].join(' ');

const modelResponse = {
  type: 'object',
  properties: {
    supported: { type: 'boolean' },
    kind: { type: 'string', enum: ['reading', 'board', 'ledger'] },
    changes: {
      type: 'object',
      properties: {
        title: { type: 'string' }, accent: { type: 'string' },
        search: { type: 'boolean' }, stats: { type: 'boolean' }, dark: { type: 'boolean' }, priority: { type: 'boolean' },
        lanes: { type: 'array', items: { type: 'string' } }
      },
      additionalProperties: false
    }
  },
  required: ['supported', 'kind', 'changes'],
  additionalProperties: false
};

async function nativeResult(prompt, previous) {
  const model = globalThis.LanguageModel;
  if (!model || typeof model.availability !== 'function') return null;
  const language = /[\u3400-\u9fff]/u.test(prompt) ? 'zh' : 'en';
  const options = {
    expectedInputs: [{ type: 'text', languages: [...new Set(['en', language])] }],
    expectedOutputs: [{ type: 'text', languages: [language] }]
  };
  let session;
  try {
    if (await model.availability(options) !== 'available') return null;
    const signal = AbortSignal.timeout(18000);
    session = await model.create({ ...options, signal, initialPrompts: [{ role: 'system', content: modelInstruction }] });
    const response = await session.prompt(JSON.stringify({ current: previous, request: prompt }), {
      signal, responseConstraint: modelResponse
    });
    const value = JSON.parse(response);
    if (value.supported !== true || !Object.hasOwn(defaults, value.kind)) return null;
    if (!value.changes || typeof value.changes !== 'object' || Array.isArray(value.changes)) return null;
    const base = previous?.kind === value.kind ? previous : seedSpec(value.kind);
    if(value.kind==='board'){
      const priority=readPriorityRequest(parseLanes(parseTitle(prompt).prompt).prompt);
      if(priority!==undefined)value.changes.priority=priority;
      else delete value.changes.priority;
    }
    const allowed = modelResponse.properties.changes.properties;
    if (Object.keys(value.changes).some(field => !Object.hasOwn(allowed, field))) return null;
    return describe(normalizeSpec({ ...base, ...value.changes }), previous, '设备端语言模型',Object.hasOwn(value.changes,'priority'));
  } catch {
    // A missing model, timeout or invalid result must not prevent offline editing.
    return null;
  } finally {
    session?.destroy?.();
  }
}

export async function plan(input, previous = null) {
  const prompt = validatePrompt(input);
  const current = previous == null ? null : normalizeSpec(previous);
  const result = await nativeResult(prompt, current);
  if (!result) return planLocal(prompt, current);
  const withoutTitle = parseTitle(prompt).prompt;
  ensureSupported(parseLanes(withoutTitle).prompt, result.spec.kind);
  return result;
}
