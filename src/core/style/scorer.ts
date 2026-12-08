/**
 * Elige el mejor candidato combinando:
 *  - estilo:  entropía cruzada bajo tu LM de caracteres (¿suena a ti?)
 *  - forma:   log-verosimilitud de la cantidad de mensajes y sus largos
 *  - origen:  penalización si se parece demasiado a un mensaje real (anti-copia)
 */
import { CharLm, normalizeForLm } from './char-lm';
import { RelProfile } from './profile';
import { logPdfLogNormal } from './random';

export interface ScoreBreakdown {
  bitsPerChar: number;
  shape: number;
  copy: number;
  total: number;
}

function ngrams(s: string, n = 5): Set<string> {
  const t = normalizeForLm(s).replace(/[^\p{L}\p{N} ]/gu, '');
  const out = new Set<string>();
  for (let i = 0; i + n <= t.length; i++) out.add(t.slice(i, i + n));
  return out;
}

/** Qué fracción de los 5-gramas del candidato aparece en una misma referencia (máximo). */
export function copyRatio(candidate: string, references: string[]): number {
  const c = ngrams(candidate);
  if (c.size < 4) return 0; // respuestas cortísimas ("si po") no cuentan como copia
  let best = 0;
  for (const r of references) {
    const g = ngrams(r);
    let hit = 0;
    for (const x of c) if (g.has(x)) hit++;
    best = Math.max(best, hit / c.size);
  }
  return best;
}

export function scoreCandidate(lines: string[], p: RelProfile, lm: CharLm, references: string[]): ScoreBreakdown {
  if (!lines.length) return { bitsPerChar: 10, shape: -20, copy: 0, total: -100 };
  const text = lines.join('\n');
  const bitsPerChar = lm.bitsPerChar(text);

  const burstKey = String(Math.min(lines.length, 6));
  const pBurst = p.burst[burstKey] ?? 0.005;
  const lenLl = lines.reduce((a, l) => a + logPdfLogNormal(l.length, p.msgLen), 0) / lines.length;
  const shape = Math.log(pBurst) + lenLl;

  const copy = copyRatio(text, references);
  // solo se castiga la copia casi textual: parecerse en tono/muletillas está bien
  const total = -bitsPerChar + 0.25 * shape - 8 * Math.max(0, copy - 0.8);
  return { bitsPerChar, shape, copy, total };
}
