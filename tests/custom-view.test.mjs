import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCustom } from '../dist/custom-view.mjs';
import { runDocument } from './support/export-runtime.mjs';

const spec = { kind: 'custom', title: '样本档案', fields: [
  { key: 'f_name', label: '名称', type: 'text' },
  { key: 'f_amount', label: '数量', type: 'number' },
  { key: 'f_date', label: '日期', type: 'date' }
] };

const run = (model, options, storage) => runDocument(compileCustom, model, options, storage);

test('custom app boots empty, validates blank entries and submits typed fields', () => {
  const app = run(spec, { embedded: true, projectId: 'archive' });
  assert.deepEqual(app.messages[0].msg, { type: 'looplane:ready', projectId: 'archive' });
  assert.equal(app.tagged('TBODY')[0].children.length, 0);
  app.primary()[0].fire('click');
  app.fillAndSave({}, false);
  assert.equal(app.tagged('DIALOG')[0].all(n => n.tagName === 'INPUT')[0].validationMessage, '请至少填写一个字段。');
  app.fillAndSave({ 名称: 'A < B', 数量: '-1.5', 日期: '2024-02-29' });
  assert.equal(app.messages.at(-1).msg.records[0].values.f_amount, '-1.5');
  assert.equal(app.messages.at(-1).msg.records[0].values.f_date, '2024-02-29');
  app.labeled('搜索记录').value = 'zzzz';
  app.labeled('搜索记录').fire('input');
  assert.equal(app.tagged('TBODY')[0].children.length, 0);
  app.labeled('搜索记录').value = '';
  app.labeled('搜索记录').fire('input');
  app.labeled('删除A < B').fire('click');
  assert.equal(app.messages.at(-1).msg.records.length, 0);
  assert.equal(app.reads.length, 0);
});

test('adding/removing/reinstating fields preserves historical values through edit and export', () => {
  const records = [{ id: 'rec', values: { f_name: '蓝本', f_amount: '4', f_removed: '原有数据' } }];
  const changed = { ...spec, fields: [spec.fields[0], { key: 'f_owner', label: '负责人', type: 'text' }] };
  const app = run(changed, { records, embedded: true });
  app.labeled('编辑蓝本').fire('click');
  app.fillAndSave({ 负责人: '林' });
  const updated = app.messages.at(-1).msg.records;
  assert.equal(updated[0].values.f_amount, '4');
  assert.equal(updated[0].values.f_removed, '原有数据');
  const storage = new Map();
  const options = { records: updated, projectId: 'sample' };
  const restored = run(spec, options, storage);
  assert.ok(restored.tagged('TD').some(cell => cell.textContent === '4'));
  restored.labeled('编辑蓝本').fire('click');
  restored.fillAndSave({ 数量: '7' });
  assert.ok(run(spec, options, storage).tagged('TD').some(cell => cell.textContent === '7'));
  assert.equal(restored.messages.length, 0);
});

test('invalid custom fields fail compilation and invalid typed values are omitted on load', () => {
  assert.throws(() => compileCustom({ ...spec, fields: [spec.fields[0], spec.fields[0]] }));
  assert.throws(() => compileCustom({ ...spec, fields: [{ key: 'bad', label: '失败', type: 'text' }] }));
  const app = run(spec, { records: [{ id: 'r', values: { f_name: '保留', f_amount: 'NaN', f_date: '2026-02-30' } }] });
  assert.ok(app.labeled('编辑保留'));
  assert.equal(app.tagged('TD').filter(cell => cell.textContent === '—').length, 2);
});
