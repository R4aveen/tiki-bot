/**
 * Procesa exportaciones de WhatsApp y genera:
 *   data/style.json     → perfil estadístico (lo que usa el motor)
 *   data/examples.jsonl → pares reales filtrados pa referencia de estilo
 *
 * Uso:
 *   npm run ingest -- --me "azathoth" luna=chats/pareja.txt amigo=chats/jerson.txt amigo=chats/otro.txt
 *
 * --me es el nombre con que apareces TÚ en la exportación.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Turn, okForExample, okForStyle, parseWhatsApp } from '../ingest/whatsapp';
import { generateKeysmash } from '../core/style/keysmash';
import { Rel, StyleProfile, buildRelProfile } from '../core/style/profile';
import { seeded } from '../core/style/random';

function main() {
  const args = process.argv.slice(2);
  const meIdx = args.indexOf('--me');
  if (meIdx < 0 || !args[meIdx + 1]) throw new Error('falta --me "tu nombre en WhatsApp"');
  const me = args[meIdx + 1];
  const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(process.cwd(), 'data');
  const inputs = args.filter((a, i) => /^(luna|amigo)=/.test(a) && i !== meIdx + 1);
  if (!inputs.length) throw new Error('pasa al menos un chat: luna=ruta.txt o amigo=ruta.txt');

  const byRel: Record<Rel, Turn[][]> = { luna: [], amigo: [] };
  for (const inp of inputs) {
    const [rel, path] = inp.split(/=(.*)/s) as [Rel, string];
    const turns = parseWhatsApp(readFileSync(path, 'utf8'), me);
    const mine = turns.filter((t) => t.who === 'me').length;
    if (!mine) console.warn(`⚠ ${path}: no encontré mensajes de "${me}"`);
    console.log(`${rel.padEnd(5)} ${path}: ${turns.length} turnos (${mine} tuyos)`);
    byRel[rel].push(turns);
  }

  const profile: StyleProfile = { version: 1, builtAt: new Date().toISOString(), rels: {} };
  const examples: string[] = [];

  for (const rel of ['luna', 'amigo'] as Rel[]) {
    if (!byRel[rel].length) continue;
    // pa estadística: solo texto limpio
    const styleTurns = byRel[rel].flat().map((t) => ({ ...t, msgs: t.msgs.filter(okForStyle) })).filter((t) => t.msgs.length);
    const p = buildRelProfile(styleTurns);
    profile.rels[rel] = p;

    for (const turns of byRel[rel]) {
      for (let i = 1; i < turns.length; i++) {
        const a = turns[i - 1];
        const b = turns[i];
        if (b.who !== 'me' || a.who !== 'other') continue;
        const ctx = a.msgs.join('\n');
        const reply = b.msgs.join('\n');
        if (reply.length < 3 || reply.length > 300 || ctx.length > 300) continue;
        // amigo_raw: modo espejo sin filtro de contenido (solo sin código, links, claves ni datos personales)
        if (rel === 'amigo' && okForStyle(ctx) && okForStyle(reply) && !/\[(fono|email|rut)\]/.test(ctx + reply)) {
          examples.push(JSON.stringify({ rel: 'amigo_raw', context: ctx, reply }));
        }
        if (!okForExample(ctx) || !okForExample(reply)) continue;
        examples.push(JSON.stringify({ rel, context: ctx, reply }));
      }
    }

    const rng = seeded(7);
    const laughs = Array.from({ length: 6 }, () => generateKeysmash(p.keysmash, rng));
    console.log(
      `\n[${rel}] ${p.n} mensajes · largo mediano ${Math.round(Math.exp(p.msgLen.mu))} · ` +
        `tildes ${Math.round(p.pAccent * 100)}% · minúscula ${Math.round(p.pLowerStart * 100)}% · ` +
        `risa ${Math.round(p.pLaughTurn * 100)}% · latencia mediana ${Math.exp(p.latencyMin.mu).toFixed(1)} min`,
    );
    console.log(`  risas generadas: ${laughs.join('  ')}`);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'style.json'), JSON.stringify(profile));
  writeFileSync(join(outDir, 'examples.jsonl'), examples.join('\n') + '\n');
  console.log(`\n✔ ${join(outDir, 'style.json')}\n✔ ${join(outDir, 'examples.jsonl')} (${examples.length} pares)`);
  void dirname;
}

main();
