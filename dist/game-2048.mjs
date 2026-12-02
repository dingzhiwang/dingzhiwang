import {limitAppTitle} from './title-edit.mjs';
// Shared by the generator, tests, and the standalone game. Keep this factory
// self-contained so exported HTML can use the identical rules without imports.
function rules2048() {
  function read2048State(raw) {
    if (!raw || typeof raw !== 'object' || (raw.game && raw.game !== '2048')) return null;
    let board = Array.isArray(raw) ? raw : (raw.board ?? raw.grid);
    if (Array.isArray(board?.cells)) {
      // Persisted classic 2048 Grid objects store columns first.
      const cells = board.cells;
      if (cells.length !== 4 || !cells.every(column => Array.isArray(column) && column.length === 4)) return null;
      board = Array.from({ length: 16 }, (_, i) => cells[i % 4][Math.floor(i / 4)]?.value ?? 0);
    } else if (Array.isArray(board) && board.length === 4 && board.every(row => Array.isArray(row) && row.length === 4)) {
      board = board.flat();
    }
    if (!Array.isArray(board) || board.length !== 16) return null;
    const numeric = Array.from(board);
    if (!numeric.some(n => n > 0) || !numeric.every(n => n === 0 ||
        (Number.isSafeInteger(n) && n >= 2 && Number.isInteger(Math.log2(n))))) return null;
    const counter = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
    const score = counter(raw.score);
    return { game: '2048', version: 1, board: numeric, score,
      best: Math.max(score, counter(raw.best ?? raw.bestScore)), moves: counter(raw.moves) };
  }

  function slide2048(board, direction) {
    if (!['up', 'down', 'left', 'right'].includes(direction)) throw new RangeError('未知移动方向。');
    const vertical = direction === 'up' || direction === 'down';
    const reverse = direction === 'right' || direction === 'down';
    const result = Array(16).fill(0);
    let gained = 0;
    for (let line = 0; line < 4; line++) {
      const index = distance => {
        const offset = reverse ? 3 - distance : distance;
        return vertical ? offset * 4 + line : line * 4 + offset;
      };
      const values = [0, 1, 2, 3].map(i => board[index(i)]).filter(n => n !== 0);
      let write = 0;
      for (let i = 0; i < values.length; i++) {
        let value = values[i];
        if (value === values[i + 1]) {
          value *= 2;
          gained += value;
          i++;
        }
        result[index(write++)] = value;
      }
    }
    return { board: result, gained, changed: result.some((n, i) => n !== board[i]) };
  }

  function spawn(board, random) {
    const empty = [];
    board.forEach((value, i) => { if (value === 0) empty.push(i); });
    if (empty.length) {
      const index = empty[Math.floor(random() * empty.length)];
      board[index] = random() < 0.9 ? 2 : 4;
    }
  }

  function newGame2048(random = Math.random, best = 0) {
    const board = Array(16).fill(0);
    spawn(board, random);
    spawn(board, random);
    return { game: '2048', version: 1, board, score: 0, best, moves: 0 };
  }

  function move2048(state, direction, random = Math.random) {
    const next = slide2048(state.board, direction);
    if (!next.changed) return state;
    spawn(next.board, random);
    const score = state.score + next.gained;
    return { ...state, board: next.board, score, best: Math.max(state.best, score), moves: state.moves + 1 };
  }

  function gameOver2048(board) {
    return !board.some((value, i) => value === 0 || (i % 4 < 3 && value === board[i + 1]) ||
      (i < 12 && value === board[i + 4]));
  }
  return { read2048State, slide2048, newGame2048, move2048, gameOver2048 };
}

export const { read2048State, slide2048, newGame2048, move2048, gameOver2048 } = rules2048();

