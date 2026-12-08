/**
 * Junta los mensajes que llegan en ráfaga por chat y dispara el handler
 * cuando la persona deja de escribir por `waitMs`. Si llega algo mientras
 * se está procesando, se encola para la siguiente vuelta (nunca dos
 * respuestas en paralelo para el mismo chat).
 */
export class Debouncer<T> {
  private pending = new Map<string, T[]>();
  private timers = new Map<string, NodeJS.Timeout>();
  private running = new Set<string>();

  constructor(
    private readonly waitMs: number,
    private readonly handler: (key: string, items: T[]) => Promise<void>,
    private readonly onError: (err: unknown) => void = console.error,
  ) {}

  push(key: string, item: T): void {
    const list = this.pending.get(key) ?? [];
    list.push(item);
    this.pending.set(key, list);
    this.schedule(key);
  }

  private schedule(key: string): void {
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(() => void this.flush(key), this.waitMs));
  }

  private async flush(key: string): Promise<void> {
    this.timers.delete(key);
    if (this.running.has(key)) return; // se reprograma al terminar
    const items = this.pending.get(key);
    if (!items?.length) return;
    this.pending.delete(key);
    this.running.add(key);
    try {
      await this.handler(key, items);
    } catch (err) {
      this.onError(err);
    } finally {
      this.running.delete(key);
      if (this.pending.get(key)?.length) this.schedule(key);
    }
  }
}
