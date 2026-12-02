import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpec, plan, planLocal, seedSpec } from '../dist/planner.mjs';

test('legacy boards can opt into task priority, keep it through unrelated edits, and turn it off',async()=>{
  const original=seedSpec('board');
  assert.equal(original.priority,undefined);
  const enabled=planLocal('给看板上的每条任务增加高、中、低优先级',original);
  assert.equal(enabled.spec.priority,true);
  assert.deepEqual(enabled.spec.lanes,original.lanes);
  assert.ok(enabled.steps.includes('开启任务优先级'));
  assert.equal(planLocal('改成深色',enabled.spec).spec.priority,true);
  const disabled=await plan('隐藏优先级',enabled.spec);
  assert.equal(disabled.spec.priority,false);
  assert.deepEqual(disabled.steps,['关闭任务优先级']);
  assert.deepEqual(planLocal('再启用任务优先级',enabled.spec).spec,enabled.spec);
  assert.deepEqual(planLocal('关闭优先级',disabled.spec).spec,disabled.spec);
  assert.equal(planLocal('Create a kanban board with task priorities').spec.priority,true);
  assert.equal(planLocal('做一个任务看板，标题改为「优先级」').spec.priority,undefined);
  assert.throws(()=>normalizeSpec({...original,priority:'true'}),/开关/);
  assert.throws(()=>planLocal('给看板添加优先级和负责人',original),/负责人/);
});

test('three starting schemas and independently owned defaults', () => {
  for (const [instruction, kind] of [
    ['建一个阅读书单', 'reading'], ['做个项目任务看板', 'board'], ['做一个费用台账', 'ledger'],
    ['Make a reading tracker', 'reading'], ['Create a kanban board', 'board'], ['Build an expense ledger', 'ledger']
  ]) {
    const { spec, steps, engine } = planLocal(instruction);
    assert.deepEqual(spec, seedSpec(kind));
    assert.ok(steps.some(step => step.includes('生成')));
    assert.equal(engine, '本地规则');
  }
  const first = seedSpec('reading');
  first.lanes.pop();
  assert.equal(seedSpec('reading').lanes.length, 3);
});

test('several edit turns preserve other settings and leave previous objects untouched', () => {
  const first = planLocal('做一个书单，命名为「周末候读」').spec;
  const second = planLocal('主题改成靛蓝色，关闭统计', first);
  assert.equal(second.spec.title, '周末候读');
  assert.equal(second.spec.accent, '#4958a6');
  assert.equal(second.spec.stats, false);
  assert.equal(first.stats, true);
  assert.equal(first.accent, '#315f50');
  const third = planLocal('改成深色，同时去掉搜索框', second.spec);
  assert.deepEqual(third.spec, { ...second.spec, dark: true, search: false });
  assert.deepEqual(third.steps.sort(), ['关闭搜索', '开启深色模式'].sort());
});

test('labels and quoted titles are treated as data even when they mention features', () => {
  const spec = planLocal('做一个任务看板，改名为「蓝色书架」，状态改成 搜索、统计、关闭').spec;
  assert.equal(spec.kind, 'board');
  assert.equal(spec.accent, seedSpec('board').accent);
  assert.equal(spec.title, '蓝色书架');
  assert.deepEqual(spec.lanes, ['搜索', '统计', '关闭']);
  assert.deepEqual(planLocal('做个任务看板，按照排期、制作和交付分组').spec.lanes, ['排期', '制作', '交付']);
});

test('toggling features in either language supports near-side and far-side verbs', () => {
  const spec = planLocal('make a bookshelf without search and stats, use dark mode').spec;
  assert.equal(spec.search, false);
  assert.equal(spec.stats, false);
  assert.equal(spec.dark, true);
  assert.deepEqual(planLocal('搜索打开，开启统计，关闭深色模式', spec).spec, seedSpec('reading'));
});

