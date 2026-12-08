/**
 * Los modelos tiran al voseo rioplatense ("contame", "tenés", "che").
 * Esto lo pasa a chileno (tuteo + voseo chileno: "teni", "queri", "cachai")
 * y mide cuánto "argentinismo" trae un candidato pa castigarlo en el scoring.
 */

// imperativos voseo argentino → chileno (con usted pa la Luna cuando corresponde)
const IMPERATIVOS: Record<string, string> = {
  contame: 'cuéntame', decime: 'dime', mirá: 'mira', mira: 'mira', vení: 'ven', escuchá: 'escucha',
  pensá: 'piensa', fijate: 'fíjate', avisame: 'avísame', esperá: 'espera', dejá: 'deja', andá: 'anda',
  hacé: 'haz', poné: 'pon', tomá: 'toma', llamame: 'llámame', escribime: 'escríbeme', mandame: 'mándame',
  contáme: 'cuéntame', decíme: 'dime', bancame: 'espérame', pasame: 'pásame', mostrame: 'muéstrame',
  descansá: 'descansa', comé: 'come', dormí: 'duerme', cuidate: 'cuídate', acordate: 'acuérdate',
};

// presente voseo argentino → voseo chileno
const PRESENTE: Record<string, string> = {
  tenés: 'teni', querés: 'queri', sabés: 'sabi', podés: 'podi', sos: 'eri', estás: 'estai', vas: 'vai',
  hacés: 'haci', decís: 'deci', pensás: 'pensai', creés: 'creí', venís: 'veni', comés: 'comi', dormís: 'dormi',
  entendés: 'entendi', sentís: 'sentí', necesitás: 'necesitai', preferís: 'preferi',
};

const PALABRAS: Record<string, string> = {
  che: 'oe', boludo: 'wn', boluda: 'wn', pibe: 'cabro', piba: 'cabra', laburo: 'pega', laburar: 'trabajar',
  quilombo: 'cagazo', bárbaro: 'bacán', barbaro: 'bacán', copado: 'bacán', copada: 'bacán',
  genial: 'bacán', vos: 'tú', posta: 'enserio', chabón: 'loco', guita: 'plata', birra: 'chela',
};

const ARG = new RegExp(
  `(?<!\\p{L})(${[...Object.keys(IMPERATIVOS).filter((k) => k !== 'mira'), ...Object.keys(PRESENTE).filter((k) => !['vas', 'estás'].includes(k)), 'che', 'boludo', 'boluda', 'vos', 'laburo', 'quilombo', 'pibe', 'piba', 'copado', 'bárbaro', 'posta', 'chabón', 'guita', 'birra', 're\\s+(?:lindo|bueno|cansad[oa]|feo)']
    .map((w) => w.replace(/[?]/g, '\\?'))
    .join('|')})(?!\\p{L})`,
  'giu',
);

/** Cuántos rasgos rioplatenses trae (pa penalizar en el scoring). */
export function argentinismos(text: string): number {
  return (text.match(ARG) ?? []).length;
}

function keepCase(src: string, out: string): string {
  if (src === src.toUpperCase() && src.length > 1) return out.toUpperCase();
  if (src[0] === src[0].toUpperCase()) return out[0].toUpperCase() + out.slice(1);
  return out;
}

/**
 * Pasa una línea a chileno. `usted`: con la Luna los imperativos de cariño
 * van con usted ("cuénteme", "dígame"), como escribe Bastián.
 */
export function chilenizar(line: string, usted = false): string {
  let out = line.replace(/(?<!\p{L})\p{L}+(?!\p{L})/gu, (w) => {
    const lw = w.toLowerCase();
    if (usted && (lw === 'contame' || lw === 'contáme')) return keepCase(w, 'cuénteme');
    if (usted && (lw === 'decime' || lw === 'decíme')) return keepCase(w, 'dígame');
    const rep = IMPERATIVOS[lw] ?? PRESENTE[lw] ?? PALABRAS[lw];
    return rep ? keepCase(w, rep) : w;
  });
  // "re lindo" → "super lindo"
  out = out.replace(/(?<!\p{L})re\s+(lindo|linda|bueno|buena|cansad[oa]|feo|fea|loco|loca)(?!\p{L})/giu, 'super $1');
  return out;
}
