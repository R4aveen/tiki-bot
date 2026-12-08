import { Logger } from '@nestjs/common';
import { Channel, Inbound } from '../core/types';

interface WaMessage {
  from: string;
  id: string;
  type: string;
  text?: { body: string };
  image?: { caption?: string };
  sticker?: unknown;
  audio?: unknown;
  reaction?: { emoji?: string };
}

/**
 * WhatsApp oficial (Cloud API de Meta). Necesita un número dedicado al bot
 * en una app de Meta for Developers. Los mensajes llegan por webhook a
 * /channels/whatsapp/webhook (lo registra el WebhooksController).
 */
export class WhatsAppChannel implements Channel {
  readonly name = 'whatsapp';
  private readonly log = new Logger(WhatsAppChannel.name);
  private sink?: (m: Inbound) => void;

  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
    readonly verifyToken: string,
    private readonly apiVersion: string,
  ) {}

  async start(sink: (m: Inbound) => void) {
    this.sink = sink;
    this.log.log('esperando webhooks en /channels/whatsapp/webhook');
  }

  /** Llamado por el controller con el body del webhook. */
  handleWebhook(body: any) {
    for (const entry of body?.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const m of (change.value?.messages ?? []) as WaMessage[]) {
          const text = describe(m);
          if (!text) continue;
          this.sink?.({ channel: this.name, conversationId: m.from, senderId: m.from, text, ref: m.id });
        }
      }
    }
  }

  private async post(body: Record<string, unknown>) {
    const res = await fetch(`https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
    });
    if (!res.ok) throw new Error(`whatsapp: ${res.status} ${await res.text()}`);
  }

  async sendText(to: string, text: string) {
    await this.post({ to, type: 'text', text: { body: text } });
  }

  /** Marca leído + "escribiendo..." (dura hasta 25 s o hasta el siguiente mensaje). */
  async typing(_to: string, ref?: string) {
    if (ref) await this.post({ status: 'read', message_id: ref, typing_indicator: { type: 'text' } });
  }

  async react(to: string, ref: string, emoji: string) {
    await this.post({ to, type: 'reaction', reaction: { message_id: ref, emoji } });
  }
}

function describe(m: WaMessage): string | undefined {
  switch (m.type) {
    case 'text': return m.text?.body;
    case 'image': return `[mandó una foto${m.image?.caption ? `: "${m.image.caption}"` : ''}]`;
    case 'sticker': return '[mandó un sticker]';
    case 'audio': return '[mandó un audio que no puedes escuchar ahora]';
    case 'video': return '[mandó un video]';
    case 'reaction': return undefined; // reacciones no gatillan respuesta
    default: return '[mandó algo]';
  }
}
