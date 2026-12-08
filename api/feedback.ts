/**
 * POST /api/feedback  { kind: 'up'|'down'|'fix', context, reply, correction?, features? }
 * GET  /api/feedback?token=…   → resumen de lo aprendido (solo Bastián)
 */
import type { FeedbackEvent, FeedbackKind, Features } from '../src/core/feedback';
import { feedbackEnabled, loadFeedback, recordFeedback } from '../src/core/feedback-store';

function rolOf(token: string): 'luna' | 'bastian' | undefined {
  for (const pair of (process.env.TOKENS ?? '').split(',')) {
    const [tok, rol] = pair.split('=').map((s) => s?.trim());
    if (tok && tok === token && (rol === 'luna' || rol === 'bastian')) return rol;
  }
  return undefined;
}

const clip = (s: unknown, n = 2000) => String(s ?? '').slice(0, n);

export async function POST(req: Request): Promise<Response> {
  const rol = rolOf(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
  if (!rol) return Response.json({ error: 'no autorizado' }, { status: 403 });
  if (!feedbackEnabled()) return Response.json({ error: 'feedback sin almacenamiento configurado' }, { status: 503 });

  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = b.kind as FeedbackKind;
  if (!['up', 'down', 'fix'].includes(kind)) return Response.json({ error: 'kind inválido' }, { status: 400 });
  if (kind === 'fix' && rol !== 'bastian') return Response.json({ error: 'solo el Basti corrige' }, { status: 403 });

  const f = b.features as Partial<Features> | undefined;
  const features =
    f && ['bits', 'shape', 'copy', 'arg', 'neg'].every((k) => Number.isFinite((f as Record<string, number>)[k]))
      ? (f as Features)
      : undefined;
  const event: FeedbackEvent = {
    rel: rol === 'luna' ? 'luna' : 'amigo',
    kind,
    context: clip(b.context),
    reply: clip(b.reply),
    correction: kind === 'fix' ? clip(b.correction) : undefined,
    features,
    at: Date.now(),
  };
  if (!event.reply || (kind === 'fix' && !event.correction)) return Response.json({ error: 'faltan datos' }, { status: 400 });

  const r = await recordFeedback(event);
  return Response.json({ ok: true, ...r });
}

export async function GET(req: Request): Promise<Response> {
  const token = new URL(req.url).searchParams.get('token') ?? '';
  if (rolOf(token) !== 'bastian') return Response.json({ error: 'no autorizado' }, { status: 403 });
  const st = await loadFeedback();
  if (!st) return Response.json({ enabled: false });
  const count = (k: string) => st.events.filter((e) => e.kind === k).length;
  return Response.json({
    enabled: true,
    events: st.events.length,
    up: count('up'),
    down: count('down'),
    fixes: count('fix'),
    weights: Object.fromEntries(['sesgo', 'estilo', 'forma', 'anti_copia', 'anti_argentino', 'anti_rechazadas'].map((k, i) => [k, Number(st.weights[i].toFixed(3))])),
  });
}
