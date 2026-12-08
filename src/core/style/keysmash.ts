/**
 * Risas/keysmash: detector + cadena de Markov de orden 2 entrenada con tus
 * keysmash reales. Genera risas NUEVAS con tu "huella de teclado"
 * (KLASKLSA, jdjdjd, nfjdjd...) en vez de copiar las del chat.
 */
import { LogNormal, Rng, fitLogNormal, sampleCategorical, sampleLogNormal, toCategorical } from './random';

export interface KeysmashModel {
  /** familia ('caps' | 'lower') → contexto(2) → siguiente → prob */
  chains: Record<string, Record<string, Record<string, number>>>;
  length: Record<string, LogNormal>;
  /** proporción de cada familia */
  family: Record<string, number>;
}

const VOWELS = /[aeiou]/g;
const LAUGH_JA = /^(?:j+[aeiousk]+){2,}j*$/i;

/** ¿Este token es una risa/keysmash? */
export function isKeysmash(tok: string): boolean {
  if (tok.length < 5 || !/^[a-zñ]+$/i.test(tok)) return false;
  const lower = tok.toLowerCase();
  if (LAUGH_JA.test(lower)) return true;
  if (/^x+d+$/.test(lower)) return false;
  // keysmash = pocas teclas repetidas (KLASKLSA: 4 letras distintas en 8) y pocas vocales
  const uniq = new Set(lower).size / lower.length;
  const vowels = (lower.match(VOWELS) ?? []).length / lower.length;
  return uniq <= 0.6 && vowels <= 0.35;
}

export function trainKeysmash(tokens: string[]): KeysmashModel {
  const fam: Record<string, string[]> = { caps: [], lower: [] };
  for (const t of tokens) (t === t.toUpperCase() ? fam.caps : fam.lower).push(t.toLowerCase());
  const chains: KeysmashModel['chains'] = {};
  const length: KeysmashModel['length'] = {};
  for (const [f, list] of Object.entries(fam)) {
    if (!list.length) continue;
    const c: Record<string, Record<string, number>> = {};
    for (const t of list) {
      const s = `^^${t}$`;
      for (let i = 2; i < s.length; i++) {
        const h = s.slice(i - 2, i);
        (c[h] ??= {})[s[i]] = (c[h][s[i]] ?? 0) + 1;
      }
    }
    for (const h in c) {
      const tot = Object.values(c[h]).reduce((a, b) => a + b, 0);
      for (const k in c[h]) c[h][k] /= tot;
    }
    chains[f] = c;
    length[f] = fitLogNormal(list.map((t) => t.length));
  }
  return { chains, length, family: toCategorical(tokens.map((t) => (t === t.toUpperCase() ? 'caps' : 'lower'))) };
}

/** Genera una risa nueva. Evita devolver exactamente una de `avoid`. */
export function generateKeysmash(m: KeysmashModel, rng: Rng, family?: string, avoid?: Set<string>): string {
  const f = family && m.chains[family] ? family : sampleCategorical(m.family, rng);
  const chain = m.chains[f];
  if (!chain) return 'jsjsjs';
  for (let attempt = 0; attempt < 8; attempt++) {
    const target = Math.max(5, Math.min(14, Math.round(sampleLogNormal(m.length[f], rng))));
    let s = '^^';
    for (let steps = 0; steps < 80 && s.length - 2 < target; steps++) {
      const dist = chain[s.slice(-2)];
      if (!dist) break;
      const next = sampleCategorical(dist, rng);
      if (next === '$') {
        if (s.length - 2 >= target) break;
        continue;
      }
      s += next;
    }
    let out = s.slice(2);
    if (out.length < 4) continue;
    if (f === 'caps') out = out.toUpperCase();
    if (isKeysmash(out) && !avoid?.has(out.toLowerCase())) return out;
  }
  return f === 'caps' ? 'KLASKLAS' : 'jdjdjd';
}
