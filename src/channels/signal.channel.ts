import { Logger } from '@nestjs/common';
import { Channel, Inbound } from '../core/types';

/**
 * Signal vía signal-cli-rest-api (https://github.com/bbernhard/signal-cli-rest-api)
 * en MODE=json-rpc. Recibe por WebSocket y manda por REST.
 * El número del bot tiene que estar registrado/vinculado en ese contenedor.
 */
export class SignalChannel implements Channel {
  readonly name = 'signal';
  private readonly log = new Logger(SignalChannel.name);
  private ws?: WebSocket;
  private stopped = false;

  constructor(
    private readonly apiUrl: string,
    private readonly number: string,
  ) {}

  async start(sink: (m: Inbound) => void) {
    const connect = () => {
      const url = `${this.apiUrl.replace(/^http/, 'ws')}/v1/receive/${encodeURIComponent(this.number)}`;
      this.ws = new WebSocket(url);
      this.ws.onopen = () => this.log.log(`conectado como ${this.number}`);
      this.ws.onmessage = (ev) => {
        try {
          const env = JSON.parse(String(ev.data))?.envelope;
          const dm = env?.dataMessage;
          if (!env || !dm || dm.groupInfo) return;
          let text: string | undefined = dm.message;
          if (!text && dm.sticker) text = '[mandó un sticker]';
          if (!text && dm.attachments?.length) {
            const type: string = dm.attachments[0].contentType ?? '';
            text = type.startsWith('audio') ? '[mandó un audio que no puedes escuchar ahora]'
              : type.startsWith('image') ? '[mandó una foto]' : '[mandó un archivo]';
          }
          if (!text) return;
          const sender = env.sourceNumber ?? env.sourceUuid ?? env.source;
          sink({ channel: this.name, conversationId: sender, senderId: sender, text, ref: String(dm.timestamp ?? env.timestamp) });
        } catch (e) {
          this.log.warn(`mensaje raro de signal: ${(e as Error).message}`);
        }
      };
      this.ws.onclose = () => {
        if (!this.stopped) setTimeout(connect, 3000);
      };
      this.ws.onerror = () => this.log.warn('websocket de signal con error, reintentando…');
    };
    connect();
  }

  async stop() {
    this.stopped = true;
    this.ws?.close();
  }

  private async call(method: string, path: string, body: unknown) {
    const res = await fetch(`${this.apiUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`signal ${path}: ${res.status} ${await res.text()}`);
  }

  async sendText(to: string, text: string) {
    await this.call('POST', '/v2/send', { number: this.number, recipients: [to], message: text });
  }

  async typing(to: string) {
    await this.call('PUT', `/v1/typing-indicator/${encodeURIComponent(this.number)}`, { recipient: to });
  }

  async react(to: string, ref: string, emoji: string, senderId: string) {
    await this.call('POST', `/v1/reactions/${encodeURIComponent(this.number)}`, {
      recipient: to,
      reaction: emoji,
      target_author: senderId,
      timestamp: Number(ref),
    });
  }
}
