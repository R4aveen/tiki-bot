import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV, Env, Rol } from '../config/env';
import { LlmService } from '../llm/llm.service';
import { HistoryMessage, MemoryService } from '../memory/memory.service';
import { RetrievalService } from '../retrieval/retrieval.service';
import { ParsedReply, parseReply } from './output-parser';
import { CharLm } from './style/char-lm';
import { generateKeysmash, isKeysmash } from './style/keysmash';
import { humanizeLine, maybeLaughLine } from './style/humanizer';
import { Rel, RelProfile, StyleProfile, styleCard } from './style/profile';
import { Rng, clamp, normal, sampleLogNormal } from './style/random';
import { ScoreBreakdown, scoreCandidate } from './style/scorer';
import { PlannedMessage, ReplyPlan } from './types';

const INTERLOCUTOR: Record<Rol, string> = {
  luna: 'la Luna, tu polola (modo pareja)',
  bastian: 'el propio Bastián, o sea tú mismo (modo espejo: háblale como a tu mejor amigo)',
};
const GAP_MS = 3 * 60 * 60 * 1000;

/**
 * El cerebro, independiente del canal:
 *  1. arma el prompt (persona + ficha estadística + referencias + notas)
 *  2. genera N candidatos en paralelo
 *  3. los puntúa con tu LM de caracteres, tus distribuciones y anti-copia
 *  4. humaniza el ganador con tus tasas reales
 *  5. planifica tiempos (latencia + tipeo) con tus distribuciones
 */
