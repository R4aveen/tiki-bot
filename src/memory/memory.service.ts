import { Inject, Injectable } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { DbService } from '../db/db.service';

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  created_at: Date;
}

@Injectable()
export class MemoryService {
  constructor(
    private readonly db: DbService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async add(chatId: number, role: 'user' | 'assistant', content: string) {
    await this.db.query('INSERT INTO messages (chat_id, role, content) VALUES ($1, $2, $3)', [chatId, role, content]);
  }

  /** Últimos N mensajes en orden cronológico. */
  async history(chatId: number): Promise<HistoryMessage[]> {
    const rows = await this.db.query<HistoryMessage>(
      'SELECT role, content, created_at FROM messages WHERE chat_id = $1 ORDER BY id DESC LIMIT $2',
      [chatId, this.env.HISTORY_LIMIT],
    );
    return rows.reverse();
  }

  async reset(chatId: number) {
    await this.db.query('DELETE FROM messages WHERE chat_id = $1', [chatId]);
  }

  // --- notas ---
  async addNote(content: string) {
    await this.db.query('INSERT INTO notes (content) VALUES ($1)', [content]);
  }
  async notes(): Promise<{ id: number; content: string }[]> {
    return this.db.query('SELECT id, content FROM notes ORDER BY id');
  }
  async deleteNote(id: number): Promise<boolean> {
    const rows = await this.db.query('DELETE FROM notes WHERE id = $1 RETURNING id', [id]);
    return rows.length > 0;
  }

  // --- flags ---
  async isPaused(): Promise<boolean> {
    const [row] = await this.db.query<{ value: string }>("SELECT value FROM kv WHERE key = 'paused'");
    return row?.value === '1';
  }
  async setPaused(paused: boolean) {
    await this.db.query(
      "INSERT INTO kv (key, value) VALUES ('paused', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [paused ? '1' : '0'],
    );
  }
}
