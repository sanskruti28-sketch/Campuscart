import { readdir, readFile, writeFile } from 'node:fs/promises';
const sources = (await readdir('.')).filter((name) => name.endsWith('.md'));
const entries = [];
for (const source of sources) {
  const text = await readFile(source, 'utf8');
  for (const [, id, scenario, result] of text.matchAll(
    /^\| ((?:API|DB|E2E|PAY|ADM|INT|SEC|DEP)-\d{2}) \| ([^|\n]+) \|(?: ([^|\n]+) \|)?\s*$/gm,
  )) {
    entries.push({
      id,
      source,
      requirement: [scenario, result].filter(Boolean).join(': '),
      status: 'NOT_STARTED',
      tests: [],
      evidence: [],
    });
  }
}
if (new Set(entries.map((e) => e.id)).size !== 111 || entries.length !== 111)
  throw Error('Expected 111 unique criteria');
const path = 'tests/acceptance-manifest.json';
if (process.argv.includes('--init'))
  await writeFile(path, JSON.stringify(entries, null, 2) + '\n', { flag: 'wx' });
else {
  const saved = JSON.parse(await readFile(path, 'utf8'));
  if (
    saved.length !== entries.length ||
    entries.some(
      (e) => !saved.some((s) => s.id === e.id && s.source === e.source && s.requirement === e.requirement),
    )
  )
    throw Error('Acceptance manifest differs from specifications');
}
console.log('111 acceptance criteria accounted for; coverage inventory only.');
