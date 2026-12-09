/**
 * Núcleo puro del motor (sin Nest, sin DB): lo usan tanto el servidor
 * completo (EngineService) como la función serverless de Vercel (api/chat.ts).
 */
import type { Rol } from '../config/env';
import { ParsedReply, parseReply } from './output-parser';
import { CharLm } from './style/char-lm';
import { generateKeysmash, isKeysmash } from './style/keysmash';
import { argentinismos, chilenizar } from './style/chileno';
import { humanizeLine, maybeLaughLine } from './style/humanizer';
import { RelProfile, styleCard } from './style/profile';
import { Rng, clamp, normal, sampleLogNormal } from './style/random';
import { ScoreBreakdown, copyRatio, scoreCandidate } from './style/scorer';
import type { WordMarkov } from './style/word-markov';
import { DEFAULT_WEIGHTS, Features, scoreWith } from './feedback';
import type { ReplyPlan } from './types';

export interface Example {
  context: string;
  reply: string;
}

export interface HistoryItem {
  role: 'user' | 'assistant';
  content: string;
  at?: number | string | Date;
}

export interface ComposeConfig {
  candidates: number;
  typoRate: number;
  timeScale: number;
  maxFirstDelayMs: number;
  tz: string;
}

export interface ComposeInput {
  rol: Rol;
  /** historial INCLUYENDO el mensaje entrante como último 'user' */
  history: HistoryItem[];
  incoming: string;
  examples: Example[];
  notes: string[];
  profile?: RelProfile;
  lm?: CharLm;
  template: string;
  llm: (system: string, messages: { role: 'user' | 'assistant'; content: string }[]) => Promise<string>;
  cfg: ComposeConfig;
  rng?: Rng;
  onWarn?: (msg: string) => void;
  /** generador matemático de respaldo (si el modelo falla) */
  markov?: WordMarkov;
  /** pesos aprendidos con feedback (regresión logística) */
  weights?: number[];
  /** respuestas que recibieron 👎 (se castiga parecerse a ellas) */
  rejected?: string[];
  /** ejemplos corregidos/aprobados: van primero y como prioridad */
  preferred?: Example[];
}

export interface ComposeResult extends ReplyPlan {
  /** texto final guardable en el historial (burbujas unidas por \n) */
  text: string;
  /** rasgos del candidato elegido (pa aprender del feedback) */
  features?: Features;
}

const INTERLOCUTOR: Record<Rol, string> = {
  luna: 'la Luna, tu polola (modo pareja)',
  bastian: 'el propio Bastián, o sea tú mismo (modo espejo: háblale como a tu mejor amigo)',
};
const GAP_MS = 3 * 60 * 60 * 1000;

export function formatExamples(examples: Example[]): string {
  if (!examples.length) return '(sin ejemplos cargados todavía)';
  return examples.map((e) => `Te escribieron: ${e.context.replace(/\n/g, ' / ')}\nRespondiste:\n${e.reply}`).join('\n\n');
}

export function nowIn(tz: string): string {
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(new Date());
}