function mount2048(rules) {
  const { read2048State, newGame2048, move2048, gameOver2048 } = rules;
  const board = document.getElementById('game-board');
  const cells = document.querySelectorAll('[data-cell]');
  const score = document.getElementById('game-score');
  const best = document.getElementById('game-best');
  const status = document.getElementById('game-status');
  const controls = document.querySelectorAll('button[data-move]');
  const restart = document.getElementById('game-restart');
  const primaryKey = 'looplane.2048.v1';
  // The sandbox supplies per-project storage. A standalone module export can
  // also open directly in a browser which only provides native localStorage.
  const stateApi = window.appState;
  let game;
  try {
    game = read2048State(stateApi?.load());
    if (!game) {
      for (const key of [primaryKey, '2048-state', '2048State', 'gameState']) {
        const json = window.localStorage?.getItem(key);
        if (json) {
          try { game = read2048State(JSON.parse(json)); } catch {}
          if (game) break;
        }
      }
    }
  } catch {}
  const fresh = !game;
  if (fresh) game = newGame2048();
  function save() {
    try {
      if (stateApi) stateApi.save(game);
      else window.localStorage.setItem(primaryKey, JSON.stringify(game));
    } catch { status.textContent = '浏览器存储不可用，本局仍可继续。'; }
  }
  function render(message) {
    for (let i = 0; i < game.board.length; i++) {
      const value = game.board[i], cell = cells[i];
      cell.textContent = value ? String(value) : '';
      cell.setAttribute('data-value', value);
      cell.setAttribute('aria-label', '第' + (Math.floor(i / 4) + 1) + '行第' + (i % 4 + 1) + '列，' + (value || '空'));
    }
    score.textContent = String(game.score);
    best.textContent = String(game.best);
    const ended = gameOver2048(game.board);
    controls.forEach(control => { control.disabled = ended; });
    status.textContent = ended ? '没有可移动的方块，本局结束。' :
      game.board.some(value => value >= 2048) ? '已合成 2048！可以继续挑战。' : message;
  }
  function move(direction) {
    const next = move2048(game, direction);
    if (next === game) {
      render('这个方向无法移动。');
      return;
    }
    const delta = next.score - game.score;
    game = next;
    render(delta ? '本次合并 +' + delta + ' 分' : '已移动');
    save();
  }
  const keys = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || !Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    move(keys[event.key]);
  });
  controls.forEach(control => control.addEventListener('click', () => {
    move(control.getAttribute('data-move'));
    board.focus();
  }));
  board.addEventListener('click', () => board.focus());
  restart.addEventListener('click', () => {
    game = newGame2048(Math.random, game.best);
    render('新的一局开始了。'); save(); board.focus();
  });
  render(fresh ? '新的一局开始了。' : '已恢复上次棋局。');
  if (fresh) save();
  board.focus();
}

