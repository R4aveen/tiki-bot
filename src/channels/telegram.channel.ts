import { Logger } from '@nestjs/common';
import { Bot, Context } from 'grammy';
import { Channel, Inbound } from '../core/types';

/** Telegram vía grammY (long polling: no necesita URL pública). */
export class TelegramChannel implements Channel {
  readonly name = 'telegram';
  private readonly log = new Logger(TelegramChannel.name);
  private readonly bot: Bot;

  constructor(token: string) {
    this.bot = new Bot(token);
  }

  async start(sink: (m: Inbound) => void) {
    this.bot.on('message', (ctx) => {
      if (ctx.chat.type !== 'private') return;
      const text = describe(ctx);
      if (!text) return;
      sink({
        channel: this.name,
        conversationId: String(ctx.chat.id),
        senderId: String(ctx.from.id),
        text,
        ref: String(ctx.message.message_id),
      });
    });
    this.bot.catch((e) => this.log.error(e.message));
    await this.bot.api.deleteWebhook().catch(() => undefined);
    void this.bot.start({ onStart: (me) => this.log.log(`@${me.username} escuchando`) });
  }

  async stop() {
    if (this.bot.isRunning()) await this.bot.stop();
  }

  async sendText(conversationId: string, text: string) {
    await this.bot.api.sendMessage(Number(conversationId), text);
  }

  async typing(conversationId: string) {
    await this.bot.api.sendChatAction(Number(conversationId), 'typing');
  }

  async react(conversationId: string, ref: string, emoji: string) {
    await this.bot.api.setMessageReaction(Number(conversationId), Number(ref), [
      { type: 'emoji', emoji: emoji as '❤' },
    ]);
  }
}

function describe(ctx: Context): string | undefined {
  const m = ctx.message;
  if (!m) return;
  if (m.text) return m.text;
  if (m.sticker) return `[mandó un sticker ${m.sticker.emoji ?? ''}]`;
  if (m.photo) return `[mandó una foto${m.caption ? `: "${m.caption}"` : ''}]`;
  if (m.voice || m.audio) return '[mandó un audio que no puedes escuchar ahora]';
  if (m.video || m.video_note) return '[mandó un video]';
  if (m.animation) return '[mandó un gif]';
  if (m.location) return '[mandó su ubicación]';
  return '[mandó algo]';
}
