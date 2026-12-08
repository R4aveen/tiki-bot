import { z } from 'zod';

export type Rol = 'bastian' | 'luna';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v === 'true');

const schema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().default(3000),
  PUBLIC_URL: z.string().url().optional(),

  /**
   * Quién es quién en cada canal: canal:id=rol separados por coma.
   *   telegram:123456=bastian,telegram:789=luna,signal:+56911112222=luna,
   *   whatsapp:56911112222=luna,web:<token-largo>=luna
   */
  IDENTITIES: z.string().min(3),
  /** Dónde te llegan los 🔔 (un canal:id de los de arriba con rol bastian) */
  OWNER_NOTIFY: z.string().optional(),

  // ---- modelo ----
  MODEL: z.string().default('anthropic/claude-sonnet-5.5'),
  TEMPERATURE: z.coerce.number().default(1),
  /** Candidatos que se generan y puntúan por respuesta (1 = sin selección) */
  CANDIDATES: z.coerce.number().int().min(1).max(5).default(3),

  // ---- estilo / tiempos ----
  STYLE_PATH: z.string().default('data/style.json'),
  EXAMPLES_K: z.coerce.number().default(8),
  HISTORY_LIMIT: z.coerce.number().default(40),
  DEBOUNCE_MS: z.coerce.number().default(4000),
  TYPO_RATE: z.coerce.number().default(0.012),
  /** Escala de tu latencia real (0 = responde altiro, 1 = demora lo mismo que tú) */
  TIME_SCALE: z.coerce.number().default(0.15),
  MAX_FIRST_DELAY_MS: z.coerce.number().default(25_000),
  TZ_CHILE: z.string().default('America/Santiago'),

  // ---- canales (cada uno se activa si tiene su config) ----
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  WEB_CHAT: bool,
  SIGNAL_API_URL: z.string().url().optional(),
  SIGNAL_NUMBER: z.string().optional(),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v25.0'),
});

export type Env = z.infer<typeof schema> & { identities: Map<string, Rol> };

export function loadEnv(): Env {
  const env = schema.parse(process.env);
  const identities = new Map<string, Rol>();
  for (const pair of env.IDENTITIES.split(',')) {
    const m = /^\s*([a-z]+:[^=]+)=(bastian|luna)\s*$/.exec(pair);
    if (!m) throw new Error(`IDENTITIES mal formado en "${pair}" (usa canal:id=bastian|luna)`);
    identities.set(m[1], m[2] as Rol);
  }
  if (env.OWNER_NOTIFY && identities.get(env.OWNER_NOTIFY) !== 'bastian') {
    throw new Error('OWNER_NOTIFY tiene que ser una identidad con rol bastian');
  }
  return { ...env, identities };
}

export const ENV = Symbol('ENV');
