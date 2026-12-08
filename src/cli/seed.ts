/**
 * Carga los ejemplos reales (data/examples.jsonl) en Postgres.
 * Uso: npm run seed -- [ruta]   (por defecto data/examples.jsonl)
 * Cada línea: {"rel":"luna"|"amigo","context":"...","reply":"..."}
 */
import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';

async function main() {
  const file = process.argv[2] ?? join(process.cwd(), 'data', 'examples.jsonl');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(readFileSync(join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  await pool.query('TRUNCATE examples');

  let batch: [string, string, string][] = [];
  let total = 0;
  const flush = async () => {
    if (!batch.length) return;
    const values = batch.map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(',');
    await pool.query(`INSERT INTO examples (rel, context, reply) VALUES ${values}`, batch.flat());
    total += batch.length;
    batch = [];
  };

  for await (const line of createInterface({ input: createReadStream(file) })) {
    if (!line.trim()) continue;
    const { rel, context, reply } = JSON.parse(line);
    if (rel !== 'luna' && rel !== 'amigo') continue;
    batch.push([rel, context, reply]);
    if (batch.length === 1000) await flush();
  }
  await flush();
  await pool.query('ANALYZE examples');
  console.log(`✔ ${total} ejemplos cargados desde ${file}`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