test('English rename and unquoted multiword titles can be followed by additional changes', () => {
  const before = seedSpec('board');
  const changed = planLocal('rename it to Release Notes and turn off search', before).spec;
  assert.equal(changed.title, 'Release Notes');
  assert.equal(changed.search, false);
  assert.equal(changed.kind, 'board');
});

test('field validation protects saved projects and rejects invalid lanes and unsupported or redundant edits', () => {
  const base = seedSpec('board');
  assert.equal(normalizeSpec({ kind: 'board', accent: '#AbC' }).accent, '#aabbcc');
  for (const patch of [
    { accent: 'blue' }, { stats: 'true' }, { lanes: ['a'] }, { lanes: ['ToDo', 'todo'] }, { lanes: ['a', 'b', 'c', 'd', 'e', 'f'] }
  ]) assert.throws(() => normalizeSpec({ ...base, ...patch }));
  assert.throws(() => planLocal('制作一款赛车游戏'), /书单|看板/);
  assert.throws(() => planLocal('请替我唱首歌', base), /调整/);
  assert.throws(() => planLocal('开启搜索', base), /已经/);
  assert.throws(() => planLocal('    '), /写下/);
  assert.throws(() => planLocal('a'.repeat(3001)), /3000/);
});

test('an explicit kind switch resets incompatible fields while preserving the old version', () => {
  const before = planLocal('做个书单，改名为『蓝色月亮』').spec;
  const changed = planLocal('把书单改成费用台账，启用深色模式', before).spec;
  assert.deepEqual(changed, { ...seedSpec('ledger'), dark: true });
  assert.equal(before.title, '蓝色月亮');
});

test('compound propositions scope the negative to the corresponding feature', () => {
  const spec = planLocal('新建任务看板，开启搜索但不要统计').spec;
  assert.equal(spec.search, true);
  assert.equal(spec.stats, false);
  const next = planLocal('无需搜索，但要显示统计', spec).spec;
  assert.equal(next.search, false);
  assert.equal(next.stats, true);
});

test('model integration only uses available local models, validates output and closes sessions', async t => {
  const original = globalThis.LanguageModel;
  t.after(() => {
    if (original === undefined) delete globalThis.LanguageModel;
    else globalThis.LanguageModel = original;
  });
  let creates = 0;
  globalThis.LanguageModel = { availability: async () => 'downloadable', create: () => { creates++; } };
  assert.equal((await plan('建一个阅读书单')).engine, '本地规则');
  assert.equal(creates, 0);
  let closed = 0;
  let availabilityOptions;
  let response = JSON.stringify({ supported: true, kind: 'board', changes: { title: '冲刺计划' } });
  globalThis.LanguageModel = {
    availability: async options => { availabilityOptions = options; return 'available'; },
    create: async options => {
      assert.deepEqual(options.expectedInputs, availabilityOptions.expectedInputs);
      return { prompt: async () => response, destroy: () => { closed++; } };
    }
  };
  const { spec, engine } = await plan('给当前项目取个适合短迭代的名字', seedSpec('board'));
  assert.equal(engine, '设备端语言模型');
  assert.equal(spec.title, '冲刺计划');
  assert.ok(availabilityOptions.expectedInputs[0].languages.includes('zh'));
  response = JSON.stringify({ supported: true, kind: 'board', changes: { lanes: ['bad'] } });
  assert.equal((await plan('做一个任务看板')).engine, '本地规则');
  assert.equal(closed, 2);
});

