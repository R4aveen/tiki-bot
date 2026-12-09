/**
 * Función serverless (Vercel) del chat web. Sin base de datos: el historial
 * vive en el navegador y el motor corre stateless con los datos del vault.
 *
 * POST /api/chat  { history: [{role, content, at}], incoming: string }
 * Header: Authorization: Bearer <token>   (TOKENS="token=luna,otro=bastian")
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { generateText as GenerateText } from 'ai';
import type { Rol } from '../src/config/env';
import { HistoryItem, compose } from '../src/core/compose';
import { MemoryRetrieval } from '../src/core/memory-retrieval';
import { CharLm } from '../src/core/style/char-lm';
import type { Rel, StyleProfile } from '../src/core/style/profile';
import { openVault } from '../src/core/vault';
import { WordMarkov } from '../src/core/style/word-markov';
import { loadFeedback } from '../src/core/feedback-store';

export const maxDuration = 60;

// 'ai' es ESM-only y esta función compila a CommonJS: import dinámico real (sin que TS lo convierta en require)
const esmImport = new Function('m', 'return import(m)') as (m: string) => Promise<{ generateText: typeof GenerateText }>;

interface Loaded {
  template: string;
  style?: StyleProfile;
  lms: Partial<Record<Rel, CharLm>>;
  retrieval?: MemoryRetrieval;
  markov: Partial<Record<Rel, WordMarkov>>;
}
let cache: Loaded | undefined;
let workingModel: string | undefined;
/** modelos que el plan no permite: no reintentarlos por 10 min */
const blocked = new Map<string, number>();

function load(): Loaded {
  if (cache) return cache;
  const root = process.cwd();
  const template = readFileSync(join(root, 'prompts', 'system.md'), 'utf8');
  const out: Loaded = { template, lms: {}, markov: {} };
  if (process.env.DATA_KEY) {
    try {
      const v = openVault(readFileSync(join(root, 'vault', 'bundle.enc')), process.env.DATA_KEY);
      out.style = v.style;
      for (const [rel, p] of Object.entries(v.style.rels)) out.lms[rel as Rel] = new CharLm(p!.lm);
      out.retrieval = new MemoryRetrieval(v.examples.map(([rel, context, reply]) => ({ rel, context, reply })));
      for (const rel of ['luna', 'amigo'] as Rel[]) {
        // modo espejo aprende de tus chats con amigos SIN filtro de contenido
        const src = rel === 'amigo' && v.examples.some((e) => e[0] === 'amigo_raw') ? 'amigo_raw' : rel;
        out.markov[rel] = new WordMarkov(v.examples.filter((e) => e[0] === src).flatMap((e) => e[2].split('\n')));
      }
    } catch (e) {
      console.error('no pude abrir el vault:', (e as Error).message);
    }
  }
  return (cache = out);
}

