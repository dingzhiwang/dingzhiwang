import test from 'node:test';
import assert from 'node:assert/strict';
import { seedRecords } from '../dist/compiler.mjs';
import { createWorkspace, prepareEntry } from '../dist/workspace-entry.mjs';

const blank = (id = 'blank') => ({ id, messages: [], versions: [], rows: {} });
const sample = () => ({
  id: 'sample',
  versions: [{ engine: '示例项目', spec: { kind: 'reading', title: '周末书架', lanes: ['想读', '在读', '读完'] } }],
  rows: { reading: seedRecords('reading') },
  messages: [{ role: 'assistant', text: '从这座书架开始' }]
});
const legacy = (...projects) => ({ format: 1, stamp: 'old', active: projects[0].id, projects });
const noNewProject = () => assert.fail('unexpected new project');

test('a first visit starts with one clean project and an independent stamp', () => {
  const p = blank('first');
  const state = createWorkspace(() => p, () => 'save-token');
  assert.deepEqual(state, { format: 1, entryVersion: 2, stamp: 'save-token', active: 'first', projects: [p] });
  assert.equal(prepareEntry(state, { makeProject: noNewProject }), false);
});

test('an untouched old sample is retained and a fresh active project is added exactly once', () => {
  const p = sample();
  const state = legacy(p);
  const oldProject = structuredClone(p);
  assert.equal(prepareEntry(state, { makeProject: () => blank('new') }), true);
  assert.equal(state.active, 'new');
  assert.deepEqual(state.projects[0], oldProject);
  assert.deepEqual(state.projects[1], blank('new'));
  const refreshed = JSON.parse(JSON.stringify(state));
  refreshed.active = 'sample'; // Deliberately reopening the old sample survives a reload.
  assert.equal(prepareEntry(refreshed, { makeProject: noNewProject }), false);
  assert.equal(refreshed.active, 'sample');
});

test('a seeded dataset with stable stage keys reuses only a truly empty project', () => {
  const p = sample();
  const keys = ['s1', 's2', 's3'];
  p.versions[0].dataset = 'historical-dataset';
  p.versions[0].laneKeys = keys;
  p.rows = { 'historical-dataset': p.rows.reading.map(row => ({ stageKey: keys[row.stage], ...row, updatedAt: 1720000000 })) };
  const dirty = blank('has-data');
  dirty.rows = { previous: [{id:'mine'}] };
  const draft = blank('has-draft');
  draft.messages.push({ role: 'user', text: '我的应用需求' });
  const state = legacy(p, dirty, draft, blank('empty'));
  const before = structuredClone(state.projects);
  assert.equal(prepareEntry(state, { makeProject: noNewProject }), true);
  assert.equal(state.active, 'empty');
  assert.deepEqual(state.projects, before);
});

test('data-only edits preserve the sample as active without requiring a chat turn or new version', () => {
  for (const edit of [
    p => { p.rows.reading[0].title += '（批注）'; },
    p => { p.rows.reading[1].byline = '我的作者注'; },
    p => { p.rows.reading[0].stage = 2; },
    p => { p.versions[0].laneKeys = ['a','b','c']; p.rows.reading[0].stageKey = 'a'; },
    p => p.rows.reading.pop(),
    p => p.rows.reading.push({ id: 'new', title: '新书', stage: 0, byline: '匿名' }),
    p => p.rows.reading.reverse(),
    p => { p.rows.additional = [{id: 'mine'}]; }
  ]) {
    const p = sample();
    edit(p);
    const state = legacy(p, blank());
    const original = structuredClone(state.projects);
    assert.equal(prepareEntry(state, { makeProject: noNewProject }), true);
    assert.equal(state.active, 'sample');
    assert.deepEqual(state.projects, original);
    assert.equal(prepareEntry(state, { makeProject: noNewProject }), false);
  }
});

test('custom projects, existing conversations, revisions, and old blank projects keep focus', () => {
  const emptyProject = blank('existing-blank');
  const emptyWorkspace = legacy(emptyProject, sample());
  assert.equal(prepareEntry(emptyWorkspace, { makeProject: noNewProject }), true);
  assert.equal(emptyWorkspace.active, emptyProject.id);
  for (const edit of [
    p => { p.messages.push({ role: 'user', text: '暂未成功的需求' }); },
    p => { p.versions.push(structuredClone(p.versions[0])); },
    p => { p.versions[0].engine = '本地规则'; }
  ]) {
    const p = sample(); edit(p);
    const state = legacy(p, blank());
    assert.equal(prepareEntry(state, { makeProject: noNewProject }), true);
    assert.equal(state.active, p.id);
  }
});

test('future versions are left intact', () => {
  const state = { ...legacy(sample()), entryVersion: 3 };
  const before = structuredClone(state);
  assert.equal(prepareEntry(state, { makeProject: noNewProject }), false);
  assert.deepEqual(state, before);
});
