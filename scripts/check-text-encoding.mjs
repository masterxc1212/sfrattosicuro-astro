// Controllo e riparazione della codifica dei testi (lettere accentate, trattini, caratteri nulli).
//   node scripts/check-text-encoding.mjs         -> solo controllo
//   node scripts/check-text-encoding.mjs --fix   -> ripara cio' che e' certo (usato da "prebuild")
// Ripara solo i casi univoci. Se resta un carattere illeggibile (U+FFFD) esce con codice 1:
// la pubblicazione si ferma e resta online la versione precedente del sito.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOTS = ['src/data']; // contenuti pubblicati: articoli, servizi, sedi
const EXT = new Set(['.ts', '.js', '.mjs', '.json', '.astro', '.md', '.html']);
const BAD = '\uFFFD';
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const cp1252 = new TextDecoder('windows-1252');

const validUtf8 = (b) => { try { strict.decode(b); return true; } catch { return false; } };

// Byte non UTF-8 = testo salvato in Windows-1252: si convertono solo quelli.
export function decodeBytes(buf) {
  if (validUtf8(buf)) return { text: strict.decode(buf), converted: 0 };
  const out = [];
  let converted = 0;
  let start = 0;
  let i = 0;
  while (i < buf.length) {
    const b = buf[i];
    const len = b < 0x80 ? 1 : b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 0;
    if (len === 1 || (len && i + len <= buf.length && validUtf8(buf.subarray(i, i + len)))) { i += len; continue; }
    out.push(strict.decode(buf.subarray(start, i)), cp1252.decode(buf.subarray(i, i + 1)));
    converted++;
    i++;
    start = i;
  }
  out.push(strict.decode(buf.subarray(start)));
  return { text: out.join(''), converted };
}

// Testo UTF-8 riletto per errore come Windows-1252 (es. "Ã¨" al posto di "è").
const MOJIBAKE = [...'àèéìíòóùúÀÈÉÌÒÙ’‘“”–—…€«»°§'].map((c) => [cp1252.decode(new TextEncoder().encode(c)), c]);
// Caratteri di controllo rimasti da trattini e virgolette tipografiche troncati (U+2014 -> 0x14).
const TRUNCATED = { '\x13': '–', '\x14': '—', '\x18': '‘', '\x19': '’', '\x1c': '“', '\x1d': '”' };
// Parole in cui la lettera perduta e' una sola possibile. I casi dubbi (S?, sar?, " ? ") NON sono inclusi.
const WORDS = [
  [/(?<![\p{L}])((?:per|poi|affin|fin|ben|anzi|giac|non)ch)\uFFFD(?![\p{L}])/giu, 'é'],
  [/(?<![\p{L}])(pu|per|ci)\uFFFD(?![\p{L}])/giu, 'ò'],
  [/(?<![\p{L}])(cio)\uFFFD(?![\p{L}])/giu, 'è'],
  [/(?<![\p{L}])((?:cos|c|com|dov|quant)['’])\uFFFD(?![\p{L}])/giu, 'è'],
  [/(?<![\p{L}])(pi)\uFFFD(?![\p{L}])/giu, 'ù'],
  [/(?<![\p{L}])(gi|met|citt|\p{L}{2,}it|propriet|societ)\uFFFD(?![\p{L}])/giu, 'à'],
];

export function repairText(input) {
  let t = input;
  for (const [bad, good] of MOJIBAKE) t = t.replaceAll(bad, good);
  t = t.replace(/[\x80-\x9f]/g, (c) => cp1252.decode(Uint8Array.of(c.charCodeAt(0))));
  t = t.replace(/[\x13\x14\x18\x19\x1c\x1d]/g, (c) => TRUNCATED[c]);
  t = t.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  for (const [re, letter] of WORDS) t = t.replace(re, `$1${letter}`);
  return t;
}

export function processBuffer(buf) {
  const { text } = decodeBytes(buf);
  const fixed = repairText(text);
  const unresolved = [];
  for (let i = fixed.indexOf(BAD); i !== -1; i = fixed.indexOf(BAD, i + 1)) {
    unresolved.push({
      line: fixed.slice(0, i).split('\n').length,
      context: fixed.slice(Math.max(0, i - 35), i + 25).replace(/\s+/g, ' '),
    });
  }
  const output = Buffer.from(fixed, 'utf8');
  return { output, changed: !output.equals(buf), unresolved };
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXT.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

function main() {
  const fix = process.argv.includes('--fix');
  let failed = false;
  for (const file of ROOTS.flatMap((r) => walk(r))) {
    const { output, changed, unresolved } = processBuffer(fs.readFileSync(file));
    if (changed && fix) {
      fs.writeFileSync(file, output);
      console.warn(`ENCODING_FIXED: ${file}`);
    } else if (changed) {
      console.error(`ENCODING_FAIL: ${file} da riparare con --fix`);
      failed = true;
    }
    for (const u of unresolved) {
      console.error(`ENCODING_FAIL: ${file}:${u.line} carattere illeggibile: "${u.context}"`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
  else console.log('ENCODING_OK: testi leggibili');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