test('fixed bilingual intent holdout covers unseen requests with no explicit app kind', async t => {
  const { classifyIntent } = await import('../dist/intent-model.mjs');
  const holdout = {
    reading: [
      '帮我记下每周翻到哪一页，以及哪几本已经读完。',
      '我总忘记借来的小说看到第几章，想存下进度。',
      'Track novels I have finished and the chapter I stopped at.',
      'Save the page I last reached in each novel.'
    ],
    board: [
      '设计稿要从排期、制作一直走到交付，想把每项工作挪到下一步。',
      '我们想跟踪谁正在做什么、哪些事项还卡在验收。',
      'A place to move work between queued, in progress and finished.',
      'Track each assignment, its owner and its stage of delivery.'
    ],
    ledger: [
      '想看看这个月工资进来之后，饭钱和车费分别花了多少。',
      '给每一笔付款留个分类，再算出月末还剩多少钱。',
      'Show me where my salary went, including rent and groceries.',
      'Categorize purchases and add up what I paid this month.'
    ],
    unrelated: [
      '夏天周末去哪玩', '推荐一首诗', '算一下 113 乘 4', '录一段很长的声音',
      'Design a gravity puzzle with bouncy balls', 'Help plan a garden watering schedule',
      'Compare my favorite tennis players', 'Create a chart of daily temperatures'
    ]
  };
  let correct = 0, abstained = 0, wrong = 0, rejected = 0;
  for (const [target, requests] of Object.entries(holdout)) {
    for (const request of requests) {
      const { kind } = classifyIntent(request);
      if (target === 'unrelated') {
        if (kind === null) rejected++;
        else t.diagnostic('unrelated accepted as ' + kind + ': ' + request);
      } else if (kind === target) {
        correct++;
      } else {
        if (kind === null) abstained++;
        else wrong++;
        t.diagnostic('expected ' + target + ', got ' + String(kind) + ' for ' + request);
      }
    }
  }
  t.diagnostic('In-domain correct ' + correct + '/12, abstained ' + abstained + ', wrong label ' + wrong +
    '. Unrelated rejected ' + rejected + '/8.');
  assert.ok(correct >= 10);
  assert.equal(wrong, 0);
  assert.equal(rejected, 8);
});

test('a request for a new domain can start a new kind and subsequent edits use the existing kind', () => {
  const changed = planLocal('换成一个整理每笔付款金额和日期的工具', seedSpec('board'));
  assert.equal(changed.engine, '本地意图分类');
  assert.equal(changed.spec.kind, 'ledger');
  assert.equal(planLocal('改成深色', changed.spec).engine, '本地规则');
});

test('compound requests do not report generating unsupported services or reverse a disabled theme', () => {
  assert.throws(() => planLocal('做一个支持云同步的任务看板'), /云同步/);
  assert.doesNotThrow(() => planLocal('做个无需登录的阅读书单'));
  const base = { ...seedSpec('ledger'), dark: true };
  assert.equal(planLocal('不要开启深色模式', base).spec.dark, false);
});

test('feature verbs can be negated or followed immediately by the next verb', () => {
  const base = seedSpec('reading');
  assert.equal(planLocal('不要开启搜索', base).spec.search, false);
  assert.equal(planLocal('做个不带统计的书单').spec.stats, false);
  const changed = planLocal('关闭搜索打开统计', base);
  assert.deepEqual(changed.spec, { ...base, search: false });
  assert.equal(planLocal('make my bookshelf dark blue').spec.dark, false);
});


test('a partially supported request cannot create a revision for either an explicit or inferred app kind', async () => {
  const previous = seedSpec('reading');
  for (const prompt of [
    '把主题改成橙色，再加一个天气提醒', '创建书单，支持搜索和人脸识别',
    '改成深色，同时支持推荐引擎', '给我的书单开启搜索，并记录每本书的当前页码'
  ]) assert.throws(() => planLocal(prompt, previous), /无法完整实现/);
  assert.equal(previous.accent, '#315f50');
  assert.throws(() => planLocal('做一个费用台账，统计余额'), /余额/);
  assert.throws(() => planLocal('做个任务看板，支持负责人'), /负责人/);
  assert.throws(() => planLocal('我总忘记借来的小说看到第几章，想存下进度。'), /第几章/);
  await assert.rejects(plan('make a board and add push notifications'), /notifications/);
  const result = planLocal('Track novels I have finished.');
  assert.equal(result.engine, '本地意图分类');
  assert.equal(result.spec.kind, 'reading');
  assert.doesNotThrow(() => planLocal('给书单加上搜索和统计'));
  assert.doesNotThrow(() => planLocal('做个无需登录的记账本，改名为「余额」'));
});