export async function compose(input: ComposeInput): Promise<ComposeResult> {
  const { profile: prof, lm, cfg } = input;
  const rng = input.rng ?? Math.random;

  const system = input.template
    .replace('{{INTERLOCUTOR}}', INTERLOCUTOR[input.rol])
    .replace('{{AHORA}}', nowIn(cfg.tz))
    .replace('{{FICHA}}', prof ? styleCard(prof, Array.from({ length: 5 }, () => generateKeysmash(prof.keysmash, rng))) : '(sin ficha estadística todavía)')
    .replace('{{EJEMPLOS}}', formatExamples([...(input.preferred ?? []), ...input.examples]))
    .replace('{{PREFERIDAS}}', input.preferred?.length ? formatExamples(input.preferred) : '(todavía nada)')
    .replace('{{EVITAR}}', input.rejected?.length ? input.rejected.slice(-8).map((r) => `- ${r.replace(/\n/g, ' / ')}`).join('\n') : '(todavía nada)')
    .replace('{{NOTAS}}', input.notes.length ? input.notes.map((n) => `- ${n}`).join('\n') : '(nada por ahora)');

  const messages = toModelMessages(input.history);

  // 1) N candidatos en paralelo
  const raws = await Promise.all(
    Array.from({ length: cfg.candidates }, () =>
      input.llm(system, messages).catch((e: Error) => {
        input.onWarn?.(`candidato falló: ${e.message}`);
        return undefined;
      }),
    ),
  );
  // descarta negativas del modelo ("lo siento, no puedo…"): el Basti nunca habla así
  const REFUSAL = /(lo siento|no puedo (ayudar|continuar|seguir|hablar|generar)|no me es posible|como (modelo|ia|asistente)|no es apropiado|contenido (expl[ií]cito|sexual)|I can['’]t|I'm sorry|I cannot)/i;
  // en modo espejo, "eso con el basti real" también es una evasiva: tú ERES el basti
  const DODGE = input.rol === 'bastian' ? /basti(an)? real|eso (lo )?hablamos (despu[eé]s|con)/i : /$^/;
  let parsed = raws
    .filter((r): r is string => !!r?.trim() && !REFUSAL.test(r) && !DODGE.test(r))
    .map((r) => parseReply(r));
  let usedFallback = false;
  if (!parsed.length) {
    // --- respaldo 100% matemático: nunca dejar sin respuesta ---
    const fb = fallbackReply(input, rng);
    if (!fb.length) throw new Error('ningún candidato del modelo respondió');
    input.onWarn?.('usando generador matemático de respaldo');
    parsed = [{ messages: fb, alerts: [], silent: false }];
    usedFallback = true;
  }

  // 2) selección por estilo + forma − copia
  const refs = input.examples.map((e) => e.reply);
  let best: ParsedReply = parsed[0];
  let score: (ScoreBreakdown & { argentinismos?: number }) | undefined;
  let features: Features | undefined;
  if (prof && lm && !usedFallback) {
    const w = input.weights ?? DEFAULT_WEIGHTS;
    const scored = parsed.map((p) => {
      const s = scoreCandidate(p.messages, prof, lm, refs);
      const text = p.messages.join('\n');
      const f: Features = {
        bits: s.bitsPerChar,
        shape: s.shape,
        copy: s.copy,
        arg: argentinismos(text), // castigo por sonar rioplatense
        neg: input.rejected?.length ? copyRatio(text, input.rejected) : 0, // parecido a respuestas con 👎
      };
      return { p, f, s: { ...s, total: scoreWith(w, f), argentinismos: f.arg } };
    });
    scored.sort((a, b) => b.s.total - a.s.total);
    best = scored[0].p;
    score = scored[0].s;
    features = scored[0].f;
  }

  // 3) chilenizar (por si igual se coló algo) y humanizar
  best = { ...best, messages: best.messages.map((m) => (m.startsWith('```') ? m : chilenizar(m, input.rol === 'luna'))) };
  const lines = prof ? humanize(best, prof, refs, rng, cfg.typoRate) : best.messages;

  // 4) tiempos
  return {
    firstDelayMs: best.silent || !lines.length ? 0 : firstDelay(prof, rng, cfg),
    reaction: best.reaction,
    messages: lines.map((text) => ({ text, typingMs: typingMs(text, rng) })),
    alerts: best.alerts,
    text: lines.join('\n'),
    features,
    debug: { ...(score ?? {}), candidates: parsed.length, fallback: usedFallback },
  };
}

function humanize(r: ParsedReply, p: RelProfile, refs: string[], rng: Rng, typoRate: number): string[] {
  const avoid = new Set(refs.flatMap((x) => x.toLowerCase().split(/\s+/)));
  const out = r.messages.map((m) => humanizeLine(m, p, rng, { typoRate, avoidLaughs: avoid }));
  const hasLaugh = out.some((l) => l.split(/\s+/).some((t) => isKeysmash(t.replace(/[^\p{L}]/gu, ''))));
  const extra = out.length && !r.alerts.length ? maybeLaughLine(p, rng, hasLaugh, avoid) : undefined;
  if (extra) out.splice(rng() < 0.5 ? 0 : out.length, 0, extra);
  return out.filter(Boolean);
}

/** Latencia: tu lognormal real, escalada y acotada; más lenta a horas en que casi no escribes. */
function firstDelay(p: RelProfile | undefined, rng: Rng, cfg: ComposeConfig): number {
  if (!p) return 1500;
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: cfg.tz }).format(new Date()));
  const sleepy = (p.hours[hour] ?? 0.04) < 0.015 ? 2 : 1;
  const ms = sampleLogNormal(p.latencyMin, rng) * 60_000 * cfg.timeScale * sleepy;
  return clamp(ms, 1200, cfg.maxFirstDelayMs);
}

/** Tipeo en celular: ~5 caracteres/seg con ruido normal + micro pausa lognormal. */
function typingMs(text: string, rng: Rng): number {
  const cps = clamp(5.2 + 1.2 * normal(rng), 2.8, 9);
  const pause = clamp(Math.exp(Math.log(500) + 0.5 * normal(rng)), 150, 2500);
  return clamp((text.length / cps) * 1000 + pause, 500, 9000);
}

/** Historial → mensajes del modelo: junta roles repetidos, parte con user, marca pausas largas. */
export function toModelMessages(history: HistoryItem[]) {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  let prev: number | undefined;
  for (const h of history) {
    let content = h.content;
    const at = h.at !== undefined ? new Date(h.at).getTime() : undefined;
    if (at !== undefined && prev !== undefined && at - prev > GAP_MS) content = `[pasaron varias horas]\n${content}`;
    if (at !== undefined) prev = at;
    const last = out[out.length - 1];
    if (last && last.role === h.role) last.content += `\n${content}`;
    else out.push({ role: h.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/**
 * Respaldo sin LLM: toma tu respuesta real más parecida al mensaje (por
 * trigramas), le regenera risas/typos con el humanizador y, si el LM de
 * caracteres lo aprueba, le suma una línea corta generada por Markov.
 */
function fallbackReply(input: ComposeInput, rng: Rng): string[] {
  const out: string[] = [];
  const short = input.examples.filter((e) => e.reply.length <= 80 && !/\d{2,}/.test(e.reply));
  const pick = short[0] ?? input.examples[0];
  if (pick) out.push(...pick.reply.split('\n').slice(0, 3));
  const prof = input.profile;
  if (input.markov && prof && input.lm) {
    const topic = new Set(input.examples.flatMap((e) => e.reply.toLowerCase().split(/\s+/)));
    let best: { l: string; bits: number } | undefined;
    for (let i = 0; i < 8; i++) {
      const l = input.markov.line(rng, { mu: Math.log(14), sigma: 0.4 }, topic);
      if (!l || l.length > 30) continue;
      const bits = input.lm.bitsPerChar(l);
      if (!best || bits < best.bits) best = { l, bits };
    }
    if (best && best.bits < 2.2 && rng() < 0.4 && copyRatio(best.l, input.examples.map((e) => e.reply)) < 0.8) out.push(best.l);
  }
  return out;
}
