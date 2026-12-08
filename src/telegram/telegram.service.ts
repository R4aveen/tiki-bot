import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ModelMessage } from 'ai';
import { Bot, Context } from 'grammy';
import { ENV, Env, Rol } from '../config/env';
import { LlmService } from '../llm/llm.service';
import { HistoryMessage, MemoryService } from '../memory/memory.service';
import { parseReply, typingDelayMs } from '../persona/output-parser';
import { PersonaService } from '../persona/persona.service';
import { Debouncer } from './debouncer';

interface Incoming {
  text: string;
  messageId: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = 3 * 60 * 60 * 1000;

@Injectable()
export class TelegramService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(TelegramService.name);
  readonly bot: Bot;
  private readonly debouncer: Debouncer<Incoming>;
  private readonly ownerId: number;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly memory: MemoryService,
    private readonly persona: PersonaService,
    private readonly llm: LlmService,
  ) {
    this.bot = new Bot(env.TELEGRAM_BOT_TOKEN);
    this.ownerId = [...env.users].find(([, r]) => r === 'bastian')![0];
    this.debouncer = new Debouncer(env.DEBOUNCE_MS, (key, items) => this.respond(Number(key), items), (e) =>
      this.log.error(e instanceof Error ? e.stack : String(e)),
    );
    this.registerHandlers();
  }

  async onApplicationBootstrap() {
    await this.bot.api
      .setMyCommands([
        { command: 'id', description: 'Muestra tu ID de Telegram' },
        { command: 'reset', description: 'Borra el historial de este chat' },
      ])
      .catch((e) => this.log.warn(`setMyCommands: ${e.message}`));
    if (this.env.BOT_MODE === 'webhook') {
      const url = `${this.env.PUBLIC_URL}/telegram/webhook`;
      await this.bot.api.setWebhook(url, { secret_token: this.env.WEBHOOK_SECRET, drop_pending_updates: true });
      this.log.log(`Webhook en ${url}`);
    } else {
      await this.bot.api.deleteWebhook({ drop_pending_updates: true });
      void this.bot.start({ onStart: (me) => this.log.log(`Polling como @${me.username}`) });
    }
  }

  async onModuleDestroy() {
    if (this.bot.isRunning()) await this.bot.stop();
  }

  private rolOf(ctx: Context): Rol | undefined {
    return ctx.from ? this.env.users.get(ctx.from.id) : undefined;
  }

  private registerHandlers() {
    const bot = this.bot;

    // /id funciona para cualquiera: sirve pa sacar los IDs al configurar
    bot.command('id', (ctx) => ctx.reply(`tu id es ${ctx.from?.id}`));

    // Todo lo demás: solo usuarios permitidos y solo en privado
    bot.use(async (ctx, next) => {
      if (ctx.chat?.type !== 'private' || !this.rolOf(ctx)) return;
      await next();
    });

    bot.command('reset', async (ctx) => {
      await this.memory.reset(ctx.chat.id);
      await ctx.reply('listo borre todo jsjdjd');
    });

    // --- comandos solo del Bastián real ---
    const owner = bot.filter((ctx) => this.rolOf(ctx) === 'bastian');
    owner.command('recuerda', async (ctx) => {
      const t = ctx.match.trim();
      if (!t) return ctx.reply('uso: /recuerda el viernes vamos donde mi mama');
      await this.memory.addNote(t);
      await ctx.reply('anotado hrmno');
    });
    owner.command('notas', async (ctx) => {
      const notes = await this.memory.notes();
      await ctx.reply(notes.length ? notes.map((n) => `${n.id}. ${n.content}`).join('\n') : 'no hay notas');
    });
    owner.command('olvida', async (ctx) => {
      const ok = await this.memory.deleteNote(Number(ctx.match));
      await ctx.reply(ok ? 'borrada' : 'esa nota no existe');
    });
    owner.command('pausa', async (ctx) => {
      await this.memory.setPaused(true);
      await ctx.reply('pausado: no le respondo a la luna hasta /reanudar');
    });
    owner.command('reanudar', async (ctx) => {
      await this.memory.setPaused(false);
      await ctx.reply('de vuelta 😎');
    });

    // --- mensajes normales ---
    bot.on('message', (ctx) => {
      const text = this.describe(ctx);
      if (!text) return;
      this.debouncer.push(String(ctx.chat.id), { text, messageId: ctx.message.message_id });
    });

    bot.catch((err) => this.log.error(`grammY: ${err.message}`));
  }

  /** Convierte cualquier tipo de mensaje en texto que el modelo entienda. */
  private describe(ctx: Context): string | undefined {
    const m = ctx.message;
    if (!m) return;
    if (m.text) return m.text.startsWith('/') ? undefined : m.text;
    if (m.sticker) return `[mandó un sticker ${m.sticker.emoji ?? ''}]`;
    if (m.photo) return `[mandó una foto${m.caption ? `: "${m.caption}"` : ''}]`;
    if (m.voice || m.audio) return '[mandó un audio que no puedes escuchar ahora]';
    if (m.video || m.video_note) return '[mandó un video]';
    if (m.animation) return '[mandó un gif]';
    if (m.location) return '[mandó su ubicación]';
    return '[mandó algo]';
  }

  private async respond(chatId: number, items: Incoming[]) {
    const rol = this.env.users.get(chatId); // en privado chatId == userId
    if (!rol) return;
    const incoming = items.map((i) => i.text).join('\n');
    await this.memory.add(chatId, 'user', incoming);

    if (rol === 'luna' && (await this.memory.isPaused())) return;

    const [history, system] = await Promise.all([
      this.memory.history(chatId),
      this.persona.buildSystemPrompt(rol, incoming),
    ]);

    await this.bot.api.sendChatAction(chatId, 'typing').catch(() => undefined);
    const raw = await this.llm.reply(system, toModelMessages(history));
    const parsed = parseReply(raw);

    if (parsed.reaction) {
      const last = items[items.length - 1].messageId;
      await this.bot.api
        .setMessageReaction(chatId, last, [{ type: 'emoji', emoji: parsed.reaction }])
        .catch(() => undefined);
    }

    for (const msg of parsed.messages) {
      await this.bot.api.sendChatAction(chatId, 'typing').catch(() => undefined);
      await sleep(typingDelayMs(msg));
      await this.bot.api.sendMessage(chatId, msg);
    }
    if (parsed.messages.length) await this.memory.add(chatId, 'assistant', parsed.messages.join('\n'));

    if (parsed.alerts.length && chatId !== this.ownerId) {
      const quien = rol === 'luna' ? 'la Luna' : 'alguien';
      await this.bot.api.sendMessage(
        this.ownerId,
        `🔔 Ojo con ${quien}:\n${parsed.alerts.map((a) => `• ${a}`).join('\n')}\n\nÚltimo mensaje: "${incoming.slice(0, 300)}"`,
      );
    }
  }
}

/**
 * Historial → mensajes del modelo. Junta roles repetidos, parte siempre
 * con 'user' y marca cuando pasaron horas entre mensajes (pa que no
 * siga una conversa de ayer como si nada).
 */
export function toModelMessages(history: HistoryMessage[]): ModelMessage[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  let prev: Date | undefined;
  for (const h of history) {
    let content = h.content;
    const at = new Date(h.created_at);
    if (prev && at.getTime() - prev.getTime() > GAP_MS) content = `[pasaron varias horas]\n${content}`;
    prev = at;
    const last = out[out.length - 1];
    if (last && last.role === h.role) last.content += `\n${content}`;
    else out.push({ role: h.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}
