/** Parser de exportaciones de WhatsApp (.txt, formato es-CL) → turnos. */

export interface Turn {
  who: 'me' | 'other';
  msgs: string[];
  start: number; // epoch ms
  end: number;
}

const LINE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),? (\d{1,2}):(\d{2})(?:\s?([ap])\.?\s?m\.?)? - ([^:]+?): ([\s\S]*)$/i;
const SYSTEM = /^\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}.* - /;
const SKIP = [
  '<Multimedia omitido>', 'Se eliminó este mensaje', 'Eliminaste este mensaje', 'null',
  'Mensaje de voz', '(archivo adjunto)', 'Media omitted', 'This message was deleted',
];

const PHONE = /\+?\d[\d \-]{7,}\d/g;
const EMAIL = /\S+@\S+\.\S+/g;
const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;

export function redact(t: string): string {
  return t.replace(EMAIL, '[email]').replace(RUT, '[rut]').replace(PHONE, '[fono]');
}

export function parseWhatsApp(raw: string, me: string, gapMin = 10): Turn[] {
  const msgs: { who: 'me' | 'other'; text: string; ts: number }[] = [];
  for (let line of raw.split(/\r?\n/)) {
    line = line.replace(/[‎‏ ]/g, ' ').replace(/ {2,}/g, ' ');
    const m = LINE.exec(line);
    if (m) {
      const [, d, mo, y, h, mi, ampm, who, text] = m;
      let hour = Number(h);
      if (ampm) hour = (hour % 12) + (ampm.toLowerCase() === 'p' ? 12 : 0);
      const year = y.length === 2 ? 2000 + Number(y) : Number(y);
      const ts = new Date(year, Number(mo) - 1, Number(d), hour, Number(mi)).getTime();
      msgs.push({ who: who.trim() === me ? 'me' : 'other', text, ts });
    } else if (SYSTEM.test(line)) {
      continue;
    } else if (msgs.length) {
      msgs[msgs.length - 1].text += '\n' + line;
    }
  }

  const turns: Turn[] = [];
  for (const m of msgs) {
    const text = m.text.replace('<Se editó este mensaje.>', '').trim();
    if (!text || SKIP.some((s) => text.includes(s))) continue;
    const clean = redact(text);
    const last = turns[turns.length - 1];
    if (last && last.who === m.who && m.ts - last.end < gapMin * 60_000) {
      last.msgs.push(clean);
      last.end = m.ts;
    } else {
      turns.push({ who: m.who, msgs: [clean], start: m.ts, end: m.ts });
    }
  }
  return turns;
}

// ---------- filtros ----------

const CODE = /classname|def |return |import |=>|<\/|\{|\};|self\.|grid-cols|\bdiv\b/i;
const OTP = /^\s*\d{4,8}\s*$/m;
const NSFW = /pico|pene|tula|poto|culo|teta|pechug|vagin|chocha|coger|culiar|follar|sexo|mamar|chup|desnud|caliente|cachond|excit|lech|semen|orgasm|condon|corrid|paja|meter|🍆|🍑|💦|🤤|\brica?\b|mojad|calzon|nude|ganas|tocar|lamer|duro|parad|cama/i;
const SENSITIVE = /psic|medic|pastill|remedio|doctor|hospital|depres|ansied|enferm|regla\b|periodo|embaraz|sangr|vomit|suicid|matar|morir|muert|clave|contraseña|password|\[fono\]|\[email\]|\[rut\]/i;

function secretish(s: string): boolean {
  return s.split(/\s+/).some(
    (w) => w.length >= 8 && /\d/.test(w) && /[A-Za-z]/.test(w) && (/[A-Z]/.test(w) || /[^\w]/.test(w)),
  );
}

/** Texto apto para estadística de estilo (sin código, links ni secretos). */
export function okForStyle(s: string): boolean {
  return !CODE.test(s) && !s.includes('http') && s.length < 600 && !OTP.test(s) && !secretish(s);
}

/** Además apto para mostrarse como ejemplo al modelo. */
export function okForExample(s: string): boolean {
  return okForStyle(s) && !NSFW.test(s) && !SENSITIVE.test(s);
}
