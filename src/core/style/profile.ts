/**
 * Perfil estadístico de cómo escribes, por relación ('luna' | 'amigo').
 * Se calcula una vez desde tus chats y el motor lo usa para:
 *  - puntuar candidatos (¿suena a ti?),
 *  - humanizar la salida (tildes, minúsculas, typos, risas),
 *  - simular tiempos (cuánto demoras en contestar y en tipear).
 */
import { Turn } from '../../ingest/whatsapp';
import { CharLmData, trainCharLm } from './char-lm';
import { KeysmashModel, isKeysmash, trainKeysmash } from './keysmash';
import { Categorical, LogNormal, fitLogNormal, toCategorical, topK } from './random';

export type Rel = 'luna' | 'amigo';

export interface RelProfile {
  n: number;
  /** mensajes por ráfaga */
  burst: Categorical;
  /** largo de cada mensaje (caracteres) */
  msgLen: LogNormal;
  pLowerStart: number;
  pFinalPeriod: number;
  pInvertedMark: number;
  /** prob de usar coma (la mayoría de la gente en chat casi no usa) */
  pComma: number;
  /** de las palabras que llevan tilde, cuántas veces SÍ la pones */
  pAccent: number;
  pEmojiMsg: number;
  emojis: Record<string, number>;
  /** prob de que una ráfaga tenga risa, y de que la risa vaya sola en su línea */
  pLaughTurn: number;
  pLaughAlone: number;
  pStretch: number;
  pQuestionTurn: number;
  /** minutos entre que te escriben y respondes (cuando respondes dentro de 1h) */
  latencyMin: LogNormal;
  /** actividad por hora del día (0-23) */
  hours: number[];
  topWords: string[];
  openers: string[];
  keysmash: KeysmashModel;
  lm: CharLmData;
}

export interface StyleProfile {
  version: 1;
  builtAt: string;
  rels: Partial<Record<Rel, RelProfile>>;
}

const EMOJI = /\p{Extended_Pictographic}/gu;
const WORD = /[a-záéíóúñü]+/gi;
const STOP = new Set(
  'de la que el en y a los se no me lo un por con es una te le mi si las para al ya pero o del como su yo tu eso esta ese hay ahi mas este q d x c'.split(' '),
);
/** palabras que normalmente llevan tilde, para medir cuánto te la comes */
const ACCENTED: Record<string, string> = {
  tambien: 'también', aqui: 'aquí', asi: 'así', despues: 'después', todavia: 'todavía',
  quizas: 'quizás', ademas: 'además', ahi: 'ahí', dia: 'día', dias: 'días', mio: 'mío',
  tio: 'tío', tia: 'tía', rapido: 'rápido', ultimo: 'último', facil: 'fácil', dificil: 'difícil',
  telefono: 'teléfono', musica: 'música', pelicula: 'película', sabado: 'sábado', miercoles: 'miércoles',
  jamas: 'jamás', algun: 'algún', ningun: 'ningún', tambn: 'tambn', estas: 'estás', estan: 'están',
};

