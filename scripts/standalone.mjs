import { build } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Bundle the worker as a classic Blob so opening the HTML from file:// also works.
const result = await build({ build: { write:false }, worker:{format:'iife'} });
const { output } = Array.isArray(result) ? result[0] : result;
function asset(name) {
  const item = output.find(file => file.fileName === name);
  if (!item) throw Error('Missing bundle asset ' + name);
  if (item.type === 'chunk') return item.code;
  return typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source);
}
const html = asset('index.html')
  .replace(/<script type="module" crossorigin src="\/([^"]+)"><\/script>/, (_,file) => {
    const script = asset(file).replace(/new Worker\(new URL\("\/([^"]+)",import\.meta\.url\),\{type:"module"\}\)/,
      (_match,worker) => 'new Worker(URL.createObjectURL(new Blob([' + JSON.stringify(asset(worker)) + '],{type:"text/javascript"})))');
    if (!script.includes('new Worker(URL.createObjectURL')) throw Error('Could not inline the simulation worker');
    return '<script type="module">' + script.replaceAll('</script','<\\/script') + '</script>';
  })
  .replace(/<link rel="stylesheet" crossorigin href="\/([^"]+)">/, (_,file) => '<style>' + asset(file) + '</style>');
if (!html.includes('<style>') || !html.includes('new Worker(URL.createObjectURL') || /(?:src|href)="\/assets\//.test(html)) {
  throw Error('Incomplete standalone bundle');
}
const path = process.argv[2] ?? 'dist/Civilization-Zero-Atlas.html';
await mkdir(dirname(path), {recursive:true});
await writeFile(path,html);
