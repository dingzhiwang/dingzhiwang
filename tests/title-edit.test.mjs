import test from 'node:test';
import assert from 'node:assert/strict';
import {renameAppTitle, readAppTitle} from '../dist/title-edit.mjs';
import {create2048Html} from '../dist/game-2048.mjs';
import {renderTaskApp} from '../dist/task-app.mjs';

const generated=(html,extra={})=>({kind:'generated',title:'Original',html,...extra});
const fixed='<title>Original</title><h1>Original</h1>';

test('V4 2048 with no body heading gains a visible title and keeps its board, score and restart code exactly',()=>{
  const html='<!DOCTYPE html>\n<html lang="en"><head>\n    <title>2048 Game</title>\n    <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n    <div id="game-container"><div id="score">Score: 0</div><div id="grid"><!-- Tiles will be generated here --></div><button id="restart">Restart</button></div>\n    <script src="script.js"></script>\n</body></html>';
  const old=generated(html,{title:'2048 Game'});
  const result=renameAppTitle(old,'2048 周末赛');
  assert.equal(result.html,html.replace('2048 Game','2048 周末赛').replace('<body>','<body><h1>2048 周末赛</h1>'));
  assert.equal(old.html,html);
});

test('generated components preserve every byte outside their two labels and allow sixty Unicode code points',()=>{
  for(const [kind,create,config] of [['2048',create2048Html,{theme:'dark',instructions:'自定义玩法说明'}],['tasks',renderTaskApp,{priority:true,initialTasks:['Original']}]]){
    config.title='Original';
    const html=create(config),old=generated(html,{component:{kind,config,mode:'model'},behavior:kind});
    const title='棋'.repeat(59)+'🌟';
    const result=renameAppTitle(old,title);
    assert.equal(result.title,title);
    assert.equal(result.component.config.title,title);
    assert.equal(result.component.config.theme,config.theme);
    assert.equal(old.component.config.title,'Original');
    assert.equal(result.behavior,kind);
    assert.equal(result.html,html.replace('<title>Original</title>','<title>'+title+'</title>').replace('<h1>Original</h1>','<h1>'+title+'</h1>'));
  }
});

test('markup-looking strings in scripts, attributes, style, comments, textarea, SVG and nested templates stay untouched',()=>{
  const lead='<html><head><!-- <title>fiction</title> -->'+
    '<script>const trap="<title>fiction</title><h1>fiction</h1>";const quote="const APP_TITLE=42";</script>'+
    '<style>.x:before{content:"<h1>fiction</h1>"}</style>';
  const tail='<div title="attr > <h1>"></div><textarea><h1>fiction</h1></textarea><svg><title>fiction</title></svg>'+
    '<template><template><h1>fiction</h1></template><h1>fiction</h1></template>';
  const actual='<h1 class="primary"><span aria-hidden="true">◆</span><strong>  Original </strong><button>帮助</button></h1>';
  const source=lead+'<title>Original</title></head><body>'+tail+actual+'<p>Original</p></body></html>';
  const title='A & B <新>';
  const result=renameAppTitle(generated(source),title);
  assert.equal(result.html,source.replace('<title>Original</title>','<title>A &amp; B &lt;新&gt;</title>').replace('  Original </strong>','  A &amp; B &lt;新&gt; </strong>'));
  assert.equal(readAppTitle(source),'Original');
  assert.equal(readAppTitle(result.html),title);
  assert.equal(readAppTitle(lead+tail),'');
});

test('readAppTitle decodes once and ignores a non-document SVG title',()=>{
  assert.equal(readAppTitle('<svg><title>skip</title></svg><TITLE class="a"> A &amp;amp; &#x42; &#67; </title>'),'A &amp; B C');
  assert.equal(readAppTitle('<div data-text="<title>fake</title>">No title</div>'),'');
  assert.equal(readAppTitle(null),'');
});

test('literal page title variables, direct DOM writes and heading element aliases are editable without touching other strings',()=>{
  const source=[
    "const APP_TITLE='Old dynamic title';",
    "const heading=document.querySelector('h1');",
    'heading.textContent=APP_TITLE;',
    'document.title="Old tab";',
    "document.getElementById('page-title').innerText='Old visible';",
    "const list=['Original','Old dynamic title','Old tab'];",
    "// const APP_TITLE='Comment'; document.title='String lie';",
    'const template=\x60document.title="Fake"; ${\x60fake nested\x60}\x60;',
    'const regex=/const APP_TITLE="also fake"/;'
  ].join('\n');
  const html='<title>Original</title><h1 id="page-title">Original</h1><script>'+source+'</script>';
  const title='A "</script>" B',quoted='"A \\"\\u003c/script\\u003e\\" B"';
  const result=renameAppTitle(generated(html),title);
  const expectedScript=source.replace("'Old dynamic title';",quoted+';').replace('"Old tab";',quoted+';').replace("'Old visible';",quoted+';');
  assert.equal(result.html.split('<script>')[1],expectedScript+'</script>');
  assert.equal(readAppTitle(result.html),title);
});