@Injectable()
export class EngineService implements OnModuleInit {
  private readonly log = new Logger(EngineService.name);
  private template = '';
  private profile?: StyleProfile;
  private lms: Partial<Record<Rel, CharLm>> = {};
  private readonly rng: Rng = Math.random;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly memory: MemoryService,
    private readonly retrieval: RetrievalService,
    private readonly llm: LlmService,
  ) {}

  onModuleInit() {
    this.template = readFileSync(process.env.PROMPT_PATH ?? join(process.cwd(), 'prompts', 'system.md'), 'utf8');
    if (existsSync(this.env.STYLE_PATH)) {
      this.profile = JSON.parse(readFileSync(this.env.STYLE_PATH, 'utf8')) as StyleProfile;
      for (const [rel, p] of Object.entries(this.profile.rels)) this.lms[rel as Rel] = new CharLm(p!.lm);
      this.log.log(`Perfil de estilo cargado (${Object.keys(this.profile.rels).join(', ')})`);
    } else {
      this.log.warn(`Sin ${this.env.STYLE_PATH}: corre "npm run ingest" pa activar el modelo estadístico`);
    }
  }

  private relOf(rol: Rol): Rel {
    return rol === 'luna' ? 'luna' : 'amigo';
  }

  async reply(conv: string, rol: Rol, incoming: string): Promise<ReplyPlan> {
    const rel = this.relOf(rol);
    const prof = this.profile?.rels[rel];
    await this.memory.add(conv, 'user', incoming);

    const [history, examples, notes] = await Promise.all([
      this.memory.history(conv),
      this.retrieval.similar(rel, incoming),
      this.memory.notes(),
    ]);

    const system = this.template
      .replace('{{INTERLOCUTOR}}', INTERLOCUTOR[rol])
      .replace('{{AHORA}}', this.now())
      .replace('{{FICHA}}', prof ? styleCard(prof, this.sampleLaughs(prof)) : '(sin ficha estadística todavía)')
      .replace('{{EJEMPLOS}}', RetrievalService.format(examples))
      .replace('{{NOTAS}}', notes.length ? notes.map((n) => `- ${n.content}`).join('\n') : '(nada por ahora)');

    // --- 2. candidatos ---
    const raws = await Promise.all(
      Array.from({ length: this.env.CANDIDATES }, () =>
        this.llm.reply(system, toModelMessages(history)).catch((e: Error) => {
          this.log.warn(`candidato falló: ${e.message}`);
          return undefined;
        }),
      ),
    );
    const parsed = raws.filter((r): r is string => !!r).map((r) => parseReply(r));
    if (!parsed.length) throw new Error('ningún candidato del modelo respondió');

    // --- 3. selección ---
    const refs = examples.map((e) => e.reply);
    let best = parsed[0];
    let bestScore: ScoreBreakdown | undefined;
    if (prof && this.lms[rel] && parsed.length > 1) {
      const scored = parsed.map((p) => ({ p, s: scoreCandidate(p.messages, prof, this.lms[rel]!, refs) }));
      scored.sort((a, b) => b.s.total - a.s.total);
      best = scored[0].p;
      bestScore = scored[0].s;
      this.log.debug(scored.map((x) => `${x.s.total.toFixed(2)} [${x.p.messages.join(' / ')}]`).join('\n'));
    }

    // --- 4. humanizar ---
    const messages = prof ? this.humanize(best, prof, refs) : best.messages;

    // --- 5. tiempos ---
    const plan: ReplyPlan = {
      firstDelayMs: best.silent ? 0 : this.firstDelay(prof),
      reaction: best.reaction,
      messages: messages.map((text) => ({ text, typingMs: this.typingMs(text) })),
      alerts: best.alerts,
      debug: bestScore ? { ...bestScore, candidates: parsed.length } : undefined,
    };
    if (plan.messages.length) await this.memory.add(conv, 'assistant', messages.join('\n'));
    return plan;
  }

  private humanize(r: ParsedReply, p: RelProfile, refs: string[]): string[] {
    const avoid = new Set(refs.flatMap((x) => x.toLowerCase().split(/\s+/)));
    const out = r.messages.map((m) => humanizeLine(m, p, this.rng, { typoRate: this.env.TYPO_RATE, avoidLaughs: avoid }));
    const hasLaugh = out.some((l) => l.split(/\s+/).some((t) => isKeysmash(t.replace(/[^\p{L}]/gu, ''))));
    const extra = out.length && !r.alerts.length ? maybeLaughLine(p, this.rng, hasLaugh, avoid) : undefined;
    if (extra) out.splice(this.rng() < 0.5 ? 0 : out.length, 0, extra);
    return out.filter(Boolean);
  }

  /** Latencia: tu distribución real (lognormal), escalada y acotada. Más lenta a horas en que casi no escribes. */
  private firstDelay(p?: RelProfile): number {
    if (!p) return 1500;
    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: this.env.TZ_CHILE }).format(new Date()));
    const sleepy = (p.hours[hour] ?? 0.04) < 0.015 ? 2 : 1;
    const ms = sampleLogNormal(p.latencyMin, this.rng) * 60_000 * this.env.TIME_SCALE * sleepy;
    return clamp(ms, 1200, this.env.MAX_FIRST_DELAY_MS);
  }

  /** Tipeo en celular: ~4-7 caracteres/seg con variación + una micro pausa. */
  private typingMs(text: string): number {
    const cps = clamp(5.2 + 1.2 * normal(this.rng), 2.8, 9);
    const pause = clamp(Math.exp(Math.log(500) + 0.5 * normal(this.rng)), 150, 2500);
    return clamp((text.length / cps) * 1000 + pause, 500, 9000);
  }

  private sampleLaughs(p: RelProfile): string[] {
    return Array.from({ length: 5 }, () => generateKeysmash(p.keysmash, this.rng));
  }

  private now(): string {
    return new Intl.DateTimeFormat('es-CL', {
      timeZone: this.env.TZ_CHILE, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    }).format(new Date());
  }

  // usado por el router pa comandos
  resetConversation(conv: string) {
    return this.memory.reset(conv);
  }
}

/** Historial → mensajes del modelo: junta roles repetidos, parte con user, marca pausas largas. */
export function toModelMessages(history: HistoryMessage[]) {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  let prev: Date | undefined;
  for (const h of history) {
    let content = h.content;
    const at = new Date(h.created_at);
    if (prev && at.getTime() - prev.getTime() > GAP_MS) content = `[pasaron varias horas]\n${content}`;
    prev = at;
    const last = out[out.length - 1];
    if (last && last.role === h.role) last.content += `\n${content}`;
    else out.push({ role: h.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

export type { PlannedMessage };
