// Liest den Turnierbaum der Darts-WM 2027 von Wikipedia und schreibt data/results.json.
// Aufruf: node scripts/update.mjs            (lädt von Wikipedia)
//         node scripts/update.mjs datei.txt  (liest Wikitext aus einer Datei, zum Testen)
import { readFile, writeFile } from 'node:fs/promises';

const PAGE = '2027_PDC_World_Darts_Championship';
const API = `https://en.wikipedia.org/w/api.php?action=parse&page=${PAGE}&prop=wikitext&format=json&formatversion=2`;
const OUT = new URL('../data/results.json', import.meta.url);
const BO = [5, 5, 7, 7, 9, 11, 13];

async function loadWikitext() {
  if (process.argv[2]) return readFile(process.argv[2], 'utf8');
  const res = await fetch(API, { headers: { 'User-Agent': 'DartsWM27-App/1.0 (hobby project; GitHub Actions)' } });
  if (!res.ok) throw new Error('Wikipedia antwortet mit ' + res.status);
  const j = await res.json();
  if (!j?.parse?.wikitext) throw new Error('Kein Wikitext erhalten');
  return j.parse.wikitext;
}

// [[Link|Text]] -> Text, [[Text]] -> Text, HTML-Entities und Fett/Kursiv entfernen
const clean = s => s
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/'''?/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/<[^>]+>/g, '')
  .trim();

// Inhalt eines Vorlagenaufrufs ab Position start bis zur passenden schließenden Klammer
function block(text, start) {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; }
    else if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (depth === 0) return text.slice(start, i + 1); }
  }
  return text.slice(start);
}

// Parameter "| RD1-team01 = ..." eines Turnierbaums lesen
function params(b) {
  const p = {};
  const re = /\|\s*(RD\d+-(?:team|score|seed)\d+)\s*=\s*([^\n]*?)(?=\s*\|\s*RD\d+-|\n|$)/g;
  let m;
  while ((m = re.exec(b))) p[m[1].replace(/(\D)0+(\d)/, '$1$2')] = m[2].trim();
  return p;
}

function team(v) {
  if (!v) return null;
  let icon = v.match(/\{\{\s*flagicon\s*\|\s*([A-Z]{3})[^}]*\}\}/i);
  v = v.replace(/\{\{\s*flagicon[^}]*\}\}/gi, '');
  const f = v.match(/\{\{\s*PDCFlag\s*\|([^}]*)\}\}/i);
  let name = '', avg, flag;
  if (f) {
    const parts = f[1].split('|');
    for (const part of parts) {
      const [k, ...rest] = part.split('=');
      if (rest.length) {
        const val = rest.join('=').trim();
        if (k.trim() === 'avg') avg = parseFloat(val);
        else if (k.trim() === 'txt') name = val;
        else if (k.trim() === 'flag') flag = val;
      } else if (!name) name = part;
    }
  } else name = v;
  name = clean(name);
  if (!name) return null;
  return { name, avg: Number.isFinite(avg) && avg > 30 && avg < 140 ? avg : undefined, flag: flag || icon?.[1] };
}
const score = v => { const s = clean(v || ''); return /^\d{1,2}$/.test(s) ? +s : undefined; };

function parse(text) {
  const matches = {};
  // Acht Sektionen mit je 16 Spielern (Runde 1 bis 4), in Reihenfolge der Seite
  const starts = [...text.matchAll(/\{\{#invoke:bracket\|16TeamBracket/g)].map(m => m.index);
  if (starts.length !== 8) throw new Error(`Erwartet 8 Sektionen, gefunden ${starts.length}`);
  starts.forEach((st, s) => {
    const p = params(block(text, st));
    for (let r = 1; r <= 4; r++) {
      const n = 16 >> (r - 1); // Spieler in dieser Runde der Sektion
      for (let t = 1; t <= n; t += 2) {
        const i = s * (n / 2) + (t - 1) / 2;
        put(matches, r - 1, i, p, r, t);
      }
    }
  });
  // Viertelfinale bis Finale
  const fs = text.search(/\{\{8TeamBracket/);
  if (fs >= 0) {
    const p = params(block(text, fs));
    for (let r = 1; r <= 3; r++) {
      const n = 8 >> (r - 1);
      for (let t = 1; t <= n; t += 2) put(matches, r + 3, (t - 1) / 2, p, r, t);
    }
  }
  return matches;
}

function put(matches, round, i, p, r, t) {
  const a = team(p[`RD${r}-team${t}`]), b = team(p[`RD${r}-team${t + 1}`]);
  if (!a && !b) return;
  const m = { a: a?.name, b: b?.name };
  let x = score(p[`RD${r}-score${t}`]), y = score(p[`RD${r}-score${t + 1}`]);
  const need = (BO[round] + 1) / 2;
  // Nur gültige Endstände übernehmen: Sieger hat genau die nötigen Sätze
  if (x !== undefined && y !== undefined && Math.max(x, y) === need && Math.min(x, y) < need) {
    m.x = x; m.y = y;
    if (a?.avg) m.aa = a.avg;
    if (b?.avg) m.ab = b.avg;
  }
  if (a?.flag) m.fa = a.flag;
  if (b?.flag) m.fb = b.flag;
  matches[`${round}-${i}`] = m;
}

function checkout(text) {
  const line = text.match(/\|\s*high_checkout\s*=([^\n]*)/);
  if (!line) return undefined;
  const v = line[1].match(/'''(\d{2,3})'''/) || line[1].match(/\b(1\d{2})\b/);
  if (!v) return undefined;
  const by = [...line[1].matchAll(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g)].map(m => m[1].trim());
  return { v: +v[1], by };
}

// Namen vergleichbar machen (Akzente, Apostrophe, Groß/klein)
const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`]/g, "'").replace(/ł/g, 'l').toLowerCase().trim();

// Spielplan-Tabellen: Spielnummer, Spieler und Satzergebnisse (Legs pro Satz)
function schedule(text) {
  const a = text.indexOf('==Schedule=='), b = text.indexOf('==Draw==');
  if (a < 0 || b < 0) return [];
  const rows = [];
  for (const line of text.slice(a, b).split('\n')) {
    const no = line.match(/^\|\s*'''(\d{1,3})'''/);
    if (!no) continue;
    const cells = line.split('||').map(c => c.trim());
    const si = cells.findIndex(c => /dart score/.test(c));
    if (si < 1) continue;
    const name = c => clean(c.replace(/\s+\d{2,3}\.\d{1,2}\s*$/, '')).replace(/\s+\d{2,3}\.\d{1,2}$/, '');
    const sets = cells.slice(si + 1).map(c => c.match(/dart score\|(\d+)\|(\d+)/)).filter(Boolean).map(m => [+m[1], +m[2]]);
    rows.push({ no: +no[1], p1: name(cells[si - 1]), p2: name(cells[si + 1] || ''), sets });
  }
  return rows;
}

// Turnierbericht: Sätze, in denen beide Spieler vorkommen (englisch, von Wikipedia)
function report(text) {
  const a = text.indexOf('==Summary=='), b = text.indexOf('==Schedule==');
  if (a < 0 || b < 0) return [];
  const plain = text.slice(a, b)
    .replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '')
    .replace(/\{\{[^{}]*\}\}/g, '').replace(/^=+.*=+$/gm, '');
  return clean(plain).split(/(?<=[.!?]["”]?)\s+(?=[A-Z„"])/).map(s => s.trim()).filter(s => s.length > 20);
}

const text = await loadWikitext();
const matches = parse(text);
const r1 = Object.keys(matches).filter(k => k.startsWith('0-') && matches[k].a && matches[k].b).length;
if (r1 < 64) throw new Error(`Nur ${r1} Erstrunden-Spiele erkannt, Datei bleibt unverändert`);

// Satzergebnisse und Spielnummer den Spielen im Turnierbaum zuordnen
const sentences = report(text);
const last = n => norm(n).split(' ').slice(-1)[0];
for (const row of schedule(text)) {
  const [p1, p2] = [norm(row.p1), norm(row.p2)];
  for (const m of Object.values(matches)) {
    const [a, b] = [norm(m.a), norm(m.b)];
    if (!a || !b) continue;
    const same = a === p1 && b === p2, swap = a === p2 && b === p1;
    if (!same && !swap) continue;
    m.no = row.no;
    if (m.x !== undefined && row.sets.length) m.sets = swap ? row.sets.map(([x, y]) => [y, x]) : row.sets;
  }
}
for (const m of Object.values(matches)) {
  if (m.x === undefined || !m.a || !m.b) continue;
  const la = last(m.a), lb = last(m.b);
  const hit = sentences.filter(s => { const n = norm(s); return n.includes(la) && n.includes(lb); });
  if (hit.length) m.txt = hit.join(' ').slice(0, 900);
}

const next = { matches, hc: checkout(text) };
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
