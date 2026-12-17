// Liest den Turnierbaum der Darts-WM 2027 von Wikipedia und schreibt data/results.json.
// Aufruf: node scripts/update.mjs            (lädt von Wikipedia)
//         node scripts/update.mjs datei.txt  (liest Wikitext aus einer Datei, zum Testen)
import { readFile, writeFile } from 'node:fs/promises';
import { PAGE, build } from '../js/wiki.js';

const API = `https://en.wikipedia.org/w/api.php?action=parse&page=${PAGE}&prop=wikitext&format=json&formatversion=2`;
const OUT = new URL('../data/results.json', import.meta.url);

async function loadWikitext() {
  if (process.argv[2]) return readFile(process.argv[2], 'utf8');
  const res = await fetch(API, { headers: { 'User-Agent': 'DartsWM27-App/1.0 (hobby project; GitHub Actions)' } });
  if (!res.ok) throw new Error('Wikipedia antwortet mit ' + res.status);
  const j = await res.json();
  if (!j?.parse?.wikitext) throw new Error('Kein Wikitext erhalten');
  return j.parse.wikitext;
}

const text = await loadWikitext();
const next = build(text);
const matches = next.matches;
let old = null;
try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
const same = old && JSON.stringify({ matches: old.matches, hc: old.hc }) === JSON.stringify(next);
const played = Object.values(matches).filter(m => m.x !== undefined).length;
if (same) {
  console.log(`Keine Änderung (${played} Spiele mit Ergebnis).`);
} else {
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), source: `https://en.wikipedia.org/wiki/${PAGE}`, ...next }, null, 1) + '\n');
  console.log(`Aktualisiert: ${played} Spiele mit Ergebnis.`);
}
