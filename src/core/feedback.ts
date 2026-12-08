/**
 * Motor de retroalimentación: aprende de 👍 👎 y correcciones ✏️.
 *
 * 1. Pesos del scorer por regresión logística online (SGD):
 *      x = [1, −bitsPorCarácter, forma, −excesoCopia, −argentinismos, −parecidoAMalas]
 *      P(👍 | x) = σ(w·x)   →   w ← w + η·(y − σ(w·x))·x
 *    Así la "matemática" que elige entre candidatos se ajusta a lo que a ustedes les gusta.
 * 2. Memoria negativa: candidatos parecidos a respuestas con 👎 se castigan.
 * 3. Memoria positiva: correcciones ✏️ y respuestas con 👍 pasan a ser ejemplos
 *    prioritarios ("así lo diría yo") en el prompt.
 */
import { MemoryRetrieval } from './memory-retrieval';
import type { Example } from './compose';

export type FeedbackKind = 'up' | 'down' | 'fix';

export interface Features {
  bits: number;
  shape: number;
  copy: number;
  arg: number;
  neg: number;
}

export interface FeedbackEvent {
  rel: 'luna' | 'amigo';
  kind: FeedbackKind;
  context: string;
  reply: string;
  correction?: string;
  features?: Features;
  at: number;
}

/** Pesos iniciales = los que estaban fijos a mano en el scorer. */
export const DEFAULT_WEIGHTS = [0, 1, 0.25, 8, 1.5, 4];

export function featureVector(f: Features): number[] {
  return [1, -f.bits, f.shape, -Math.max(0, f.copy - 0.8), -f.arg, -f.neg];
}

export function scoreWith(w: number[], f: Features): number {
  const x = featureVector(f);
  return x.reduce((acc, xi, i) => acc + xi * (w[i] ?? 0), 0);
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

/** Un paso de SGD de regresión logística. Devuelve pesos nuevos (acotados). */
export function sgdStep(w: number[], f: Features, y: 0 | 1, lr = 0.05): number[] {
  const x = featureVector(f);
  const p = sigmoid(scoreWith(w, f) + 2); // +2: escala los totales negativos típicos hacia 0
  return w.map((wi, i) => Math.max(-20, Math.min(20, wi + lr * (y - p) * x[i])));
}

/** Estado de aprendizaje listo pa usar en compose. */
export class FeedbackState {
  private readonly pos: MemoryRetrieval;
  readonly negatives: Record<string, { context: string; reply: string }[]> = { luna: [], amigo: [] };

  constructor(
    readonly events: FeedbackEvent[],
    readonly weights: number[] = DEFAULT_WEIGHTS,
  ) {
    const goods: { rel: string; context: string; reply: string }[] = [];
    for (const e of events) {
      if (e.kind === 'fix' && e.correction) goods.push({ rel: e.rel, context: e.context, reply: e.correction });
      else if (e.kind === 'up') goods.push({ rel: e.rel, context: e.context, reply: e.reply });
      if (e.kind === 'down' || e.kind === 'fix') this.negatives[e.rel].push({ context: e.context, reply: e.reply });
    }
    this.pos = new MemoryRetrieval(goods);
  }

  /** Ejemplos aprobados/corregidos parecidos al mensaje (sin relleno al azar). */
  preferred(rel: string, query: string, k = 6): Example[] {
    return this.pos.similar(rel, query, k, Math.random, false);
  }

  /** Respuestas rechazadas (las más recientes). */
  rejected(rel: string, k = 40): string[] {
    return this.negatives[rel].slice(-k).map((n) => n.reply);
  }
}
