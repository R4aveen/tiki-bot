/**
 * Empaqueta data/style.json + data/examples.jsonl en vault/bundle.enc (cifrado).
 * Uso:  DATA_KEY=<base64 32 bytes> npm run vault
 *       npm run vault -- --new-key   (genera una llave nueva y la muestra)
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openVault, sealVault, VaultData } from '../core/vault';

let key = process.env.DATA_KEY;
if (process.argv.includes('--new-key')) {
  key = randomBytes(32).toString('base64');
  console.log(`DATA_KEY=${key}\n(guárdala como variable de entorno en Vercel; sin ella no se puede leer el bundle)`);
}
if (!key) throw new Error('falta DATA_KEY');

const dir = join(process.cwd(), 'data');
const style = JSON.parse(readFileSync(join(dir, 'style.json'), 'utf8'));
const examples = readFileSync(join(dir, 'examples.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => {
    const { rel, context, reply } = JSON.parse(l);
    return [rel, context, reply] as [string, string, string];
  });

const data: VaultData = { style, examples };
const sealed = sealVault(data, key);
openVault(sealed, key); // verificación
mkdirSync(join(process.cwd(), 'vault'), { recursive: true });
writeFileSync(join(process.cwd(), 'vault', 'bundle.enc'), sealed);
console.log(`✔ vault/bundle.enc (${(sealed.length / 1e6).toFixed(2)} MB, ${examples.length} ejemplos)`);
