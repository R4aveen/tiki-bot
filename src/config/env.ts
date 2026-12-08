import { z } from 'zod';

export type Rol = 'bastian' | 'luna';

const schema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(20),
  /** "123456:bastian,789012:luna" — solo estos IDs pueden hablar con el bot */
  ALLOWED_USERS: z.string().min(3),
  DATABASE_URL: z.string().url(),
  /** Modelo vía Vercel AI Gateway (necesita AI_GATEWAY_API_KEY en el entorno) */
  MODEL: z.string().default('anthropic/claude-sonnet-5.5'),
  TEMPERATURE: z.coerce.number().default(0.9),
  /** polling = sin URL pública (ideal pa servidor en casa). webhook = necesita PUBLIC_URL */
  BOT_MODE: z.enum(['polling', 'webhook']).default('polling'),
  PUBLIC_URL: z.string().url().optional(),
  WEBHOOK_SECRET: z.string().min(16).optional(),
  PORT: z.coerce.number().default(3000),
  /** Cuánto esperar a que la persona deje de escribir antes de responder */
  DEBOUNCE_MS: z.coerce.number().default(4000),
  /** Mensajes de historial que ve el modelo */
  HISTORY_LIMIT: z.coerce.number().default(40),
  /** Ejemplos reales recuperados por respuesta */
  EXAMPLES_K: z.coerce.number().default(12),
  TZ_CHILE: z.string().default('America/Santiago'),
});

export type Env = z.infer<typeof schema> & { users: Map<number, Rol> };

export function loadEnv(): Env {
  const env = schema.parse(process.env);
  if (env.BOT_MODE === 'webhook' && (!env.PUBLIC_URL || !env.WEBHOOK_SECRET)) {
    throw new Error('BOT_MODE=webhook necesita PUBLIC_URL y WEBHOOK_SECRET');
  }
  const users = new Map<number, Rol>();
  for (const pair of env.ALLOWED_USERS.split(',')) {
    const [id, rol] = pair.split(':').map((s) => s.trim());
    if (!/^\d+$/.test(id) || (rol !== 'bastian' && rol !== 'luna')) {
      throw new Error(`ALLOWED_USERS mal formado en "${pair}" (usa id:bastian o id:luna)`);
    }
    users.set(Number(id), rol);
  }
  if (![...users.values()].includes('bastian')) throw new Error('ALLOWED_USERS necesita un id con rol bastian');
  return { ...env, users };
}

export const ENV = Symbol('ENV');
