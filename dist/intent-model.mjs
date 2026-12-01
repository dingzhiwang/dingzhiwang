// Labeled examples fit a small TF–IDF nearest-neighbor model once per session.
// "other" supplies counterexamples to reduce matches on shared domain vocabulary.
const samples = {
  reading: [
    '想记录每本书最后翻到的页码', '整理读完的小说和还没读的小说', '保存每本读物的作者和阅读进度',
    '哪些作品看完了哪些才看到一半', '记下最近在看的几本小说和章节', '给借来的图书留下笔记',
    '我有一份想看的作品清单', '记录已读和未读的图书', '每一本读物存下作者和上次读到的位置',
    '保存最近的读后感和摘抄', '能标记我想读和正在读的作品', '统计本月看完几本和看了多少页', '下回接着上次的页数继续看', '阅读时忘记读到第几页',
    'log novels that I finish', 'remember the last page of every novel', 'organize volumes by author and progress',
    'list titles I want to read next', 'note down a chapter number and pages read', 'catalog my personal collection of novels',
    'store author names and mark each title as finished', 'keep track of unread titles and pages',
    'jot down quotes from the latest novel', 'remember where I stopped in each chapter'
  ],
  board: [
    '跟踪每项工作的负责人和完成阶段', '把卡片从排队移到制作再移到验收', '管理进度和交付',
    '把正在做的事项分给不同同事', '拖动卡片到下一阶段', '追踪哪些工作阻塞了排期',
    '工作项按准备中和进行中分组', '团队协作跟进每个环节', '按进度整理待处理事项',
    '标出未开始和已经交付的需求', '看看每个人手里正忙着哪些事', '把项目拆成条目并跟踪状态',
    'move work items between stages', 'track the owner of each assignment', 'organize a team delivery pipeline',
    'move cards from backlog into review', 'see who is working on which assignment', 'manage work in progress and mark items done',
    'track team deliverables and blockers', 'queue incoming assignments then move them into production',
    'show progress for each work item', 'assign work to teammates and review completed items'
  ],
  ledger: [
    '分类记录每笔付款和收入', '想知道这个月到底花了多少钱', '记录饭钱车费和工资',
    '把房租菜钱按类别合计', '把每次花的钱登记下来', '看每个月进了多少钱又花了多少',
    '做一张日常收入和付款流水', '月底看余额和各个项目的花销', '记录每张小票上的金额',
    '比较每天的伙食费和打车费', '算一算生活费还剩多少', '整理收入与付款金额和日期',
    'log purchases with amounts and dates', 'total payments and income each month', 'compare salary with rent and groceries',
    'track money in and money out', 'record what I paid and how much I earned', 'categorize purchases by merchant',
    'see how much cash remains after bills', 'sort receipts into food and travel', 'sum the amounts on my receipts',
    'see where all my money went this month'
  ],
  other: [
    '生成一段奇幻小说', '推荐好看的电影', '帮我翻译这一章的文字', '绘制一张路线地图',
    '我想制作一个射击游戏', '做个聊天机器人', '记录每天浇花的时间', '生成天气预报',
    '计算定积分', '给同事写一封邮件', '查找航班和酒店', '用相机识别植物',
    '把这段话改成诗歌', '追踪跑步距离和心率', '保存锻炼时的步数和用时', '每天保存花园的温度', '计算收入所得税税率',
    'write the first chapter of a fantasy novel', 'translate pages into French', 'recommend places for a holiday',
    'make an arcade game', 'forecast the weather', 'create a workout routine', 'send an email to the team',
    'compose a short melody', 'find the fastest route for a road trip', 'calculate my tax rate',
    'draw a poster for a concert', 'summarize a legal document', 'track water intake and workouts',
    'make a bookings calendar', 'list ingredients for a dinner recipe'
  ]
};

const commonWords = new Set(('a an the my your we our their for in to by from of on at with that which it this i me ' +
  'want need app build create make give do please can help would like and is are be as each every how compare show see organize save').split(' '));

function features(text) {
  const terms = new Map();
  function add(key, weight) {
    // Repeating a generic term should not dominate a short request.
    terms.set(key, Math.max(terms.get(key) || 0, weight));
  }
  const words = text.normalize('NFKC').toLowerCase().match(/[a-z]+|[\p{Script=Han}]+/gu) || [];
  for (const word of words) {
    if (/^[a-z]/.test(word)) {
      if (commonWords.has(word) || word.length < 2) continue;
      add('w:' + word, 1.8);
      const padded = '^' + word + '$';
      for (let i = 0; i + 3 <= padded.length; i++) add('e:' + padded.slice(i, i + 3), 0.72);
    } else {
      for (let i = 0; i < word.length; i++) {
        add('c:' + word[i], 0.42);
        for (const width of [2, 3]) {
          if (i + width <= word.length) add('c:' + word.slice(i, i + width), 1);
        }
      }
    }
  }
  return terms;
}

function fit() {
  const frequency = new Map();
  const docs = [];
  for (const [kind, phrases] of Object.entries(samples)) {
    for (const phrase of phrases) {
      const terms = features(phrase);
      for (const key of terms.keys()) frequency.set(key, (frequency.get(key) || 0) + 1);
      docs.push({ kind, terms });
    }
  }
  const idf = new Map();
  for (const [key, count] of frequency) idf.set(key, 1 + Math.log((1 + docs.length) / (1 + count)));

  function vectorize(terms) {
    const vector = new Map();
    let squareLength = 0;
    for (const [key, weight] of terms) {
      // Unknown text contributes to the denominator so a single shared word
      // inside a long unrelated request does not get a perfect cosine score.
      const value = weight * (idf.get(key) || Math.log(1 + docs.length) + 1);
      squareLength += value * value;
      if (idf.has(key)) vector.set(key, value);
    }
    const length = Math.sqrt(squareLength) || 1;
    for (const [key, value] of vector) vector.set(key, value / length);
    return vector;
  }

  const vectors = docs.map(({ kind, terms }) => ({ kind, vector: vectorize(terms) }));
  return text => {
    const query = vectorize(features(text));
    const scores = Object.fromEntries(Object.keys(samples).map(kind => [kind, []]));
    for (const { kind, vector } of vectors) {
      let cosine = 0;
      for (const [term, weight] of query) cosine += weight * (vector.get(term) || 0);
      scores[kind].push(cosine);
    }
    // Two neighbors must corroborate a domain; one very similar phrase still
    // has more influence than a weaker second neighbor.
    const ranked = Object.entries(scores).map(([kind, neighbors]) => {
      neighbors.sort((a, b) => b - a);
      return { kind, score: neighbors[0] * 0.72 + neighbors[1] * 0.28 };
    }).sort((a, b) => b.score - a.score);
    const [first, second] = ranked;
    const margin = first.score - second.score;
    return {
      kind: first.kind !== 'other' && first.score >= 0.105 && margin >= 0.042 ? first.kind : null,
      similarity: first.score,
      margin
    };
  };
}

let predict;
export function classifyIntent(text) {
  predict ||= fit();
  return predict(String(text));
}
