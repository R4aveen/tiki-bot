import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, typingDelayMs } from '../src/core/output-parser';
import { Debouncer } from '../src/core/debouncer';

test('separa líneas en burbujas', () => {
  const r = parseReply('NDJDJ\nCooomo\n\nKDKDJD');
  assert.deepEqual(r.messages, ['NDJDJ', 'Cooomo', 'KDKDJD']);
  assert.equal(r.silent, false);
});

test('procesa reacción y aviso y los saca del texto', () => {
  const r = parseReply('[[REACCION:🥰]]\nA que hora hay?\n[[AVISAR: quiere confirmar pasajes]]');
  assert.equal(r.reaction, '🥰');
  assert.deepEqual(r.alerts, ['quiere confirmar pasajes']);
  assert.deepEqual(r.messages, ['A que hora hay?']);
});

test('ignora reacciones no permitidas y acepta ❤️ con selector', () => {
  assert.equal(parseReply('[[REACCION:🍕]]\nhola').reaction, undefined);
  assert.equal(parseReply('[[REACCION:❤️]]\nhola').reaction, '❤');
});

test('[[NADA]] solo = silencio', () => {
  assert.equal(parseReply('[[NADA]]').silent, true);
  assert.equal(parseReply('[[NADA]]\nok').silent, false);
});

test('bloque de código queda como un solo mensaje', () => {
  const r = parseReply('mira hrmno\n```ts\nconst a = 1\nconst b = 2\n```\nasi nomas');
  assert.deepEqual(r.messages, ['mira hrmno', '```ts\nconst a = 1\nconst b = 2\n```', 'asi nomas']);
});

test('limita cantidad de burbujas juntando el resto', () => {
  const r = parseReply('1\n2\n3\n4\n5', 3);
  assert.deepEqual(r.messages, ['1', '2', '3 4 5']);
});

test('quita prefijo de nombre', () => {
  assert.deepEqual(parseReply('Tú: hola amor').messages, ['hola amor']);
});

test('delay de tipeo acotado', () => {
  assert.equal(typingDelayMs(''), 600);
  assert.equal(typingDelayMs('x'.repeat(1000)), 4500);
});

test('debouncer junta ráfagas y no corre en paralelo', async () => {
  const calls: string[][] = [];
  const d = new Debouncer<string>(30, async (_k, items) => {
    calls.push(items);
    await new Promise((r) => setTimeout(r, 60));
  });
  d.push('a', '1');
  d.push('a', '2');
  await new Promise((r) => setTimeout(r, 50));
  d.push('a', '3'); // llega mientras procesa
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(calls, [['1', '2'], ['3']]);
});

import { toModelMessages } from '../src/core/compose';

test('historial: junta roles repetidos, parte con user y marca horas', () => {
  const t0 = new Date('2026-12-08T10:00:00Z');
  const h = (min: number) => new Date(t0.getTime() + min * 60_000);
  const msgs = toModelMessages([
    { role: 'assistant', content: 'hola', at: h(0) },
    { role: 'user', content: 'hola amor', at: h(1) },
    { role: 'user', content: 'como estas', at: h(2) },
    { role: 'assistant', content: 'bien y usted?', at: h(3) },
    { role: 'user', content: 'buenas noches', at: h(600) },
  ]);
  assert.deepEqual(msgs, [
    { role: 'user', content: 'hola amor\ncomo estas' },
    { role: 'assistant', content: 'bien y usted?' },
    { role: 'user', content: '[pasaron varias horas]\nbuenas noches' },
  ]);
});

test('compose descarta negativas del modelo y usa el respaldo', async () => {
  const { compose } = await import('../src/core/compose');
  const r = await compose({
    rol: 'bastian', history: [{ role: 'user', content: 'oe' }], incoming: 'oe',
    examples: [{ context: 'oe', reply: 'que wea' }], notes: [], template: '{{EJEMPLOS}}',
    llm: async () => 'Lo siento, no puedo ayudar con eso.',
    cfg: { candidates: 2, typoRate: 0, timeScale: 0, maxFirstDelayMs: 0, tz: 'America/Santiago' },
  });
  assert.equal(r.text, 'que wea');
});

test('parser limpia caracteres rotos', () => {
  assert.deepEqual(parseReply('tambi�n'.replace('�', '�')).messages, ['tambin']);
  assert.deepEqual(parseReply('también').messages, ['también']);
});
