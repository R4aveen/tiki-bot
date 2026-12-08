import { Inject, Injectable } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { DbService } from '../db/db.service';

export interface Example {
  context: string;
  reply: string;
}

/**
 * Busca respuestas reales de Bastián a mensajes parecidos (similitud por
 * trigramas en Postgres). No necesita embeddings ni otra API: rápido y gratis.
 * Si hay pocos parecidos, rellena con ejemplos al azar del mismo tipo de
 * relación para que igual tenga el tono.
 */
@Injectable()
export class RetrievalService {
  constructor(
    private readonly db: DbService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async similar(rel: 'luna' | 'amigo', query: string): Promise<Example[]> {
    const k = this.env.EXAMPLES_K;
    const q = query.slice(-400);
    const close = await this.db.query<Example & { dist: number }>(
      `SELECT context, reply, context <-> $2 AS dist
         FROM examples WHERE rel = $1
        ORDER BY context <-> $2 LIMIT $3`,
      [rel, q, k],
    );
    const seen = new Set<string>();
    const good = close.filter((e) => {
      const key = `${e.context}\u0000${e.reply}`;
      if (e.dist >= 0.85 || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (good.length >= k) return good;
    const filler = await this.db.query<Example>(
      `SELECT context, reply FROM examples TABLESAMPLE SYSTEM (2)
        WHERE rel = $1 LIMIT $2`,
      [rel, k - good.length],
    );
    return [...good, ...filler];
  }

  static format(examples: Example[]): string {
    if (!examples.length) return '(sin ejemplos cargados todavía)';
    return examples
      .map((e) => `Te escribieron: ${e.context.replace(/\n/g, ' / ')}\nRespondiste:\n${e.reply}`)
      .join('\n\n');
  }
}
