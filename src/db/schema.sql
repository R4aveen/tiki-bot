CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Historial de cada chat (lo que ve el modelo como contexto)
CREATE TABLE IF NOT EXISTS messages (
  id         BIGSERIAL PRIMARY KEY,
  conv       TEXT        NOT NULL,  -- canal:conversación
  role       TEXT        NOT NULL CHECK (role IN ('user', 'assistant')),
  content    TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_idx ON messages (conv, id DESC);

-- Respuestas reales de Bastián sacadas de WhatsApp (retrieval por similitud)
CREATE TABLE IF NOT EXISTS examples (
  id      SERIAL PRIMARY KEY,
  rel     TEXT NOT NULL,          -- 'luna' | 'amigo'
  context TEXT NOT NULL,          -- lo que le escribieron
  reply   TEXT NOT NULL           -- lo que respondió él
);
CREATE INDEX IF NOT EXISTS examples_ctx_trgm ON examples USING gist (context gist_trgm_ops);
CREATE INDEX IF NOT EXISTS examples_rel_idx ON examples (rel);

-- Cosas que el Bastián real le pide recordar al bot
CREATE TABLE IF NOT EXISTS notes (
  id         SERIAL PRIMARY KEY,
  content    TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Flags simples (ej: pausa)
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
