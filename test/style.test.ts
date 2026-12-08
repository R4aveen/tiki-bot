import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CharLm, trainCharLm } from '../src/core/style/char-lm';
import { generateKeysmash, isKeysmash, trainKeysmash } from '../src/core/style/keysmash';
import { humanizeLine, typo } from '../src/core/style/humanizer';
import { buildRelProfile } from '../src/core/style/profile';
import { seeded } from '../src/core/style/random';
import { copyRatio, scoreCandidate } from '../src/core/style/scorer';
import { parseWhatsApp } from '../src/ingest/whatsapp';

const CHAT = `
8/5/2026, 22:21 - Los mensajes y las llamadas están cifrados de extremo a extremo.
8/5/2026, 22:21 - yo: oe wn
8/5/2026, 22:21 - yo: vamos al final o no KLASKLSA
8/5/2026, 22:24 - amigo: Si po
8/5/2026, 22:25 - yo: ya pis
8/5/2026, 22:25 - yo: dsp te aviso jdjdjd
8/5/2026, 22:40 - amigo: Dale
8/5/2026, 22:41 - yo: kl hrmno
mensaje en otra línea
8/5/2026, 22:50 - amigo: <Multimedia omitido>
8/5/2026, 22:51 - yo: llamame al +56 9 1234 5678
`;

test('parser de WhatsApp: ráfagas, multilínea, multimedia y redacción', () => {
  const t = parseWhatsApp(CHAT, 'yo');
  assert.equal(t.length, 6);
  assert.deepEqual(t[0].msgs, ['oe wn', 'vamos al final o no KLASKLSA']);
  assert.equal(t[4].msgs[0], 'kl hrmno\nmensaje en otra línea');
  assert.equal(t[5].msgs[0], 'llamame al [fono]');
});

test('detector de keysmash no confunde palabras', () => {
  for (const k of ['KLASKLSA', 'jdjdjd', 'aklsklasa', 'jajajaja', 'nfjdjdjd', 'JSAJKSAJKAS']) assert.ok(isKeysmash(k), k);
  for (const w of ['hermano', 'front', 'backend', 'comprar', 'hrmno', 'sorry', 'XDDDD', 'amor']) assert.ok(!isKeysmash(w), w);
});

test('keysmash generado es nuevo pero con tus teclas', () => {
  const m = trainKeysmash(['KLASKLSA', 'KLSAKLSAKL', 'LKASKLAS', 'jdjdjd', 'ndjdjd', 'kdjdjd']);
  const rng = seeded(42);
  const outs = Array.from({ length: 30 }, () => generateKeysmash(m, rng));
  for (const o of outs) {
    assert.ok(o.length >= 4 && o.length <= 24, o);
    assert.match(o.toLowerCase(), /^[klasjdn]+$/);
  }
  assert.ok(new Set(outs).size > 10, 'debería variar');
});

test('LM de caracteres prefiere tu forma de escribir', () => {
  const lm = new CharLm(trainCharLm(Array(30).fill(['oe wn ya po', 'si po hermano', 'kl la wea', 'nicagando wn']).flat(), 4, 1));
  assert.ok(lm.bitsPerChar('ya po wn') < lm.bitsPerChar('Estimado, quedo atento.'));
});

test('copyRatio detecta copia pero no respuestas cortas', () => {
  assert.ok(copyRatio('te amo muchisimo mi cielito hermoso', ['te amo muchisimo mi cielito hermoso:c']) > 0.9);
  assert.equal(copyRatio('si po', ['si po']), 0);
  assert.ok(copyRatio('mañana vamos al cine', ['te amo mi vida']) < 0.2);
});

test('perfil + humanizador respetan tus tasas', () => {
  const turns = parseWhatsApp(CHAT, 'yo');
  const p = buildRelProfile(turns);
  assert.equal(p.pAccent, 0); // sin palabras con tilde en el chat → 0 medido
  const rng = seeded(1);
  const out = humanizeLine('¿Después lo vemos también?', { ...p, pAccent: 0, pInvertedMark: 0 }, rng, { typoRate: 0 });
  assert.equal(out.toLowerCase(), 'despues lo vemos tambien?');
  const s = scoreCandidate(['ya pis', 'dsp te aviso'], p, new CharLm(p.lm), []);
  assert.ok(Number.isFinite(s.total));
});

test('typo cambia poco la palabra', () => {
  const rng = seeded(3);
  for (let i = 0; i < 20; i++) {
    const w = typo('hermano', rng);
    assert.ok(Math.abs(w.length - 7) <= 1, w);
  }
});

import { argentinismos, chilenizar } from '../src/core/style/chileno';

test('chilenizar pasa voseo argentino a chileno', () => {
  assert.equal(chilenizar('que paso amor? contame', true), 'que paso amor? cuénteme');
  assert.equal(chilenizar('che boludo, mirá esto'), 'oe wn, mira esto');
  assert.equal(chilenizar('¿Tenés hambre? Vení'), '¿Teni hambre? Ven');
  assert.ok(argentinismos('vos sabés que te quiero') >= 2);
  assert.equal(argentinismos('cachai que te quiero po'), 0);
});

import { DEFAULT_WEIGHTS, FeedbackState, scoreWith, sgdStep } from '../src/core/feedback';

test('feedback: SGD sube/baja el puntaje de candidatos parecidos', () => {
  const f = { bits: 2.5, shape: -6, copy: 0.2, arg: 0, neg: 0 };
  let up = DEFAULT_WEIGHTS;
  for (let i = 0; i < 20; i++) up = sgdStep(up, f, 1);
  let down = DEFAULT_WEIGHTS;
  for (let i = 0; i < 20; i++) down = sgdStep(down, f, 0);
  assert.ok(scoreWith(up, f) > scoreWith(DEFAULT_WEIGHTS, f));
  assert.ok(scoreWith(down, f) < scoreWith(DEFAULT_WEIGHTS, f));
});

test('feedback: correcciones son preferidas y lo rechazado se evita', () => {
  const st = new FeedbackState([
    { rel: 'luna', kind: 'fix', context: 'hola amor como estas', reply: 'Hola. Estoy bien.', correction: 'holaaa mi cielo\nbien y usted?', at: 1 },
    { rel: 'luna', kind: 'down', context: 'que haces', reply: 'Nada especial, ¿y tú?', at: 2 },
  ]);
  assert.equal(st.preferred('luna', 'hola amor como estas?')[0].reply, 'holaaa mi cielo\nbien y usted?');
  assert.deepEqual(st.rejected('luna'), ['Hola. Estoy bien.', 'Nada especial, ¿y tú?']);
  assert.deepEqual(st.preferred('amigo', 'hola'), []);
});