export function buildRelProfile(turns: Turn[]): RelProfile {
  const myTurns = turns.filter((t) => t.who === 'me');
  const msgs = myTurns.flatMap((t) => t.msgs);
  const words = msgs.flatMap((m) => m.match(WORD) ?? []);
  const lower = words.map((w) => w.toLowerCase());

  // tildes
  let withAcc = 0;
  let without = 0;
  const accVals = new Set(Object.values(ACCENTED));
  for (const w of lower) {
    if (accVals.has(w)) withAcc++;
    else if (ACCENTED[w] && ACCENTED[w] !== w) without++;
  }

  // risas
  const laughTokens: string[] = [];
  let laughTurns = 0;
  let laughAlone = 0;
  let laughTotal = 0;
  for (const t of myTurns) {
    let has = false;
    for (const m of t.msgs) {
      const toks = m.split(/\s+/).filter(Boolean);
      const ks = toks.filter(isKeysmash);
      if (ks.length) {
        has = true;
        laughTotal++;
        if (ks.length === toks.length) laughAlone++;
        laughTokens.push(...ks);
      }
    }
    if (has) laughTurns++;
  }

  // latencia
  const lat: number[] = [];
  for (let i = 1; i < turns.length; i++) {
    if (turns[i].who === 'me' && turns[i - 1].who === 'other') {
      const min = (turns[i].start - turns[i - 1].end) / 60_000;
      if (min >= 0 && min <= 60) lat.push(min + 0.5); // resolución de 1 min
    }
  }

  const hours = new Array(24).fill(0);
  for (const t of myTurns) hours[new Date(t.start).getHours()]++;
  const totalH = hours.reduce((a, b) => a + b, 0) || 1;

  const emojiCount: Record<string, number> = {};
  for (const m of msgs) for (const e of m.match(EMOJI) ?? []) emojiCount[e] = (emojiCount[e] ?? 0) + 1;
  const wordCount: Record<string, number> = {};
  for (const w of lower) if (!STOP.has(w) && w.length > 1 && !isKeysmash(w)) wordCount[w] = (wordCount[w] ?? 0) + 1;
  const openerCount: Record<string, number> = {};
  for (const m of msgs) {
    const w = m.split(/\s+/)[0]?.toLowerCase();
    if (w && !isKeysmash(w)) openerCount[w] = (openerCount[w] ?? 0) + 1;
  }

  const frac = (pred: (m: string) => boolean) => msgs.filter(pred).length / (msgs.length || 1);
  const emojiTotal = Object.values(emojiCount).reduce((a, b) => a + b, 0) || 1;

  return {
    n: msgs.length,
    burst: toCategorical(myTurns.map((t) => t.msgs.length), 6),
    msgLen: fitLogNormal(msgs.map((m) => m.length)),
    pLowerStart: frac((m) => /^[a-zñáéíóú]/.test(m)) / (frac((m) => /^[a-zñáéíóúA-ZÑÁÉÍÓÚ]/i.test(m)) || 1),
    pFinalPeriod: frac((m) => /[^.]\.$/.test(m)),
    pInvertedMark: frac((m) => /[¿¡]/.test(m)) / (frac((m) => /[?!]/.test(m)) || 1),
    pAccent: withAcc / (withAcc + without || 1),
    pComma: Math.min(1, frac((m) => m.includes(',')) / (frac((m) => m.split(/\s+/).length >= 6) || 1)),
    pEmojiMsg: frac((m) => EMOJI.test(m)),
    emojis: Object.fromEntries(Object.entries(topK(emojiCount, 12)).map(([k, v]) => [k, v / emojiTotal])),
    pLaughTurn: laughTurns / (myTurns.length || 1),
    pLaughAlone: laughAlone / (laughTotal || 1),
    pStretch: frac((m) => /([aeiouy])\1{2,}/i.test(m)),
    pQuestionTurn: myTurns.filter((t) => t.msgs.some((m) => m.includes('?'))).length / (myTurns.length || 1),
    latencyMin: fitLogNormal(lat),
    hours: hours.map((h) => h / totalH),
    topWords: Object.keys(topK(wordCount, 80)),
    openers: Object.keys(topK(openerCount, 25)),
    keysmash: trainKeysmash(laughTokens),
    lm: trainCharLm(msgs),
  };
}

/** Resumen legible pa meterlo al prompt (la "ficha" de tu estilo). */
export function styleCard(p: RelProfile, sampleLaughs: string[]): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const burst = Object.entries(p.burst)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} msg (${pct(v)})`)
    .join(', ');
  const median = Math.round(Math.exp(p.msgLen.mu));
  return [
    `- Largo típico de cada mensaje: ~${median} caracteres. Ráfagas más comunes: ${burst}.`,
    `- Empiezas en minúscula el ${pct(p.pLowerStart)} de las veces. Pones punto final en el ${pct(p.pFinalPeriod)} y "¿" casi nunca (${pct(p.pInvertedMark)}).`,
    `- Pones tilde solo el ${pct(p.pAccent)} de las veces que corresponde.`,
    `- Hay risa en el ${pct(p.pLaughTurn)} de tus ráfagas, y el ${pct(p.pLaughAlone)} de las veces va sola en su línea. Risas tuyas (generadas, no copiadas): ${sampleLaughs.join(' · ')}`,
    `- Llevan emoji el ${pct(p.pEmojiMsg)} de tus mensajes. Tus favoritos: ${Object.keys(p.emojis).slice(0, 8).join(' ')}`,
    `- Preguntas algo en el ${pct(p.pQuestionTurn)} de tus ráfagas.`,
    `- Palabras que más usas: ${p.topWords.slice(0, 45).join(', ')}`,
    `- Cómo sueles partir los mensajes: ${p.openers.slice(0, 20).join(', ')}`,
  ].join('\n');
}
