import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Channel, Inbound } from '../core/types';

/**
 * Chat web propio. Cada persona entra con su token (identidad web:<token>).
 * Entrada: POST /chat/api/send · Salida en vivo: SSE en /chat/api/stream
 */
export class WebChannel implements Channel {
  readonly name = 'web';
  private readonly log = new Logger(WebChannel.name);
  private readonly clients = new Map<string, Set<Response>>();
  private sink?: (m: Inbound) => void;

  async start(sink: (m: Inbound) => void) {
    this.sink = sink;
    this.log.log('chat web en /chat');
  }

  /** Mensaje escrito en la web. Devuelve el id pa reacciones. */
  receive(token: string, text: string): string {
    const ref = randomUUID();
    this.sink?.({ channel: this.name, conversationId: token, senderId: token, text, ref });
    return ref;
  }

  subscribe(token: string, res: Response) {
    let set = this.clients.get(token);
    if (!set) this.clients.set(token, (set = new Set()));
    set.add(res);
    res.on('close', () => set!.delete(res));
  }

  private emit(token: string, event: string, data: unknown) {
    for (const res of this.clients.get(token) ?? []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  async sendText(token: string, text: string) {
    this.emit(token, 'message', { text, at: Date.now() });
  }

  async typing(token: string) {
    this.emit(token, 'typing', {});
  }

  async react(token: string, ref: string, emoji: string) {
    this.emit(token, 'reaction', { ref, emoji });
  }
}
