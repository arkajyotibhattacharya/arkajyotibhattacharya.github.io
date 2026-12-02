import {readFile, writeFile, rename} from 'node:fs/promises';
import {additions, baseline, collect, render} from './publications.mjs';

const path = process.argv[2] || 'index.html';
const original = await readFile(path, 'utf8');
const {source, items} = await collect();
const added = await additions(baseline(original), items);
if (added.length) {
  const temp = path + '.new';
  await writeFile(temp, render(original, added));
  await rename(temp, path);
}
console.log(JSON.stringify({source, checked:items.length, added:added.length, titles:added.map(x=>x.title)}));