const baseCSS = `
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 "Inter",system-ui,-apple-system,"PingFang SC",sans-serif}
main{width:min(100% - 32px,430px);margin:0 auto;padding:clamp(18px,5vh,54px) 0 24px}
header{display:flex;align-items:flex-end;gap:15px;justify-content:space-between}
h1{color:color-mix(in srgb,var(--accent) 45%,var(--ink));font:790 clamp(34px,8vw,64px)/.98 "Inter",system-ui,sans-serif;letter-spacing:-.065em;overflow-wrap:anywhere;margin:0}
.scores{display:flex;gap:7px;flex:none}.stat{background:var(--panel);border-radius:7px;min-width:54px;text-align:center;padding:5px 9px}
.stat span{display:block;font-size:.72rem;line-height:1.2;color:var(--sub)}.stat strong{font-size:1.18rem;font-variant-numeric:tabular-nums}
#instructions{color:var(--sub);font-size:.92rem;margin:13px 0}.board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:clamp(5px,1.4vw,9px);padding:clamp(7px,1.8vw,12px);border-radius:13px;background:color-mix(in srgb,var(--accent) 14%,var(--tray));touch-action:manipulation}
.cell{aspect-ratio:1;display:grid;place-items:center;padding:0;border-radius:7px;background:var(--empty);color:#fff8ed;font-size:clamp(22px,8vw,41px);line-height:1;font-weight:750;letter-spacing:-.045em;font-variant-numeric:tabular-nums}
.cell[data-value="2"]{background:#f4eddb;color:#4c493c}.cell[data-value="4"]{background:#e8d6ae;color:#47402e}.cell[data-value="8"]{background:color-mix(in srgb,var(--accent) 54%,#804226)}
.cell[data-value="16"]{background:#ad4627}.cell[data-value="32"]{background:#9e3841}.cell[data-value="64"]{background:#873047}
.cell[data-value="128"],.cell[data-value="256"]{background:#7a5439}.cell[data-value="512"]{background:#70582b}.cell[data-value="1024"]{background:#285d58}.cell[data-value="2048"]{background:#254e40}.cell:not([data-value="0"]):not([data-value="2"]):not([data-value="4"]):not([data-value="8"]):not([data-value="16"]):not([data-value="32"]):not([data-value="64"]):not([data-value="128"]):not([data-value="256"]):not([data-value="512"]):not([data-value="1024"]):not([data-value="2048"]){background:#3d354e;font-size:clamp(15px,5vw,26px)}
.toolbar,.pad{display:flex;align-items:center;gap:6px}.toolbar{justify-content:space-between;flex-wrap:wrap;margin-top:13px}button{font:inherit;cursor:pointer;border:1px solid var(--edge);border-radius:7px;color:var(--ink);background:var(--panel);min-height:42px}
.pad button{width:42px;font-size:1.22rem;line-height:1}button:hover{background:var(--hover)}button:disabled{opacity:.5;cursor:default}
#game-restart{padding:0 13px;border-color:var(--ink);background:var(--ink);color:var(--bg);font-size:.86rem;font-weight:650}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.board:focus:not(:focus-visible){outline:none}
#game-status{min-height:1.4em;color:var(--sub);font-size:.85rem;margin:10px 0 0}
@media(max-height:620px) and (min-width:480px){main{max-width:335px;padding-top:15px}h1{font-size:40px}.cell{font-size:30px}}
@media(max-width:350px){main{width:calc(100% - 18px)}.pad button{width:34px}.stat{min-width:43px}}
`;

function text(value, fallback, length) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0,length) : fallback;
}
function escape(value) {
  return value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

export function create2048Html({ title, accent, theme, instructions } = {}) {
  const heading = escape(limitAppTitle(title,'2048'));
  const note = escape(text(instructions,'用方向键或下方按钮移动方块，相同数字碰撞后合并。',150));
  const color = typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#b95a31';
  const colors = theme === 'dark'
    ? '--bg:#1e221f;--ink:#f7f2df;--sub:#c0c5b8;--panel:#303730;--tray:#383b35;--empty:#52564b;--edge:#626756;--hover:#414a3c'
    : '--bg:#faf7ee;--ink:#343c32;--sub:#62675a;--panel:#eeeee0;--tray:#a6a796;--empty:#c4c5b4;--edge:#c6c8b8;--hover:#e3e5d5';
  const tiles = Array.from({length:16}, (_, i) => '<div class="cell" role="gridcell" data-cell="'+i+'" data-value="0"></div>').join('');
  const arrows = [['left','左','←'],['up','上','↑'],['down','下','↓'],['right','右','→']]
    .map(([dir,label,glyph])=>'<button type="button" data-move="'+dir+'" aria-label="向'+label+'移动">'+glyph+'</button>').join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Looplane · 已验证的 2048 规则组件"><title>'+heading+'</title><style>:root{'+colors+';--accent:'+color+'}'+baseCSS+'</style></head><body><main><header><h1>'+heading+'</h1><div class="scores"><div class="stat"><span>分数</span><strong id="game-score">0</strong></div><div class="stat"><span>最高分</span><strong id="game-best">0</strong></div></div></header><p id="instructions">'+note+'</p><div class="board" id="game-board" role="grid" tabindex="0" aria-label="2048 棋盘，按方向键移动">'+tiles+'</div><div class="toolbar"><div class="pad" role="group" aria-label="移动方块">'+arrows+'</div><button type="button" id="game-restart">重新开始</button></div><p id="game-status" role="status"></p></main><script>('+mount2048.toString()+')(('+rules2048.toString()+')());</script></body></html>';
}
