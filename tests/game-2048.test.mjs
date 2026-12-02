import test from 'node:test';
import assert from 'node:assert/strict';
import { create2048Html, read2048State, slide2048, move2048, newGame2048, gameOver2048 } from '../dist/game-2048.mjs';

const layout = (...cells) => [...cells, ...Array(16 - cells.length).fill(0)];
const state = board => read2048State({board,score:8,best:11,moves:3});

test('opening creates exactly two separate tiles, restart resets score and preserves best', () => {
  const series = [0, 0, 0.999, 0.99];
  const opened = newGame2048(() => series.shift(), 116);
  assert.equal(opened.board[0], 2);
  assert.equal(opened.board[15], 4);
  assert.equal(opened.board.filter(Boolean).length, 2);
  assert.deepEqual([opened.score, opened.moves, opened.best], [0, 0, 116]);
});

test('compresses before merging once per tile and sums each produced tile for score', () => {
  const input = layout(2,2,2,2, 2,2,4,0, 2,0,2,0, 2,4,4,2);
  const result = slide2048(input,'left');
  assert.deepEqual(result.board, [4,4,0,0, 4,4,0,0, 4,0,0,0, 2,8,2,0]);
  assert.equal(result.gained, 24);
  assert.deepEqual(input, [2,2,2,2, 2,2,4,0, 2,0,2,0, 2,4,4,2]);
  assert.deepEqual(slide2048(layout(2,2,2), 'right').board, layout(0,0,2,4));
});

test('all four directions merge toward the requested edge', () => {
  const grid = [0,2,0,0, 2,2,0,0, 0,4,0,0, 0,0,0,0];
  assert.deepEqual(slide2048(grid,'left').board,[2,0,0,0, 4,0,0,0, 4,0,0,0, 0,0,0,0]);
  assert.deepEqual(slide2048(grid,'right').board,[0,0,0,2, 0,0,0,4, 0,0,0,4, 0,0,0,0]);
  assert.deepEqual(slide2048(grid,'up').board,[2,4,0,0, 0,4,0,0, 0,0,0,0, 0,0,0,0]);
  assert.deepEqual(slide2048(grid,'down').board,[0,0,0,0, 0,0,0,0, 0,4,0,0, 2,4,0,0]);
});

test('only a changed board spawns, increments moves and adds actual merge score', () => {
  const previous = state(layout(2,2));
  const next = move2048(previous,'left',()=>0);
  assert.deepEqual(next.board,layout(4,2));
  assert.deepEqual([next.score,next.best,next.moves],[12,12,4]);
  assert.deepEqual(previous.board,layout(2,2));
  const unchanged = move2048(next,'left',()=>assert.fail('ineffective move used randomness'));
  assert.equal(unchanged,next);
  const slideOnly = move2048(unchanged,'down',()=>0);
  assert.equal(slideOnly.score,12);
  assert.equal(slideOnly.board.filter(Boolean).length,3);
});

test('a full board ends only when no neighbors can merge', () => {
  const full=[2,4,2,4,4,2,4,2,2,4,2,4,4,2,4,2];
  assert.equal(gameOver2048(full),true);
  assert.equal(gameOver2048([...full.slice(0,-1),4]),false);
  assert.equal(gameOver2048(layout(2048,2)),false);
});

test('loads current saves and compatible prior flat, matrix, or classic grid saves', () => {
  const board=layout(2,0,4);
  assert.deepEqual(read2048State({board}).board,board);
  const grid=[board.slice(0,4),board.slice(4,8),board.slice(8,12),board.slice(12)];
  assert.deepEqual(read2048State({grid,score:48,bestScore:100}).board,board);
  const columns=Array.from({length:4},(_,col)=>grid.map(row=>row[col]?{value:row[col]}:null));
  assert.deepEqual(read2048State({grid:{cells:columns}}).board,board);
  assert.equal(read2048State({board,score:48,bestScore:100}).best,100);
  for(const raw of [{game:'other',board},{board:layout(3)}, {board:Array(16)}, {board:Array(16).fill(0)}, {board:[2]}])
    assert.equal(read2048State(raw),null);
});

test('theme and copy are customizable, rules remain present in independently usable HTML', () => {
  const html=create2048Html({title:'晨光 <2048>',accent:'#7788aa',theme:'dark',instructions:'用方向键合并。'});
  assert.match(html,/<h1>晨光 &lt;2048&gt;<\/h1>/);
  assert.match(html,/--bg:#1e221f/);assert.match(html,/--accent:#7788aa/);
  assert.match(html,/用方向键合并。/);
  assert.equal((html.match(/role="gridcell"/g)||[]).length,16);
  assert.match(html,/window\.localStorage\.setItem/);
  assert.doesNotMatch(html,/https?:\/\//i);
});
