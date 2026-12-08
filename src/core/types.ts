import { Reaccion } from './output-parser';

/** Mensaje entrante normalizado, venga del canal que venga. */
export interface Inbound {
  channel: string;
  /** id de la conversación dentro del canal (chat id, número, token web) */
  conversationId: string;
  /** id del remitente dentro del canal; identidad = `${channel}:${senderId}` */
  senderId: string;
  /** texto o descripción ("[mandó un sticker 😂]") */
  text: string;
  /** referencia pa reaccionar / marcar leído (message id, timestamp, wamid) */
  ref?: string;
}

export interface PlannedMessage {
  text: string;
  /** cuánto "tipea" antes de mandar este mensaje */
  typingMs: number;
}

/** Lo que el motor decide hacer; el canal solo lo ejecuta. */
export interface ReplyPlan {
  /** espera antes de empezar a escribir (simula que no estaba mirando el celu) */
  firstDelayMs: number;
  reaction?: Reaccion;
  messages: PlannedMessage[];
  alerts: string[];
  debug?: Record<string, unknown>;
}

/** Contrato que implementa cada conector. */
export interface Channel {
  readonly name: string;
  /** Arranca el conector; cada mensaje entrante va a `sink`. */
  start(sink: (m: Inbound) => void): Promise<void>;
  stop?(): Promise<void>;
  sendText(conversationId: string, text: string): Promise<void>;
  typing?(conversationId: string, ref?: string): Promise<void>;
  react?(conversationId: string, ref: string, emoji: string, senderId: string): Promise<void>;
}

export const CHANNELS = Symbol('CHANNELS');
