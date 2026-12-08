/**
 * Generador 100% matemático (sin LLM): cadena de Markov de palabras de orden 2
 * con backoff a orden 1, entrenada con TUS respuestas reales.
 *
 * - Sesgo temático: las palabras que aparecen en tus respuestas a mensajes
 *   parecidos (retrieval) pesan más → responde "a tema".
 * - Anti-copia: descarta líneas que existan tal cual en tus chats.
 * - Largo: muestreado de tu lognormal de largo de mensaje.
 *
 * Se usa como respaldo cuando el modelo gratis falla, y como "voz" extra.
 */
import { LogNormal, Rng, sampleLogNormal } from './random';

const BOS = '\u0002';
const EOS = '\u0003';

type Counts = Map<string, number>;

export class WordMarkov {
  private readonly tri = new Map<string, Counts>(); // "w1 w2" → siguiente
  private readonly bi = new Map<string, Counts>(); // "w1" → siguiente
  private readonly seen = new Set<string>();

  constructor(lines: string[]) {
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.length > 160) continue;
      this.seen.add(line.toLowerCase());
      const w = [BOS, BOS, ...line.split(/\s+/), EOS];
      for (let i = 2; i < w.length; i++) {
        add(this.tri, `${w[i - 2]}\u0001${w[i - 1]}`, w[i]);
        add(this.bi, w[i - 1], w[i]);
      }
    }
  }

  private pick(dist: Counts, rng: Rng, topic: Set<string>, temp: number): string {
    let total = 0;
    const items: [string, number][] = [];
    for (const [w, c] of dist) {
      const boost = topic.has(w.toLowerCase()) ? 3 : 1;
      const p = Math.pow(c * boost, 1 / temp);
      items.push([w, p]);
      total += p;
    }
    let r = rng() * total;
    for (const [w, p] of items) {
      r -= p;
      if (r <= 0) return w;
    }
    return items[items.length - 1][0];
  }

  /** Una línea nueva, con largo objetivo muestreado de tu distribución. */
  line(rng: Rng, len: LogNormal, topic: Set<string>, temp = 1.1): string | undefined {
    for (let attempt = 0; attempt < 25; attempt++) {
      const target = Math.max(4, Math.min(120, sampleLogNormal(len, rng)));
      const out: string[] = [];
      let a = BOS;
      let b = BOS;
      for (let steps = 0; steps < 40; steps++) {
        const dist = this.tri.get(`${a}\u0001${b}`) ?? this.bi.get(b);
        if (!dist) break;
        // cerca del largo objetivo, favorece terminar
        const chars = out.join(' ').length;
        let next = this.pick(dist, rng, topic, temp);
        if (next === EOS && chars < target * 0.5 && dist.size > 1 && rng() < 0.7) next = this.pick(dist, rng, topic, temp);
        if (next === EOS) break;
        out.push(next);
        if (chars > target * 1.6 && this.bi.get(next)?.has(EOS)) break;
        a = b;
        b = next;
      }
      const s = out.join(' ').trim();
      if (s.length >= 2 && !this.seen.has(s.toLowerCase())) return s;
    }
    return undefined;
  }
}

function add(m: Map<string, Counts>, k: string, w: string) {
  let c = m.get(k);
  if (!c) m.set(k, (c = new Map()));
  c.set(w, (c.get(w) ?? 0) + 1);
}
