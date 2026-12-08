/**
 * Persistencia del feedback en Vercel Blob (privado).
 * - state.json: últimos 600 eventos + pesos aprendidos (lo que lee el motor)
 * - log/<rel>/<ts>.json: copia de cada evento (respaldo, nunca se pisa)
 */
import { get, put } from '@vercel/blob';
import { DEFAULT_WEIGHTS, FeedbackEvent, FeedbackState, sgdStep } from './feedback';

interface StoredState {
  events: FeedbackEvent[];
  weights: number[];
  updates: number;
}

const PATH = 'state.json';
let cache: { at: number; state: FeedbackState; raw: StoredState } | undefined;

async function readRaw(): Promise<StoredState> {
  try {
    const res = await get(PATH, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200) return { events: [], weights: DEFAULT_WEIGHTS, updates: 0 };
    return JSON.parse(await new Response(res.stream).text()) as StoredState;
  } catch {
    return { events: [], weights: DEFAULT_WEIGHTS, updates: 0 };
  }
}

export function feedbackEnabled(): boolean {
  return !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

/** Estado aprendido (cacheado 30 s por instancia). */
export async function loadFeedback(): Promise<FeedbackState | undefined> {
  if (!feedbackEnabled()) return undefined;
  if (cache && Date.now() - cache.at < 30_000) return cache.state;
  const raw = await readRaw();
  const state = new FeedbackState(raw.events, raw.weights?.length === DEFAULT_WEIGHTS.length ? raw.weights : DEFAULT_WEIGHTS);
  cache = { at: Date.now(), state, raw };
  return state;
}

/** Guarda un evento y da un paso de aprendizaje sobre los pesos. */
export async function recordFeedback(e: FeedbackEvent): Promise<{ weights: number[]; total: number }> {
  const raw = await readRaw();
  let weights = raw.weights?.length === DEFAULT_WEIGHTS.length ? raw.weights : DEFAULT_WEIGHTS;
  if (e.features && e.kind !== 'fix') weights = sgdStep(weights, e.features, e.kind === 'up' ? 1 : 0);
  if (e.features && e.kind === 'fix') weights = sgdStep(weights, e.features, 0, 0.03); // corregida = no era tan buena
  const next: StoredState = { events: [...raw.events, e].slice(-600), weights, updates: (raw.updates ?? 0) + 1 };
  await Promise.all([
    put(PATH, JSON.stringify(next), { access: 'private', allowOverwrite: true, contentType: 'application/json' }),
    put(`log/${e.rel}/${e.at}-${e.kind}.json`, JSON.stringify(e), { access: 'private', addRandomSuffix: true, contentType: 'application/json' }),
  ]);
  cache = undefined;
  return { weights, total: next.events.length };
}
