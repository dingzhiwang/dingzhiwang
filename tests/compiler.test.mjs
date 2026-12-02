import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, seedRecords } from '../dist/compiler.mjs';

import { runDocument } from './support/export-runtime.mjs';

const runExport = (spec, options, storage) => runDocument(compile, spec, options, storage);

test('board priority can be created, edited and hidden while stage and identity remain stable',()=>{
  const spec={kind:'board',priority:true}, rows=[
    {id:'a',title:'同名',stage:0},{id:'b',title:'同名',stage:1,priority:'高'}
  ];
  const app=runExport(spec,{records:rows,embedded:true});
  const selects=app.all(n=>n.attributes['data-task-priority']!==undefined);
  assert.deepEqual(selects.map(n=>n.value),['medium','high']);
  selects[0].value='low';selects[0].fire('change');
  app.primary()[0].fire('click');
  app.fillAndSave({任务名称:'第三条',优先级:'high',阶段:'2'});
  app.labeled('编辑第三条').fire('click');
  app.fillAndSave({优先级:'low'});
  const stored=app.messages.at(-1).msg.records;
  assert.deepEqual(stored.map(t=>[t.title,t.priority,t.stage]),[['第三条','low',2],['同名','low',0],['同名','high',1]]);
  const hidden=runExport({kind:'board'},{records:stored,embedded:true});
  assert.equal(hidden.labeled('第三条的优先级'),undefined);
  hidden.labeled('编辑第三条').fire('click');hidden.fillAndSave({任务名称:'交付'});
  const restored=runExport(spec,{records:hidden.messages.at(-1).msg.records,embedded:true});
  assert.equal(restored.labeled('交付的优先级').value,'low');
  const ordinary=compile(spec,{embedded:true});
  assert.doesNotMatch(ordinary,/function checkBoardPriority|新验收任务/);
});

test('reading app adds, filters, changes status, removes and undoes through generated controls', () => {
  const storage = new Map();
  const app = runExport({ kind: 'reading', title: '读书 & 旅行' }, { embedded: true, projectId: 'shelf' }, storage);
  assert.equal(app.tagged('H1')[0].textContent, '读书 & 旅行');
  assert.equal(app.tagged('ARTICLE').length, 3);
  app.primary()[0].fire('click');
  app.fillAndSave({ 书名: '山居 < 小记', 作者: '作者 A' });
  const emit = () => app.messages.at(-1).msg;
  assert.equal(emit().records[0].title, '山居 < 小记');
  assert.equal(emit().type, 'looplane:records');
  assert.equal(emit().projectId, 'shelf');
  assert.equal(app.messages[0].target, '*');
  const select = app.labeled('山居 < 小记的阅读状态');
  select.value = '1';
  select.fire('change');
  assert.equal(emit().records[0].stage, 1);
  app.all(node => node.textContent === '在读' && node.className === 'filter')[0].fire('click');
  assert.equal(app.tagged('ARTICLE').length, 2);
  const search = app.labeled('搜索书名或作者');
  search.value = '山居';
  search.fire('input');
  assert.equal(app.tagged('ARTICLE').length, 1);
  app.labeled('删除山居 < 小记').fire('click');
  assert.equal(emit().records.length, 3);
  assert.equal(app.tagged('ARTICLE').length, 0);
  app.all(node => node.textContent === '撤销')[0].fire('click');
  assert.equal(emit().records.length, 4);
  assert.equal(app.reads.length, 0);
  assert.equal(storage.size, 0);
});

test('board moves tasks between caller-defined columns and honors feature toggles', () => {
  const spec = { kind: 'board', lanes: ['草稿', '复核'], dark: true, search: false, stats: false };
  const app = runExport(spec, { records: [{ id: 'one', title: '核对字段', byline: '处理中', stage: 0 }], embedded: true });
  assert.match(app.html, /class="dark"/);
  assert.equal(app.tagged('INPUT').length, 0);
  assert.equal(app.all(n => n.className === 'hero-copy')[0].children.length, 1);
  app.labeled('核对字段的阶段').value = '1';
  app.labeled('核对字段的阶段').fire('change');
  assert.equal(app.messages.at(-1).msg.records[0].stage, 1);
  assert.equal(app.all(node => node.className === 'lane')[1].all(n => n.tagName === 'ARTICLE').length, 1);
  app.labeled('编辑核对字段').fire('click');
  app.fillAndSave({ 任务名称: '复核字段' });
  assert.equal(app.messages.at(-1).msg.records[0].title, '复核字段');
  app.labeled('删除复核字段').fire('click');
  assert.equal(app.messages.at(-1).msg.records.length, 0);
});

test('ledger totals use cents, restores standalone edits, keeps exported snapshots independent', () => {
  const spec = { kind: 'ledger' };
  const records = [{ id: 'a', title: '小额支出', stage: 0, amount: 0.1, date: '2026-11-30' }];
  const options = { records, projectId: 'budget' };
  const storage = new Map();
  const app = runExport(spec, options, storage);
  app.primary()[0].fire('click');
  app.fillAndSave({ 支出项目: '另一笔', '金额（元）': '0.20', 日期: '2026-11-30', 分类: '1' });
  assert.match(app.tagged('P')[0].textContent, /0\.30/);
  assert.equal(app.messages.length, 0);
  const reopened = runExport(spec, options, storage);
  assert.equal(reopened.tagged('ARTICLE').length, 2);
  reopened.labeled('删除另一笔').fire('click');
  assert.match(reopened.tagged('P')[0].textContent, /0\.10/);
  assert.equal(runExport(spec, { ...options, records: [] }, storage).tagged('ARTICLE').length, 0);
});

test('export escapes text, validates untrusted record fields and embeds no external assets', () => {
  const title = 'A < B & C > "D"';
  const app = runExport({ kind: 'reading', title, accent: ['#123456'] }, {
    embedded: true,
    records: [null, { id: 'r', title, stage: 99 }, { id: 'r', title: 'duplicate' }, { id: '', title: 'missing' }]
  });
  assert.match(app.html, /<title>A &lt; B &amp; C &gt; &quot;D&quot;<\/title>/);
  assert.match(app.html, /default-src 'none'/);
  assert.match(app.html, /connect-src 'none'/);
  assert.match(app.html, /--tone:#315f50/);
  assert.equal((app.html.match(/<script\s/gi) || []).length, 1);
  assert.doesNotMatch(app.html, /<(?:script|img|link)[^>]+(?:src|href)=[\"']https?:/i);
  assert.equal(app.tagged('ARTICLE').length, 1);
  assert.equal(app.labeled(title + '的阅读状态').value, '2');
  assert.throws(() => compile({ kind: 'unknown' }));
  assert.throws(() => seedRecords('unknown'));
});

test('corrupt standalone data falls back to the exported records and empty exports stay empty', () => {
  const options = { projectId: 'shelf', records: [seedRecords('reading')[0]] };
  const store = new Map();
  const first = runExport({ kind: 'reading' }, options, store);
  store.set(first.reads[0], 'broken json');
  assert.equal(runExport({ kind: 'reading' }, options, store).tagged('ARTICLE').length, 1);
  assert.equal(runExport({ kind: 'reading' }, { records: [] }).tagged('ARTICLE').length, 0);
});
