/**
 * Post-proceso estocástico calibrado con TUS tasas reales: no inventa estilo,
 * lo empuja hacia tus distribuciones (tildes, minúsculas, puntuación, typos,
 * risas). Todo con probabilidades, así dos respuestas nunca quedan iguales.
 */
import { generateKeysmash, isKeysmash } from './keysmash';
import { RelProfile } from './profile';
import { Rng } from './random';

const STRIP_ACCENT: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U' };
const QWERTY = ['qwertyuiop', 'asdfghjklñ', 'zxcvbnm'];
const LAUGH_WORD = /^(?:ja|je|ji|js|jsj|jaj)[ajeisdk]*$/i;

function neighbor(c: string, rng: Rng): string {
  const lc = c.toLowerCase();
  for (let r = 0; r < QWERTY.length; r++) {
    const i = QWERTY[r].indexOf(lc);
    if (i < 0) continue;
    const opts = [QWERTY[r][i - 1], QWERTY[r][i + 1]].filter(Boolean);
    const n = opts[Math.floor(rng() * opts.length)] ?? lc;
    return c === lc ? n : n.toUpperCase();
  }
  return c;
}

/** Un typo realista: tecla vecina, letras cambiadas, letra comida o doble. */
export function typo(word: string, rng: Rng): string {
  if (word.length < 4 || !/^[a-zñáéíóú]+$/i.test(word)) return word;
  const i = 1 + Math.floor(rng() * (word.length - 2));
  const r = rng();
  if (r < 0.35) return word.slice(0, i) + neighbor(word[i], rng) + word.slice(i + 1);
  if (r < 0.65) return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
  if (r < 0.85) return word.slice(0, i) + word.slice(i + 1);
  return word.slice(0, i) + word[i] + word.slice(i);
}

export interface HumanizeOptions {
  typoRate: number; // por palabra
  avoidLaughs?: Set<string>;
}

export function humanizeLine(line: string, p: RelProfile, rng: Rng, opt: HumanizeOptions): string {
  if (line.startsWith('```')) return line;

  // 1) risas: cualquier risa del modelo se reemplaza por una generada con tu cadena de Markov
  let out = line
    .split(/(\s+)/)
    .map((tok) => {
      if (!tok.trim()) return tok;
      const bare = tok.replace(/[^\p{L}]/gu, '');
      if (bare.length >= 4 && (isKeysmash(bare) || LAUGH_WORD.test(bare))) {
        const fam = bare === bare.toUpperCase() ? 'caps' : 'lower';
        return tok.replace(bare, generateKeysmash(p.keysmash, rng, fam, opt.avoidLaughs));
      }
      return tok;
    })
    .join('');

  // 2) signos invertidos y punto final
  if (rng() > p.pInvertedMark) out = out.replace(/[¿¡]/g, '');
  out = out.replace(/,(\s)/g, (m, sp) => (rng() > p.pComma ? sp : m));
  if (/[^.]\.$/.test(out) && rng() > p.pFinalPeriod) out = out.slice(0, -1);

  // 3) tildes: te las comes con tu tasa real
  out = out.replace(/[áéíóúÁÉÍÓÚ]/g, (c) => (rng() > p.pAccent ? STRIP_ACCENT[c] : c));

  // 4) minúscula inicial (si no es una línea en mayúsculas a propósito)
  if (out !== out.toUpperCase() && /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(out) && rng() < p.pLowerStart) {
    out = out[0].toLowerCase() + out.slice(1);
  }

  // 5) typos ocasionales
  if (opt.typoRate > 0) {
    out = out
      .split(/(\s+)/)
      .map((w) => (w.trim() && !isKeysmash(w) && rng() < opt.typoRate ? typo(w, rng) : w))
      .join('');
  }
  return out;
}

/** Muestra una risa suelta nueva (pa cuando el modelo no puso y tu tasa dice que toca). */
export function maybeLaughLine(p: RelProfile, rng: Rng, already: boolean, avoid?: Set<string>): string | undefined {
  if (already) return undefined;
  // el modelo ya decide bastante bien cuándo reír: solo agregamos una fracción de tu tasa
  return rng() < p.pLaughTurn * p.pLaughAlone * 0.35 ? generateKeysmash(p.keysmash, rng, undefined, avoid) : undefined;
}
