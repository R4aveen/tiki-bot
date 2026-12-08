/**
 * Retrieval en memoria (pa serverless, sin Postgres): índice invertido de
 * trigramas + similitud de Jaccard. ~64k ejemplos responden en pocos ms.
 */
import type { Example } from './compose';

function trigrams(s: string): string[] {
  const t = ` ${s.toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
  return [...out];
}

export class MemoryRetrieval {
  private readonly items: { rel: string; context: string; reply: string; n: number }[] = [];
  private readonly index = new Map<string, number[]>();

  constructor(examples: { rel: string; context: string; reply: string }[]) {
    examples.forEach((e, i) => {
      const g = trigrams(e.context);
      this.items.push({ ...e, n: g.length });
      for (const t of g) {
        let list = this.index.get(t);
        if (!list) this.index.set(t, (list = []));
        list.push(i);
      }
    });
  }

  similar(rel: string, query: string, k: number, rng: () => number = Math.random, fill = true): Example[] {
    const q = trigrams(query.slice(-400));
    const hits = new Map<number, number>();
    for (const t of q) {
      const list = this.index.get(t);
      // trigramas demasiado comunes no discriminan
      if (!list || list.length > 8000) continue;
      for (const i of list) hits.set(i, (hits.get(i) ?? 0) + 1);
    }
    const seen = new Set<string>();
    const ranked = [...hits]
      .filter(([i]) => this.items[i].rel === rel)
      .map(([i, shared]) => ({ i, sim: shared / (q.length + this.items[i].n - shared) }))
      .filter((x) => x.sim > 0.15)
      .sort((a, b) => b.sim - a.sim);
    const out: Example[] = [];
    for (const { i } of ranked) {
      const { context, reply } = this.items[i];
      const key = context + '\u0000' + reply;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ context, reply });
      if (out.length >= k) return out;
    }
    // relleno al azar del mismo tipo de relación pa que igual tenga el tono
    if (!fill) return out;
    const pool = this.items.filter((x) => x.rel === rel);
    for (let tries = 0; out.length < k && pool.length && tries < k * 4; tries++) {
      const x = pool[Math.floor(rng() * pool.length)];
      out.push({ context: x.context, reply: x.reply });
    }
    return out;
  }
}
