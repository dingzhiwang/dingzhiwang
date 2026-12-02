import {limitAppTitle} from './title-edit.mjs';
const kinds = {
  reading: { title: '周末书架', accent: '#315f50', lanes: ['想读', '在读', '读完'] },
  board: { title: '任务看板', accent: '#385699', lanes: ['待办', '进行中', '已完成'] },
  ledger: { title: '日常账本', accent: '#815036', lanes: ['餐饮', '交通', '其他'] }
};

export function seedRecords(kind) {
  if (kind === 'reading') {
    return [
      { id: 'read-cities', title: '看不见的城市', byline: '伊塔洛·卡尔维诺', stage: 1 },
      { id: 'read-design', title: '设计心理学', byline: '唐纳德·A·诺曼', stage: 0 },
      { id: 'read-walden', title: '瓦尔登湖', byline: '亨利·戴维·梭罗', stage: 2 }
    ];
  }
  if (kind === 'board') {
    return [
      { id: 'task-interview', title: '整理访谈提纲', byline: '梳理三个需要验证的问题', stage: 0 },
      { id: 'task-prototype', title: '搭建首屏原型', byline: '完成桌面和移动端的排版', stage: 1 },
      { id: 'task-review', title: '确认项目范围', byline: '已归档至本周计划', stage: 2 }
    ];
  }
  if (kind === 'ledger') {
    const day = new Date();
    const date = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
    return [
      { id: 'cost-lunch', title: '午餐', amount: 36.5, stage: 0, date },
      { id: 'cost-trip', title: '地铁通勤', amount: 8, stage: 1, date },
      { id: 'cost-paper', title: '手账本', amount: 25, stage: 2, date }
    ];
  }
  throw new Error('无法为此类应用创建示例。');
}

function cleanRecords(input, spec) {
  const unique = new Set();
  const rows = [];
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  for (const raw of Array.isArray(input) ? input : []) {
    if (rows.length >= 500) break;
    if (!raw || typeof raw !== 'object') continue;
    const id = text(raw.id, 80);
    const title = text(raw.title, 100);
    if (!id || !title || unique.has(id)) continue;
    const stage = Number.isInteger(raw.stage) && raw.stage >= 0 ? Math.min(raw.stage, spec.lanes.length - 1) : 0;
    const row = { id, title, stage };
    if (spec.kind === 'ledger') {
      if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount <= 0 || raw.amount > 999999999) continue;
      row.amount = Math.round(raw.amount * 100) / 100;
      if (!row.amount) continue;
      row.date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : '';
    } else {
      row.byline = text(raw.byline, 180);
      if (spec.kind==='board' && (spec.priority || raw.priority!==undefined)) {
        const value=text(raw.priority,20).toLowerCase();
        row.priority=['高','高优先级','high'].includes(value) ? 'high' :
          ['低','低优先级','low'].includes(value) ? 'low' : 'medium';
      }
    }
    unique.add(id);
    rows.push(row);
  }
  return rows;
}

