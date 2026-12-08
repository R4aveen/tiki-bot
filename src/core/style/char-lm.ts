/**
 * Modelo de lenguaje de caracteres (n-gramas con suavizado Witten-Bell
 * interpolado). Entrenado con TUS mensajes, mide qué tan "tuyo" suena un
 * texto: entropía cruzada en bits por carácter (menos = más parecido).
 */

export interface CharLmData {
  order: number;
  vocab: number;
  /** contexto → [total, distintos, {char: cuenta}] */
  ctx: Record<string, [number, number, Record<string, number>]>;
}

const BOS = '\u0002';
const EOS = '\u0003';

export function normalizeForLm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function trainCharLm(texts: string[], order = 4, minCount = 2): CharLmData {
  const counts = new Map<string, Map<string, number>>();
  const chars = new Set<string>();
  for (const raw of texts) {
    const s = BOS.repeat(order - 1) + normalizeForLm(raw) + EOS;
    const arr = [...s];
    for (let i = order - 1; i < arr.length; i++) {
      const c = arr[i];
      chars.add(c);
      for (let k = 0; k < order; k++) {
        const h = arr.slice(i - k, i).join('');
        let m = counts.get(h);
        if (!m) counts.set(h, (m = new Map()));
        m.set(c, (m.get(c) ?? 0) + 1);
      }
    }
  }
  const ctx: CharLmData['ctx'] = {};
  for (const [h, m] of counts) {
    const next: Record<string, number> = {};
    let total = 0;
    for (const [c, n] of m) {
      // poda: contextos largos con cuentas chicas no aportan y pesan
      if ([...h].length >= 2 && n < minCount) continue;
      next[c] = n;
      total += n;
    }
    if (total) ctx[h] = [total, Object.keys(next).length, next];
  }
  return { order, vocab: chars.size + 1, ctx };
}

export class CharLm {
  constructor(private readonly d: CharLmData) {}

  /** P(c | historia) interpolando desde orden 0 hacia arriba. */
  prob(hist: string[], c: string): number {
    let p = 1 / this.d.vocab;
    for (let k = 0; k < this.d.order; k++) {
      if (k > hist.length) break;
      const h = hist.slice(hist.length - k).join('');
      const e = this.d.ctx[h];
      if (!e) break;
      const [total, distinct, next] = e;
      p = ((next[c] ?? 0) + distinct * p) / (total + distinct);
    }
    return p;
  }

  /** Entropía cruzada en bits/carácter. ~2-3 = suena a ti; >4 = no tanto. */
  bitsPerChar(text: string): number {
    const arr = [...(BOS.repeat(this.d.order - 1) + normalizeForLm(text) + EOS)];
    let bits = 0;
    let n = 0;
    for (let i = this.d.order - 1; i < arr.length; i++) {
      bits -= Math.log2(this.prob(arr.slice(i - this.d.order + 1, i), arr[i]));
      n++;
    }
    return n ? bits / n : 10;
  }
}
