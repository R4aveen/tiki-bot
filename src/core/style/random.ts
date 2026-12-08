/** Utilidades estadísticas chicas, sin dependencias. */

export type Rng = () => number;

/** PRNG determinista (mulberry32) — útil pa tests. */
export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Normal estándar (Box–Muller). */
export function normal(rng: Rng): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export interface LogNormal {
  mu: number;
  sigma: number;
}

export function fitLogNormal(xs: number[]): LogNormal {
  const ls = xs.filter((x) => x > 0).map(Math.log);
  if (!ls.length) return { mu: 0, sigma: 1 };
  const mu = ls.reduce((a, b) => a + b, 0) / ls.length;
  const v = ls.reduce((a, b) => a + (b - mu) ** 2, 0) / ls.length;
  return { mu, sigma: Math.sqrt(v) || 0.5 };
}

export function sampleLogNormal(d: LogNormal, rng: Rng): number {
  return Math.exp(d.mu + d.sigma * normal(rng));
}

/** log-densidad lognormal (pa puntuar qué tan "típico" es un largo). */
export function logPdfLogNormal(x: number, d: LogNormal): number {
  if (x <= 0) return -20;
  const z = (Math.log(x) - d.mu) / d.sigma;
  return -Math.log(x * d.sigma * Math.sqrt(2 * Math.PI)) - 0.5 * z * z;
}

/** Histograma discreto normalizado (ej: cuántos mensajes por ráfaga). */
export type Categorical = Record<string, number>;

export function toCategorical(xs: (string | number)[], cap?: number): Categorical {
  const c: Categorical = {};
  for (const x of xs) {
    const k = String(cap !== undefined && Number(x) > cap ? cap : x);
    c[k] = (c[k] ?? 0) + 1;
  }
  const n = xs.length || 1;
  for (const k in c) c[k] /= n;
  return c;
}

export function sampleCategorical(c: Categorical, rng: Rng): string {
  let r = rng();
  for (const [k, p] of Object.entries(c)) {
    r -= p;
    if (r <= 0) return k;
  }
  return Object.keys(c)[0];
}

export function topK(c: Record<string, number>, k: number): Record<string, number> {
  return Object.fromEntries(Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, k));
}

export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
