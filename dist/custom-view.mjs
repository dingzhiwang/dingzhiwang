import { renderDocument } from './compiler.mjs';

const pattern = /^f_[0-9a-z_]{1,150}$/;
const types = new Set(['text', 'date', 'number']);

function normalizeSpec(input) {
  if (!input || input.kind !== 'custom' || !Array.isArray(input.fields) || input.fields.length < 1 || input.fields.length > 8) {
    throw new Error('自定义档案需要 1 到 8 个字段。');
  }
  const fields = input.fields.map(field => {
    if (!field || typeof field.key !== 'string' || !pattern.test(field.key) || !types.has(field.type) ||
        typeof field.label !== 'string' || !field.label.trim() || field.label.length > 24) {
      throw new Error('字段定义无效。');
    }
    return { key: field.key, type: field.type, label: field.label.trim() };
  });
  if (new Set(fields.map(field => field.key)).size !== fields.length) throw new Error('字段键重复。');
  return {
    kind: 'custom', fields,
    title: typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 60) : '我的档案',
    accent: typeof input.accent === 'string' && /^#[\da-f]{6}$/i.test(input.accent) ? input.accent : '#315f50',
    search: input.search !== false, stats: input.stats !== false, dark: input.dark === true
  };
}

function normalizeRows(input, spec) {
  const result = [];
  const ids = new Set();
  for (const row of Array.isArray(input) ? input : []) {
    if (result.length >= 500) break;
    if (typeof row?.id !== 'string' || !row.id.trim() || !row.values || typeof row.values !== 'object' || Array.isArray(row.values)) continue;
    const id = row.id.trim().slice(0, 80);
    if (ids.has(id)) continue;
    const values = Object.create(null);
    // Keep values for temporarily removed fields so restoring a version can display them again.
    for (const key of Object.keys(row.values)) {
      if (!/^f_[0-9a-z_]{1,150}$/.test(key) || typeof row.values[key] !== 'string') continue;
      values[key] = row.values[key].trim().slice(0, 200);
    }
    for (const field of spec.fields) {
      const value = values[field.key];
      if (!value) continue;
      if (field.type === 'number' && (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value)))) {
        values[field.key] = '';
      }
      if (field.type === 'date') {
        const instant = new Date(value + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== value) values[field.key] = '';
      }
    }
    ids.add(id);
    result.push({ id, values });
  }
  return result;
}

const viewStyle = `
.custom{overflow:auto;border:1px solid var(--line);border-radius:9px;background:var(--card)}.custom table{width:100%;border-spacing:0;text-align:left;font-size:.9rem}.custom th,.custom td{padding:9px 13px;border-bottom:1px solid var(--line);min-width:90px;max-width:360px;overflow-wrap:anywhere}.custom th{background:var(--soft);font-size:.85rem;white-space:nowrap;color:var(--strong);font-weight:650}.custom th small{display:block;color:var(--muted);font-weight:400;font-size:.75rem}.custom td:last-child,.custom th:last-child{width:55px;min-width:50px}.custom tbody tr:last-child td{border-bottom:0}.custom .empty{margin:0;border:0}.custom .edit{font-size:.9rem;color:var(--strong);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:4px}.custom td.numeric{font-variant-numeric:tabular-nums}.custom tr:hover td{background:var(--tint)}
`;

function customView({ spec, el, button, openForm, removeButton }) {
  const name = row => spec.fields.map(f => row.values[f.key]).find(Boolean) || '未填写的记录';
  const typeName = { text: '文本', number: '数字', date: '日期' };
  function render(list, records, query) {
    const matched = records.filter(row => spec.fields.some(field => (row.values[field.key] || '').toLocaleLowerCase().includes(query)));
    const table = el('table');
    const head = el('thead');
    const columns = el('tr');
    for (const field of spec.fields) {
      const th = el('th', '', field.label);
      th.scope = 'col';
      th.append(el('small', '', typeName[field.type]));
      columns.append(th);
    }
    const actions = el('th', '', '操作');
    actions.scope = 'col';
    columns.append(actions);
    head.append(columns);
    const body = el('tbody');
    for (const row of matched) {
      const line = el('tr');
      for (const [index, field] of spec.fields.entries()) {
        const value = row.values[field.key] || '—';
        const cell = el('td', field.type === 'number' ? 'numeric' : '');
        if (index === 0) {
          const action = button(value, 'edit', () => openForm(row));
          action.setAttribute('aria-label', '编辑' + name(row));
          cell.append(action);
        } else cell.textContent = value;
        line.append(cell);
      }
      const action = el('td');
      action.append(removeButton(row));
      line.append(action);
      body.append(line);
    }
    table.append(head, body);
    list.replaceChildren(table);
    if (!matched.length) list.append(el('p', 'empty', query ? '没有匹配的记录。' : '这里还没有记录。点击“添加记录”录入第一条。'));
  }
  function fields(row, fieldControl) {
    const inputs = [];
    for (const field of spec.fields) {
      const input = fieldControl(field.label, el('input'));
      input.type = field.type;
      if (field.type === 'text') input.maxLength = 200;
      if (field.type === 'number') input.step = 'any';
      if (field.type === 'date') { input.min = '0001-01-01'; input.max = '9999-12-31'; }
      input.value = row?.values[field.key] || '';
      input.addEventListener('input', () => inputs[0]?.setCustomValidity(''));
      inputs.push(input);
    }
    return {
      firstField: inputs[0],
      collect() {
        const values = { ...row?.values };
        spec.fields.forEach((field, i) => { values[field.key] = inputs[i].value.trim(); });
        if (!spec.fields.some(field => values[field.key])) {
          inputs[0].setCustomValidity('请至少填写一个字段。');
          inputs[0].reportValidity();
          return null;
        }
        return { values };
      }
    };
  }
  return { name, render, fields };
}

export function compileCustom(input, options = {}) {
  const spec = normalizeSpec(input);
  return renderDocument(spec, options, options.records ?? [], normalizeRows, customView, viewStyle);
}