function cleanSpec(input) {
  if (!input || typeof input.kind !== 'string' || !Object.hasOwn(kinds, input.kind)) throw new Error('暂不支持这类应用。');
  const defaults = kinds[input.kind];
  const lanes = Array.isArray(input.lanes) ? [...new Set(input.lanes
    .filter(lane => typeof lane === 'string' && lane.trim())
    .map(lane => lane.trim().slice(0, 22)))].slice(0, 5) : [];
  return {
    kind: input.kind,
    ...(input.kind==='board' && input.priority===true ? {priority:true} : {}),
    title: limitAppTitle(input.title,defaults.title),
    accent: typeof input.accent === 'string' && /^#[\da-f]{6}$/i.test(input.accent) ? input.accent : defaults.accent,
    lanes: lanes.length >= 2 ? lanes : defaults.lanes,
    search: input.search !== false,
    stats: input.stats !== false,
    dark: input.dark === true
  };
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function encode(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

const styles = `
*{box-sizing:border-box}html{color-scheme:light;--paper:#faf9f4;--card:#fffefa;--ink:#252c26;--muted:#626b60;--line:#dadcd1;--soft:#eceee5;--accent:var(--tone);--tint:color-mix(in srgb,var(--tone) 9%,var(--paper));--strong:color-mix(in srgb,var(--tone) 72%,#11291e);font:16px/1.5 "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif;background:var(--paper);color:var(--ink)}
html.dark{color-scheme:dark;--paper:#18221e;--card:#202d26;--ink:#ecf1e9;--muted:#bdc7bb;--line:#415147;--soft:#2b3930;--strong:color-mix(in srgb,var(--tone) 35%,white);--tint:color-mix(in srgb,var(--tone) 25%,var(--paper))}
body{margin:0}button,input,select{font:inherit;color:inherit}button,select{cursor:pointer}button{border:0;background:none}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--strong);outline-offset:2px}button:disabled{opacity:.55;cursor:default}button:hover{filter:brightness(.96)}
main{max-width:1110px;margin:auto;padding:clamp(18px,4vw,45px)}.mast{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 0 15px;border-bottom:1px solid var(--line);margin-bottom:18px}.wordmark,.primary,.tile-stamp,.search,.secondary{display:inline-flex;align-items:center;gap:.45rem}.wordmark{font-size:.9rem;font-weight:700;letter-spacing:.04em;color:var(--strong)}.icon{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}.wordmark .icon{width:23px;height:23px}
.primary{background:var(--accent);color:var(--on-tone);border-radius:7px;padding:7px 12px;font-size:.875rem;font-weight:650}.hero{overflow:hidden;isolation:isolate;position:relative;background:var(--tint);border:1px solid color-mix(in srgb,var(--strong) 18%,transparent);border-radius:12px;padding:21px clamp(17px,4vw,42px);display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:138px}.hero-copy{position:relative;z-index:1;min-width:0}.hero h1{margin:0;font:600 clamp(32px,6vw,65px)/1.18 "Songti SC","STSong","Noto Serif CJK SC",Georgia,serif;color:var(--strong);letter-spacing:-.045em;overflow-wrap:anywhere}.hero p{margin:10px 0 0;font-size:.9rem;color:var(--muted)}.hero-art{flex-shrink:0;width:125px;height:103px;position:relative;transform:rotate(-7deg);opacity:.9;color:var(--strong);pointer-events:none}.hero-art svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linejoin:round;stroke-linecap:round}
.tools{display:flex;align-items:center;justify-content:space-between;gap:9px;margin:22px 0 14px;flex-wrap:wrap}.filters{display:flex;align-items:center;gap:3px;flex-wrap:wrap}.filter{border-radius:999px;padding:5px 10px;color:var(--muted);font-size:.875rem;white-space:nowrap}.filter[aria-pressed="true"]{background:var(--strong);color:var(--paper)}.search{background:var(--card);border:1px solid var(--line);padding:5px 8px;border-radius:7px;color:var(--muted);max-width:100%;width:157px}.search .icon{width:15px;height:15px}.search input{border:0;outline:none;background:transparent;min-width:0;width:100%;font-size:.85rem}.search:focus-within{outline:2px solid var(--strong)}.section-title{font-size:1rem;margin:0}.gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(8px,2vw,20px)}
.book{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;min-width:0}.book-open{display:block;text-align:left;width:100%;padding:0}.jacket{isolation:isolate;overflow:hidden;position:relative;display:flex;flex-direction:column;justify-content:center;min-height:108px;padding:18px 13% 18px 16%;background:var(--cover);color:var(--type);border-bottom:1px solid var(--line)}.jacket:before{content:"";position:absolute;inset:0 auto 0 0;width:8%;background:linear-gradient(90deg,#0002,transparent 45%,#0002 62%,transparent 80%);border-right:1px solid #0002}.jacket:after{content:"";position:absolute;width:85px;height:85px;border:1px solid currentColor;opacity:.28;right:-25px;bottom:-40px;z-index:-1;box-shadow:0 0 0 8px var(--cover),0 0 0 9px currentColor,0 0 0 17px var(--cover),0 0 0 18px currentColor,0 0 0 26px var(--cover),0 0 0 27px currentColor}.cover-0{--cover:#cfbd99;--type:#363e35}.cover-1{--cover:#476557;--type:#f7eecb}.cover-2{--cover:#c18166;--type:#302c27}.cover-3{--cover:#7e9397;--type:#152e37}.cover-4{--cover:#7b6b87;--type:#fff0d7}.cover-0:after{transform:rotate(40deg)}.cover-1:after,.cover-3:after{border-radius:50%}.cover-title{font:650 clamp(15px,3vw,31px)/1.25 "Songti SC","STSong",Georgia,serif;letter-spacing:.02em;overflow-wrap:anywhere}.cover-author{font-size:.75rem;line-height:1.3;margin-top:7px;overflow-wrap:anywhere}.book-info{padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:4px}.stage{max-width:100%;background:var(--tint);color:var(--strong);padding:4px 3px;border:1px solid var(--line);border-radius:5px;font-size:.8125rem}.remove{min-width:29px;min-height:30px;display:inline-grid;place-items:center;color:var(--muted);padding:4px;border-radius:5px}.remove:hover{background:var(--soft)}.remove .icon{width:15px;height:15px}
.board{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:10px;align-items:start}.lane{background:var(--soft);border-radius:9px;padding:10px;min-height:130px}.lane h2{font-size:.92rem;display:flex;align-items:center;justify-content:space-between;gap:5px;margin:0 0 8px;overflow-wrap:anywhere}.count{font-weight:500;color:var(--muted);font-size:.8rem}.task{padding:10px;background:var(--card);border:1px solid var(--line);border-radius:7px;margin-bottom:7px}.task:last-child{margin-bottom:0}.edit{display:block;font-size:.96rem;font-weight:650;text-align:left;padding:0;overflow-wrap:anywhere}.task p{font-size:.84rem;color:var(--muted);margin:5px 0 9px;overflow-wrap:anywhere}.task-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px}.lane-empty,.empty{font-size:.9rem;color:var(--muted)}.empty{padding:28px 10px;text-align:center;grid-column:1/-1;border:1px dashed var(--line);border-radius:8px}
.ledger{display:grid;gap:7px}.entry{display:flex;align-items:center;gap:12px;background:var(--card);padding:11px 13px;border:1px solid var(--line);border-radius:8px}.entry .tile-stamp{color:var(--strong);background:var(--tint);border-radius:10px;justify-content:center;min-width:38px;height:38px}.entry-copy{flex:1;min-width:0}.meta{font-size:.8rem;color:var(--muted);margin-top:2px}.money{white-space:nowrap;font:650 1rem/1.2 "Inter",system-ui,sans-serif;font-variant-numeric:tabular-nums}
dialog{color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:0;width:min(380px,calc(100% - 30px));max-height:calc(100% - 20px);box-shadow:0 16px 60px #18221e38}dialog::backdrop{background:#16231d6b}form{padding:20px;display:grid;gap:12px}form h2{font-size:1.15rem;margin:0}label.field{display:grid;gap:4px;font-size:.875rem;font-weight:600}label.field input,label.field select{width:100%;min-width:0;border-radius:6px;border:1px solid var(--line);background:var(--paper);color:var(--ink);padding:7px 9px}form footer{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:4px}.secondary{border-radius:6px;border:1px solid var(--line);padding:6px 12px;font-size:.88rem}.notice{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);max-width:90%;width:max-content;padding:8px 13px;z-index:2;background:var(--ink);color:var(--paper);border-radius:7px;font-size:.85rem}.notice:empty{display:none}.notice button{color:inherit;text-decoration:underline;margin-left:10px}
@media(max-width:600px){main{padding:16px}.board{grid-template-columns:1fr}.lane{min-height:50px}.hero-art{width:85px;height:75px}.hero{min-height:115px}.book-info{padding:7px 5px}.gallery{gap:7px}.jacket{min-height:95px}.tools{margin-top:16px}.search{width:142px}.entry{gap:7px}}@media(max-width:460px){.gallery{grid-template-columns:repeat(2,minmax(0,1fr))}.hero{padding:16px}.hero h1{font-size:34px}.search{width:100%}.mast{margin-bottom:12px}.jacket{min-height:105px}.cover-title{font-size:20px}.entry .tile-stamp{display:none}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
`;

function mount(data, createCustomView, checkBoard) {
  'use strict';
  const { spec, embedded, projectId, snapshot } = data;
  const kind = spec.kind;
  const labels = {
    reading: { brand: '私人书房', noun: '书籍', field: '书名', detail: '作者', group: '阅读状态', unit: '本', search: '搜索书名或作者', icon: 'book' },
    board: { brand: '项目工作台', noun: '任务', field: '任务名称', detail: '备注', group: '阶段', unit: '项', search: '搜索任务或备注', icon: 'board' },
    custom: { brand: '数据档案', noun: '记录', group: '字段', search: '搜索记录', icon: 'board' },
    ledger: { brand: '个人账簿', noun: '支出', field: '支出项目', group: '分类', unit: '笔', search: '搜索项目或分类', icon: 'wallet' }
  }[kind];
  const money = amount => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(amount);
  let records = cleanRecords(data.records, spec);
  const storageKey = 'looplane:export:v1:' + projectId + ':' + kind + ':' + snapshot;
  function el(name, cls, value) {
    const node = document.createElement(name);
    if (cls) node.className = cls;
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function button(text, cls, listener) {
    const node = el('button', cls, text);
    node.type = 'button';
    node.addEventListener('click', listener);
    return node;
  }
  const vectors = {
    book: ['M3 4.5c3.9-1 6.4-.1 9 1.7 2.6-1.8 5.1-2.7 9-1.7v14c-3.8-.9-6.3.1-9 2-2.7-1.9-5.2-2.9-9-2z','M12 6.3v13.4'],
    board: ['M4 4h16v16H4zM9 4v16M15 4v16'],
    wallet: ['M4 7h16v13H4zM4 7V5l13-2v4M15 11h5v5h-5z'],
    plus: ['M12 5v14M5 12h14'],
    search: ['M15.8 15.8 21 21','M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0'],
    trash: ['M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14M10 9v8M14 9v8']
  };
  function drawing(paths, viewBox, cls) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    for (const d of paths) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  const icon = key => drawing(vectors[key], '0 0 24 24', 'icon');
  const notice = el('div', 'notice');
  notice.setAttribute('role', 'status');
  let noticeTimer;
  function tell(message, undo) {
    clearTimeout(noticeTimer);
    notice.replaceChildren(document.createTextNode(message));
    if (undo) notice.append(button('撤销', '', undo));
    noticeTimer = setTimeout(() => notice.replaceChildren(), undo ? 6500 : 3500);
  }
  if (!embedded && !checkBoard) {
    try {
      const value = localStorage.getItem(storageKey);
      if (value !== null) {
        const loaded = JSON.parse(value);
        if (Array.isArray(loaded)) records = cleanRecords(loaded, spec);
      }
    } catch { tell('此浏览器无法读取本地记录。'); }
  }
  let verificationSnapshot;
  function save() {
    if (checkBoard) {
      verificationSnapshot=JSON.stringify(records);
    } else if (embedded) {
      parent.postMessage({ type: 'looplane:records', projectId, records }, '*');
    } else {
      try { localStorage.setItem(storageKey, JSON.stringify(records)); }
      catch { tell('本次修改仅保留在当前页面，浏览器存储不可用。'); }
    }
  }
  let filter = -1;
  let query = '';
  const app = document.querySelector('main');
  const mast = el('header', 'mast');
  const brand = el('div', 'wordmark');
  brand.append(icon(labels.icon), document.createTextNode(labels.brand));
  const add = button('', 'primary', () => openForm(null));
  add.append(icon('plus'), document.createTextNode('添加' + labels.noun));
  mast.append(brand, add);
  const hero = el('section', 'hero');
  const heroCopy = el('div', 'hero-copy');
  const summary = el('p');
  heroCopy.append(el('h1', '', spec.title));
  if (spec.stats) heroCopy.append(summary);
  const illustration = el('div', 'hero-art');
  const motifs = {
    reading: ['M8 37q23-8 47 4 18-14 45-13l14 42q-26-2-51 16-22-13-47-9z','M8 37l11 34q24-4 44 9 20-17 44-17l-8-35M55 41l8 39M17 43q17-3 32 4M21 51q15-2 29 4M25 59q13-1 25 3M65 44q13-9 27-10M67 52q12-8 27-10M70 60q11-7 25-9','M14 78l2 5q26-2 48 10 24-17 51-19l-1-4'],
    board: ['M13 18h90v62H13zM21 28h20v38H21zM49 28h17v25H49zM74 28h20v32H74z','M23 88h90V27M26 37h10M26 44h8M53 37h9M77 37h12M77 43h8'],
    custom: ['M11 27h37l9 8h51v47H11z','M19 27V17h46l9 10h26v8M21 47h76M21 57h76M21 67h76M49 42v31M72 42v31'],
    ledger: ['M26 15h64v72l-8-5-8 5-8-5-8 5-8-5-8 5-8-5-8 5z','M38 30h40M38 39h27M38 51h14M68 51h10M38 60h16M67 60h11M38 71h40']
  };
  illustration.append(drawing(motifs[kind], '0 0 120 100'));
  hero.append(heroCopy, illustration);
  const tools = el('div', 'tools');
  const filters = el('div', 'filters');
  filters.setAttribute('aria-label', labels.group + '筛选');
  tools.append(filters);
  if (spec.search) {
    const search = el('label', 'search');
    const input = el('input');
    input.type = 'search';
    input.placeholder = labels.search;
    input.setAttribute('aria-label', labels.search);
    input.addEventListener('input', () => { query = input.value.trim().toLocaleLowerCase(); render(); });
    search.append(icon('search'), input);
    tools.append(search);
  }
  const list = el('section', kind === 'reading' ? 'gallery' : kind);
  list.setAttribute('aria-label', labels.noun + '列表');
  app.append(mast, hero, tools, list);
  document.body.append(notice);
  const dialog = el('dialog');
  document.body.append(dialog);
  let previousFocus;
  dialog.addEventListener('close', () => {
    // A queued close event can arrive after the user has started typing outside this preview.
    if(document.hasFocus?.()===false)return;
    const target = previousFocus?.isConnected ? previousFocus : add;
    target.focus();
  });
  const custom = createCustomView?.({ spec, el, button, openForm, removeButton });
  const rowName = row => custom ? custom.name(row) : row.title;
  function stageSelect(row) {
    const select = el('select', 'stage');
    select.setAttribute('aria-label', row.title + '的' + labels.group);
    spec.lanes.forEach((lane, index) => {
      const opt = el('option', '', lane);
      opt.value = String(index);
      select.append(opt);
    });
    select.value = String(row.stage);
    select.addEventListener('change', () => {
      row.stage = Number(select.value);
      save();
      render();
      if (filter >= 0 && filter !== row.stage) filters.querySelector('[aria-pressed="true"]')?.focus();
      else list.querySelectorAll('select').forEach(item => { if (item.dataset.id === row.id) item.focus(); });
      tell('已移至' + spec.lanes[row.stage]);
    });
    select.dataset.id = row.id;
    return select;
  }
  function removeButton(row) {
    const action = button('', 'remove', () => {
      const index = records.findIndex(record => record.id === row.id);
      if (index < 0) return;
      records.splice(index, 1);
      save(); render();
      tell('已删除「' + rowName(row) + '」', () => {
        records.splice(index, 0, row);
        save(); render(); tell('已恢复。');
      });
      add.focus();
    });
    action.title = '删除' + labels.noun;
    action.setAttribute('aria-label', '删除' + rowName(row));
    action.append(icon('trash'));
    return action;
  }
  function readingCard(row, index) {
    const card = el('article', 'book');
    const open = button('', 'book-open', () => openForm(row));
    open.setAttribute('aria-label', '编辑' + row.title);
    const jacket = el('div', 'jacket cover-' + index % 5);
    jacket.append(el('span', 'cover-title', row.title), el('span', 'cover-author', row.byline));
    open.append(jacket);
    const info = el('div', 'book-info');
    info.append(stageSelect(row), removeButton(row));
    card.append(open, info);
    return card;
  }
  function taskCard(row) {
    const card = el('article', 'task');
    card.dataset.taskId=row.id;
    const title = button(row.title, 'edit', () => openForm(row));
    title.setAttribute('aria-label', '编辑' + row.title);
    card.append(title);
    if (row.byline) card.append(el('p', '', row.byline));
    const actions = el('div', 'task-actions');
    actions.append(stageSelect(row));
    if(spec.priority){
      const select=prioritySelect(row.priority);
      select.setAttribute('data-task-priority','');
      select.setAttribute('aria-label',row.title+'的优先级');
      select.addEventListener('change',()=>{row.priority=select.value;save();});
      actions.append(select);
    }
    actions.append(removeButton(row));
    card.append(actions);
    return card;
  }
  function prioritySelect(value) {
    const select=el('select','stage');
    for(const [key,label] of [['high','高优先级'],['medium','中优先级'],['low','低优先级']]){
      const option=el('option','',label);option.value=key;select.append(option);
    }
    select.value=value || 'medium';
    return select;
  }
  function entry(row) {
    const card = el('article', 'entry');
    const stamp = el('span', 'tile-stamp');
    stamp.append(icon('wallet'));
    const copy = el('div', 'entry-copy');
    const title = button(row.title, 'edit', () => openForm(row));
    title.setAttribute('aria-label', '编辑' + row.title);
    copy.append(title, el('div', 'meta', [spec.lanes[row.stage], row.date].filter(Boolean).join(' · ')));
    card.append(stamp, copy, el('strong', 'money', money(row.amount)), removeButton(row));
    return card;
  }
  function render() {
    if (custom) {
      if (spec.stats) summary.textContent = records.length + ' 条记录 · ' + spec.fields.length + ' 个字段';
      if (!filters.children.length) filters.append(el('h2', 'section-title', '记录明细'));
      custom.render(list, records, query);
      return;
    }
    if (spec.stats) {
      const counts = spec.lanes.map((_, i) => records.filter(row => row.stage === i).length);
      summary.textContent = kind === 'ledger'
        ? '总支出 ' + money(records.reduce((cents, row) => cents + Math.round(row.amount * 100), 0) / 100) + ' · ' + records.length + ' 笔记录'
        : [records.length + (kind === 'reading' ? ' 本藏书' : ' 项任务'), ...counts.map((count, i) => spec.lanes[i] + ' ' + count + ' ' + labels.unit)].join(' · ');
    }
    filters.replaceChildren();
    if (kind === 'board') filters.append(el('h2', 'section-title', '任务分组'));
    else ['全部', ...spec.lanes].forEach((name, i) => {
      const chip = button(name, 'filter', () => {
        filter = i - 1;
        render();
        filters.querySelector('[aria-pressed="true"]')?.focus();
      });
      chip.setAttribute('aria-pressed', String(filter === i - 1));
      filters.append(chip);
    });
    const matches = records.filter(row => (filter < 0 || row.stage === filter) &&
      [row.title, row.byline, spec.lanes[row.stage], row.date].filter(Boolean).join(' ').toLocaleLowerCase().includes(query));
    list.replaceChildren();
    if (kind === 'board') {
      for (const [index, laneName] of spec.lanes.entries()) {
        const lane = el('section', 'lane');
        const items = matches.filter(row => row.stage === index);
        const heading = el('h2', '', laneName);
        heading.append(el('span', 'count', String(items.length)));
        lane.append(heading);
        if (items.length) items.forEach(row => lane.append(taskCard(row)));
        else lane.append(el('div', 'lane-empty', query ? '没有匹配的任务' : '暂无任务'));
        list.append(lane);
      }
    } else if (!matches.length) {
      list.append(el('p', 'empty', query || filter >= 0 ? '没有匹配的' + labels.noun + '。试试其他筛选条件。' : '目前没有' + labels.noun + '，可以从右上角添加。'));
    } else {
      matches.forEach(row => list.append(kind === 'reading' ? readingCard(row, records.indexOf(row)) : entry(row)));
    }
  }
  function openForm(row) {
    if (!row && records.length >= 500) { tell('最多保存 500 条记录。'); return; }
    previousFocus = document.activeElement;
    dialog.replaceChildren();
    const form = el('form');
    const heading = el('h2', '', (row ? '编辑' : '添加') + labels.noun);
    heading.id = 'entry-heading';
    dialog.setAttribute('aria-labelledby', heading.id);
    form.append(heading);
    function field(labelText, input) {
      const label = el('label', 'field', labelText);
      label.append(input);
      form.append(label);
      return input;
    }
    let firstField, collect;
    if (custom) {
      ({ firstField, collect } = custom.fields(row, field));
    } else {
      const title = field(labels.field, el('input'));
      firstField = title;
      title.required = true; title.maxLength = 100; title.value = row?.title || '';
      title.addEventListener('input', () => title.setCustomValidity(''));
      let byline, amount, date;
      if (kind === 'ledger') {
        amount = field('金额（元）', el('input'));
        amount.type = 'number'; amount.step = '0.01'; amount.min = '0.01'; amount.max = '999999999'; amount.required = true;
        amount.value = row ? String(row.amount) : '';
        date = field('日期', el('input')); date.type = 'date'; date.required = true;
        const now = new Date();
        date.value = row?.date || [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
      } else {
        byline = field(labels.detail, el('input'));
        byline.maxLength = 180; byline.value = row?.byline || '';
      }
      const stage = field(labels.group, el('select'));
      spec.lanes.forEach((lane,i) => { const opt = el('option', '', lane); opt.value = String(i); stage.append(opt); });
      stage.value = String(row?.stage ?? Math.max(0, filter));
      let priority;
      if(kind==='board' && spec.priority){
        priority=field('优先级',prioritySelect(row?.priority));
        priority.id='boardTaskPriority';
        priority.setAttribute('aria-label','优先级');
      }
      collect = () => {
        const value = title.value.trim();
        if (!value) { title.setCustomValidity('请输入' + labels.field); title.reportValidity(); return null; }
        const result = { title: value, stage: Number(stage.value) };
        if(kind==='board' && (priority || row?.priority)) result.priority=priority?.value ?? row.priority;
        if (kind === 'ledger') { result.amount = Number(amount.value); result.date = date.value; }
        else result.byline = byline.value.trim();
        return result;
      };
    }
    const actions = el('footer');
    const cancel = button('取消', 'secondary', () => dialog.close());
    const submit = button('保存', 'primary', commit);
    actions.append(cancel, submit);
    form.append(actions);
    function commit() {
      if (!form.reportValidity()) return;
      const item = collect();
      if (!item) return;
      item.id = row?.id || (globalThis.crypto?.randomUUID?.() ?? (Date.now().toString(36) + Math.random().toString(36).slice(2)));
      const normalized = cleanRecords([item], spec)[0];
      if (!normalized) { tell('请检查输入内容。'); return; }
      if (row) records[records.indexOf(row)] = normalized;
      else records.unshift(normalized);
      save(); render(); dialog.close();
    }
    form.addEventListener('submit', event => { event.preventDefault(); commit(); });
    form.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && event.target.tagName === 'INPUT') {
        event.preventDefault(); commit();
      }
    });
    dialog.append(form); dialog.showModal(); firstField.focus();
  }
  render();
  if(data.expectedTitle!==undefined && (document.title!==data.expectedTitle || heroCopy.querySelector('h1').textContent!==data.expectedTitle)){
    parent.postMessage({type:'looplane:error',projectId,message:'标题验收失败：页面名称或主标题与要求不一致。'},'*');
    return;
  }
  if(checkBoard){
    try {
      checkBoard(data.interaction,()=>{
        if(!verificationSnapshot)throw new Error('操作后没有保存记录');
        records=cleanRecords(JSON.parse(verificationSnapshot),spec);
        render();
        return records;
      });
    }catch(error){
      parent.postMessage({type:'looplane:error',projectId,message:'任务看板交互验收失败：'+error.message},'*');
      return;
    }
  }
  if (embedded) parent.postMessage({ type: 'looplane:ready', projectId }, '*');
}

function checkBoardPriority(mode,reload) {
  const assert=(value,reason)=>{if(!value)throw new Error(reason);};
  const enabled=mode==='priority';
  const find=(id,sub)=>document.querySelector('article[data-task-id="'+id+'"] '+sub);
  const dialog=document.querySelector('dialog');
  const usable=node=>node && !node.disabled && node.getClientRects().length>0 && getComputedStyle(node).visibility==='visible';
  const taskForm=()=>{
    const select=dialog.querySelector('#boardTaskPriority');
    assert(Boolean(select)===enabled,'表单优先级开关未生效');
    if(select)assert(usable(select) && select.getAttribute('aria-label')==='优先级','表单优先级不可操作或缺少可访问名称');
    return select;
  };
  const priorityAt=id=>find(id,'select[data-task-priority]');
  const edit=id=>find(id,'.edit').click();
  const submit=()=>dialog.querySelector('footer .primary').click();
  assert(Boolean(priorityAt('check-a'))===enabled,'卡片优先级开关未生效');
  if(enabled)assert(usable(priorityAt('check-a')) && priorityAt('check-a').value==='medium' && priorityAt('check-b').value==='low','旧任务优先级未恢复或不可操作');
  document.querySelector('.mast .primary').click();
  dialog.querySelector('input').value='新验收任务';
  const create=taskForm();
  if(enabled){
    assert(create.value==='medium' && Array.from(create.options,o=>o.value).sort().join(',')==='high,low,medium','新增需要高、中、低三级，默认中');
    create.value='high';
  }
  submit();
  let rows=reload();
  const added=rows.find(row=>row.title==='新验收任务');
  assert(rows.length===3 && added && (!enabled||added.priority==='high'),'新增选择没有保存');
  edit('check-b');
  const change=taskForm();
  if(enabled){assert(change.value==='low','编辑未载入原优先级');change.value='high';}
  dialog.querySelector('input').value='修改后任务';
  submit();
  rows=reload();
  const updated=rows.find(row=>row.id==='check-b');
  assert(updated.title==='修改后任务' && updated.stage===1 && updated.priority===(enabled?'high':'low'),'编辑或隐藏时丢失原数据');
  if(enabled){
    const select=priorityAt(added.id);
    assert(select.value==='high' && priorityAt('check-b').value==='high','重新载入后卡片值不一致');
    select.value='low';select.dispatchEvent(new Event('change',{bubbles:true}));
    rows=reload();
    assert(priorityAt(added.id).value==='low' && rows.find(r=>r.id===added.id).priority==='low' && priorityAt('check-b').value==='high','卡片逐条修改没有独立保存');
  }
}

export function compile(input, options = {}) {
  const spec = cleanSpec(input);
  const interaction=options.interaction;
  if(spec.kind==='board' && options.embedded && interaction?.kind==='board' && ['priority','no-priority'].includes(interaction.name)){
    const fixtures=[{id:'check-a',title:'同名任务',stage:0},{id:'check-b',title:'同名任务',stage:1,priority:'low'}];
    return renderDocument(spec,{...options,boardCheck:interaction.name},fixtures,cleanRecords);
  }
  const initial = options.records == null ? seedRecords(spec.kind) : options.records;
  return renderDocument(spec, options, initial, cleanRecords);
}

// Both compilers produce the same standalone shell and sandbox callback protocol.
export function renderDocument(spec, { embedded = false, projectId = 'standalone',boardCheck,interaction } = {}, input, normalize, customView = null, extraCSS = '') {
  const initial = normalize(input, spec);
  const snapshot = Array.from(JSON.stringify(initial)).reduce((sum, char) => Math.imul(sum ^ char.codePointAt(0), 16777619), 2166136261) >>> 0;
  const project = String(projectId).slice(0, 180);
  const nonce = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(18)), i => i.toString(16).padStart(2, '0')).join('');
  const rgb = spec.accent.slice(1).match(/../g).map(hex => {
    const n = parseInt(hex, 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  const lightText = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] < 0.179;
  const vars = ':root{--tone:' + spec.accent + ';--on-tone:' + (lightText ? '#fff' : '#101510') + ';--cols:' + (spec.lanes?.length || 1) + '}';
  const expectedTitle=embedded && interaction?.kind==='title' ? interaction.name : undefined;
  const config = encode({ spec, records: initial, embedded: Boolean(embedded), projectId: project, snapshot,interaction:boardCheck,expectedTitle });
  return `<!doctype html>
<html lang="zh-CN" class="${spec.dark ? 'dark' : 'light'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'none'; img-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(spec.title)}</title>
<style nonce="${nonce}">${vars}${styles}${extraCSS}</style></head><body><main></main>
<script nonce="${nonce}">const cleanRecords = ${normalize.toString()};
(${mount.toString()})(${config}, ${customView?.toString() || 'null'}, ${boardCheck?checkBoardPriority.toString():'null'});</script></body></html>`;
}