function identities(): Map<string, Rol> {
  const m = new Map<string, Rol>();
  for (const pair of (process.env.TOKENS ?? '').split(',')) {
    const [tok, rol] = pair.split('=').map((s) => s?.trim());
    if (tok && (rol === 'luna' || rol === 'bastian')) m.set(tok, rol);
  }
  return m;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

export async function POST(req: Request): Promise<Response> {
  return handle(req);
}

// ojo: Vercel le pasa un 2º argumento (contexto) a POST, por eso el override va aparte
async function handle(req: Request, modelOverride?: string): Promise<Response> {
  const token = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  const rol = identities().get(token);
  if (!rol) return Response.json({ error: 'no autorizado' }, { status: 403 });

  let body: { history?: HistoryItem[]; incoming?: string; probe?: boolean };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'json inválido' }, { status: 400 });
  }
  if (body.probe) return Response.json({ ok: true, rol });

  const incoming = String(body.incoming ?? '').slice(0, 4000).trim();
  if (!incoming) return Response.json({ error: 'mensaje vacío' }, { status: 400 });
  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-40)
    .filter((h) => (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
    .map((h) => ({ role: h.role, content: h.content.slice(0, 4000), at: h.at }));
  history.push({ role: 'user', content: incoming, at: Date.now() });

  const data = load();
  const rel: Rel = rol === 'luna' ? 'luna' : 'amigo';
  const models = (modelOverride ?? process.env.MODEL ?? 'openai/gpt-5-mini').split(',').map((x) => x.trim()).filter(Boolean);

  const fb = await loadFeedback().catch(() => undefined);
  try {
    const plan = await compose({
      rol,
      history,
      incoming,
      // espejo: más ejemplos y sacados directo de tus chats sin filtrar
      examples:
        (rol === 'bastian'
          ? data.retrieval?.similar('amigo_raw', incoming, num(process.env.EXAMPLES_K_ESPEJO, 45))
          : data.retrieval?.similar(rel, incoming, num(process.env.EXAMPLES_K, 30))) ?? [],
      notes: (process.env.NOTES ?? '').split('|').map((s) => s.trim()).filter(Boolean),
      profile: data.style?.rels[rel],
      lm: data.lms[rel],
      markov: data.markov[rel],
      weights: fb?.weights,
      rejected: fb?.rejected(rel),
      preferred: fb?.preferred(rel, incoming),
      template: data.template,
      llm: async (system, messages) => {
        if (models[0] === 'mock') return ['[[REACCION:🥰]]\nHola mi cielo\nComo está usted?', 'jajaja\nque paso amor?'][Math.floor(Math.random() * 2)];
        const { generateText } = await esmImport('ai');
        let last: unknown;
        // prueba los modelos en orden; recuerda el primero que funcionó
        const order = workingModel ? [workingModel, ...models.filter((x) => x !== workingModel)] : models;
        for (const m of order.filter((x) => (blocked.get(x) ?? 0) < Date.now())) {
          const reasoning = /openai\/(gpt-5|o\d)/.test(m);
          try {
            const { text } = await generateText({
              model: m, // AI Gateway: en Vercel se autentica solo con OIDC o AI_GATEWAY_API_KEY
              instructions: system,
              messages,
              // los modelos de razonamiento no aceptan temperatura y gastan tokens pensando
              ...(reasoning
                ? { maxOutputTokens: 4000, providerOptions: { openai: { reasoningEffort: 'minimal' } } }
                : { temperature: num(process.env.TEMPERATURE, 1), maxOutputTokens: 800 }),
              maxRetries: 0,
            });
            if (!text.trim()) throw new Error('respuesta vacía');
            workingModel = m;
            return text;
          } catch (e) {
            last = e;
            if (/free tier|do not have access/i.test((e as Error).message)) blocked.set(m, Date.now() + 10 * 60_000);
            console.warn(`modelo ${m} falló: ${(e as Error).message.slice(0, 200)}`);
          }
        }
        throw last;
      },
      cfg: {
        candidates: num(process.env.CANDIDATES, 3),
        typoRate: num(process.env.TYPO_RATE, 0.012),
        timeScale: num(process.env.TIME_SCALE, 0.15),
        maxFirstDelayMs: num(process.env.MAX_FIRST_DELAY_MS, 20_000),
        tz: 'America/Santiago',
      },
      onWarn: (m) => console.warn(m),
    });
    // los avisos 🔔 no aplican en modo web serverless; se registran en los logs
    if (plan.alerts.length) console.log('AVISO:', plan.alerts.join(' | '));
    return Response.json({
      firstDelayMs: plan.firstDelayMs,
      reaction: plan.reaction ?? null,
      messages: plan.messages,
      text: plan.text,
      styled: !!data.style,
      debug: plan.debug,
      model: workingModel,
      features: plan.features ?? null,
      learned: fb ? fb.events.length : 0,
    });
  } catch (e) {
    console.error(e);
    return Response.json({ error: 'el modelo no respondió, intenta de nuevo' }, { status: 502 });
  }
}

/** Diagnóstico rápido desde el navegador: /api/chat?token=…&msg=hola */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') ?? '';
  const msg = url.searchParams.get('msg');
  if (!msg) return Response.json({ ok: true, vault: !!load().style, uso: '/api/chat?token=…&msg=hola' });
  return handle(
    new Request(req.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ incoming: msg, history: [] }),
    }),
    url.searchParams.get('model') ?? undefined,
  );
}
