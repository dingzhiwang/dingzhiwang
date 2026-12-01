// Convert the buildless application into a single file, including its module graph.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const dist = new URL('../dist/', import.meta.url);
const destination=process.argv[2];
if (!destination) throw new Error('用法：node tools/pack-offline.mjs <输出 HTML 文件>');
const imports={};
for (const filename of (await readdir(dist)).filter(name=>name.endsWith('.mjs')).sort()) {
  const source=(await readFile(new URL(filename,dist),'utf8'))
    .replace(/\bfrom\s+(['"])\.\/([\w-]+\.mjs)\1/g,(_match,_quote,target)=>'from "looplane/'+target+'"');
  imports['looplane/'+filename]='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
}
const css=await readFile(new URL('studio.css',dist),'utf8');
const index=(await readFile(new URL('index.html',dist),'utf8'))
  .replace('<link rel="stylesheet" href="./studio.css">',()=>'<style>'+css+'</style>')
  .replace('<script type="module" src="./studio.mjs"></script>',()=>'<script type="importmap">'+JSON.stringify({imports})+'</script><script type="module">import "looplane/studio.mjs"</script>');
await writeFile(resolve(destination),index);
