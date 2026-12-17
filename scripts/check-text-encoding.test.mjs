// node --test scripts/check-text-encoding.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { processBuffer } from './check-text-encoding.mjs';
const run = (b) => processBuffer(Buffer.isBuffer(b) ? b : Buffer.from(b));

test('testo corretto: nessuna modifica, fine-riga misti inclusi', () => {
  const r = run('È così: perché, metà — «ok» € ’\r\nriga\n🙂');
  assert.equal(r.changed, false); assert.equal(r.unresolved.length, 0);
});
test('byte Windows-1252 in mezzo a UTF-8', () => {
  const r = run(Buffer.concat([Buffer.from('già si pu'), Buffer.from([0xf2]), Buffer.from(' e perch'), Buffer.from([0xe9])]));
  assert.equal(r.output.toString(), 'già si può e perché');
});
test('mojibake, trattini troncati, caratteri nulli', () => {
  assert.equal(run('cioÃ¨ lâ€™affitto \x14 ok\0\0').output.toString(), 'cioè l’affitto — ok');
});
test('parole univoche ripristinate', () => {
  assert.equal(run('Perch\uFFFD la morosit\uFFFD, cio\uFFFD pi\uFFFD; cos\'\uFFFD, pu\uFFFD').output.toString(), "Perché la morosità, cioè più; cos'è, può");
});
test('casi dubbi: blocco, nessuna invenzione', () => {
  const r = run('sar\uFFFD \uFFFD S\uFFFD');
  assert.equal(r.changed, false); assert.equal(r.unresolved.length, 3);
});