test('a shared string used by a title and a storage key keeps its non-title use',()=>{
  for(const name of ['key','APP_TITLE']){
    const code="const "+name+"='Original';document.querySelector('h1').textContent="+name+";localStorage.setItem("+name+",'updated');";
    const result=renameAppTitle(generated(fixed+'<script>'+code+'</script>'),'New');
    assert.ok(result.html.includes(code.replace('textContent='+name,'textContent="New"')));
  }
});

test('an identified title receiving a computed value or a markup rewrite prevents a partial rename',()=>{
  for(const code of ["document.querySelector('h1').textContent=sections[current]","document.title='Game '+score","document.querySelector('h1').innerHTML='<span>Old</span>'"]){
    const app=generated(fixed+'<script>'+code+'</script>');
    assert.throws(()=>renameAppTitle(app,'Updated'),/无法单独改名/);
    assert.equal(app.title,'Original');
    assert.ok(app.html.includes(code));
  }
});

test('hidden headings and incidental subheadings survive changes to an explicit app title',()=>{
  for(const visible of ['<p id="app-title">Original</p>','<div role="heading" aria-level="1">Original</div>','<h2>Original</h2>']){
    const html='<title>Original</title><section hidden><h1>Hidden</h1></section><h2>任务统计</h2>'+visible;
    const result=renameAppTitle(generated(html),'New');
    assert.equal(result.html,html.replace('<title>Original</title>','<title>New</title>').replace(visible,visible.replace('Original','New')));
  }
});

test('HTML fragments without a title preserve existing controls, template specs keep their metadata, invalid inputs fail',()=>{
  const html='<button id="change">游戏</button><script>let score=0;</script>';
  assert.equal(renameAppTitle(generated(html),'新游戏').html,'<title>新游戏</title><h1>新游戏</h1>'+html);
  const board={kind:'board',title:'旧',lanes:['任务','完成'],priority:true};
  assert.deepEqual(renameAppTitle(board,'新'),{...board,title:'新'});
  assert.equal(board.title,'旧');
  assert.throws(()=>renameAppTitle(board,'x'.repeat(61)),/60/);
  assert.throws(()=>renameAppTitle(generated('<title>unclosed<body><button>game'), '新'),/无法单独改名/);
});

test('every application renderer and component model configuration retain sixty code points after later edits',async()=>{
  const {compile}=await import('../dist/compiler.mjs');
  const {compileCustom}=await import('../dist/custom-view.mjs');
  const {normalizeCustom}=await import('../dist/custom.mjs');
  const {buildInteractiveApp}=await import('../dist/interactive-apps.mjs');
  const full='📚'.repeat(59)+'🌟';
  for(const kind of ['2048','tasks']){
    const learned=await buildInteractiveApp({kind,mode:'model',prompt:'制作小工具',signal:new AbortController().signal,
      generate:async()=>JSON.stringify({title:full+'尾',theme:'dark'})});
    assert.equal(learned.spec.title,full);
    const changed=await buildInteractiveApp({kind,mode:'quick',prompt:'改为浅色模式',previous:learned.spec});
    assert.equal(changed.spec.title,full);
    assert.equal(readAppTitle(changed.spec.html),full);
  }
  for(const kind of ['reading','board','ledger']){
    const html=compile({kind,title:full+'尾'});
    assert.equal(readAppTitle(html),full);
  }
  const custom={kind:'custom',title:full,fields:[{key:'f_a',type:'text',label:'名称'}]};
  assert.equal(normalizeCustom(custom).title,full);
  assert.equal(readAppTitle(compileCustom(custom)),full);
  assert.throws(()=>normalizeCustom({...custom,title:full+'尾'}),/名称/);
});
test('a title-like identifier used only for storage stays byte-for-byte untouched',()=>{
  const script="<script>const APP_TITLE='workspace';localStorage.setItem(APP_TITLE,'ok');</script>";
  const previous={kind:'generated',title:'Old',html:'<html><head><title>Old</title></head><body><h1>Old</h1>'+script+'</body></html>'};
  assert.ok(renameAppTitle(previous,'New').html.includes(script));
});
