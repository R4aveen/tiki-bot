export const REACCIONES = ['❤', '🥰', '👀', '😭', '🤣'] as const;
export type Reaccion = (typeof REACCIONES)[number];

export interface ParsedReply {
  /** Mensajes a enviar, uno por burbuja. */
  messages: string[];
  /** Reacción al último mensaje del otro, si el modelo pidió una. */
  reaction?: Reaccion;
  /** Avisos para el Bastián real. */
  alerts: string[];
  /** El modelo decidió no responder. */
  silent: boolean;
}

const CONTROL = /\[\[\s*(REACCION|AVISAR|NADA)\s*:?\s*([^\]]*)\]\]/gi;

/**
 * Convierte la salida cruda del modelo en burbujas + acciones.
 * Respeta bloques de código (``` ... ```) como un solo mensaje.
 */
export function parseReply(raw: string, maxMessages = 6): ParsedReply {
  const out: ParsedReply = { messages: [], alerts: [], silent: false };

  const text = raw.normalize('NFC').replace(/\uFFFD/g, '').replace(CONTROL, (_m, tag: string, arg: string) => {
    const t = tag.toUpperCase();
    const a = arg.trim();
    if (t === 'NADA') out.silent = true;
    else if (t === 'AVISAR' && a) out.alerts.push(a);
    else if (t === 'REACCION') {
      const r = a.replace(/️/g, '') as Reaccion;
      if ((REACCIONES as readonly string[]).includes(r)) out.reaction = r;
    }
    return '';
  });

  const parts = text.split(/(```[\s\S]*?```)/g);
  for (const part of parts) {
    if (part.startsWith('```')) {
      out.messages.push(part.trim());
      continue;
    }
    for (let line of part.split('\n')) {
      line = line
        .replace(/^\s*(Tú|Tu|Bastián|Basti|Yo)\s*:\s*/i, '') // por si el modelo antepone el nombre
        .replace(/^["“](.*)["”]$/, '$1')
        .trim();
      if (line) out.messages.push(line);
    }
  }

  if (out.messages.length > maxMessages) {
    const head = out.messages.slice(0, maxMessages - 1);
    head.push(out.messages.slice(maxMessages - 1).join(' '));
    out.messages = head;
  }
  if (out.messages.length) out.silent = false; // si hay texto, se manda igual
  return out;
}

/** Delay "humano" antes de mandar una burbuja: ~lo que demoraría en tipearla. */
export function typingDelayMs(text: string, min = 600, max = 4500): number {
  const ms = 350 + text.length * 45;
  return Math.max(min, Math.min(max, ms));
}
