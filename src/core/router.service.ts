import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ENV, Env, Rol } from '../config/env';
import { MemoryService } from '../memory/memory.service';
import { Debouncer } from './debouncer';
import { EngineService } from './engine.service';
import { CHANNELS, Channel, Inbound } from './types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Une canales y motor: recibe de cualquier conector, junta ráfagas,
 * resuelve identidad, maneja comandos y ejecuta el plan de respuesta.
 */
@Injectable()
export class RouterService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(RouterService.name);
  private readonly byName = new Map<string, Channel>();
  private readonly debouncer: Debouncer<Inbound>;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(CHANNELS) private readonly channels: Channel[],
    private readonly engine: EngineService,
    private readonly memory: MemoryService,
  ) {
    for (const c of channels) this.byName.set(c.name, c);
    this.debouncer = new Debouncer(env.DEBOUNCE_MS, (key, items) => this.respond(key, items), (e) =>
      this.log.error(e instanceof Error ? e.stack : String(e)),
    );
  }

  async onApplicationBootstrap() {
    if (!this.channels.length) this.log.warn('No hay ningún canal configurado (revisa .env)');
    for (const c of this.channels) {
      await c.start((m) => void this.receive(m).catch((e) => this.log.error(e)));
      this.log.log(`Canal activo: ${c.name}`);
    }
  }

  async onModuleDestroy() {
    for (const c of this.channels) await c.stop?.();
  }

  private rolOf(m: Inbound): Rol | undefined {
    return this.env.identities.get(`${m.channel}:${m.senderId}`);
  }

  async receive(m: Inbound) {
    const ch = this.byName.get(m.channel)!;
    const text = m.text.trim();
    if (text === '/id') return ch.sendText(m.conversationId, `tu identidad es ${m.channel}:${m.senderId}`);

    const rol = this.rolOf(m);
    if (!rol) return; // desconocidos: silencio total

    if (text.startsWith('/')) return this.command(m, rol, ch, text);
    this.debouncer.push(`${m.channel}\u0000${m.conversationId}`, m);
  }

  private async command(m: Inbound, rol: Rol, ch: Channel, text: string) {
    const [cmd, ...rest] = text.split(' ');
    const arg = rest.join(' ').trim();
    const reply = (t: string) => ch.sendText(m.conversationId, t);
    const conv = `${m.channel}:${m.conversationId}`;

    if (cmd === '/reset') {
      await this.memory.reset(conv);
      return reply('listo borre todo jsjdjd');
    }
    if (rol !== 'bastian') return;
    switch (cmd) {
      case '/recuerda':
        if (!arg) return reply('uso: /recuerda el viernes vamos donde mi mama');
        await this.memory.addNote(arg);
        return reply('anotado hrmno');
      case '/notas': {
        const notes = await this.memory.notes();
        return reply(notes.length ? notes.map((n) => `${n.id}. ${n.content}`).join('\n') : 'no hay notas');
      }
      case '/olvida':
        return reply((await this.memory.deleteNote(Number(arg))) ? 'borrada' : 'esa nota no existe');
      case '/pausa':
        await this.memory.setPaused(true);
        return reply('pausado: no le respondo a la luna hasta /reanudar');
      case '/reanudar':
        await this.memory.setPaused(false);
        return reply('de vuelta 😎');
    }
  }

  private async respond(key: string, items: Inbound[]) {
    const first = items[0];
    const ch = this.byName.get(first.channel)!;
    const rol = this.rolOf(first)!;
    const conv = `${first.channel}:${first.conversationId}`;
    const incoming = items.map((i) => i.text).join('\n');
    const lastRef = items[items.length - 1].ref;

    if (rol === 'luna' && (await this.memory.isPaused())) {
      await this.memory.add(conv, 'user', incoming);
      return;
    }

    const plan = await this.engine.reply(conv, rol, incoming);
    if (plan.debug) this.log.debug(`score ${JSON.stringify(plan.debug)}`);

    // 1) "no estaba mirando el celu"
    await sleep(plan.firstDelayMs);
    if (plan.reaction && lastRef && ch.react) {
      await ch.react(first.conversationId, lastRef, plan.reaction, items[items.length - 1].senderId).catch(() => undefined);
    }
    // 2) ráfaga con "escribiendo..."
    for (const msg of plan.messages) {
      await ch.typing?.(first.conversationId, lastRef).catch(() => undefined);
      await sleep(msg.typingMs);
      await ch.sendText(first.conversationId, msg.text);
    }
    // 3) avisos
    if (plan.alerts.length && rol !== 'bastian') await this.notifyOwner(plan.alerts, incoming, first.channel);
    void key;
  }

  private async notifyOwner(alerts: string[], incoming: string, from: string) {
    if (!this.env.OWNER_NOTIFY) return this.log.warn(`AVISO (sin OWNER_NOTIFY): ${alerts.join(' | ')}`);
    const [chName, id] = this.env.OWNER_NOTIFY.split(/:(.*)/s);
    const ch = this.byName.get(chName);
    if (!ch) return this.log.warn(`OWNER_NOTIFY apunta a un canal inactivo: ${chName}`);
    await ch.sendText(
      id,
      `🔔 Ojo con la Luna (${from}):\n${alerts.map((a) => `• ${a}`).join('\n')}\n\nÚltimo mensaje: "${incoming.slice(0, 300)}"`,
    );
  }
}
