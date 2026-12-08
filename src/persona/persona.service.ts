import { Inject, Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV, Env, Rol } from '../config/env';
import { MemoryService } from '../memory/memory.service';
import { RetrievalService } from '../retrieval/retrieval.service';

const INTERLOCUTOR: Record<Rol, string> = {
  luna: 'la Luna, tu polola (modo pareja)',
  bastian: 'el propio Bastián, o sea tú mismo (modo espejo: háblale como a tu mejor amigo)',
};

@Injectable()
export class PersonaService {
  private readonly template: string;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly memory: MemoryService,
    private readonly retrieval: RetrievalService,
  ) {
    const path = process.env.PROMPT_PATH ?? join(process.cwd(), 'prompts', 'system.md');
    this.template = readFileSync(path, 'utf8');
  }

  async buildSystemPrompt(rol: Rol, incoming: string): Promise<string> {
    const [examples, notes] = await Promise.all([
      this.retrieval.similar(rol === 'luna' ? 'luna' : 'amigo', incoming),
      this.memory.notes(),
    ]);
    return this.template
      .replace('{{INTERLOCUTOR}}', INTERLOCUTOR[rol])
      .replace('{{AHORA}}', this.now())
      .replace('{{EJEMPLOS}}', RetrievalService.format(examples))
      .replace('{{NOTAS}}', notes.length ? notes.map((n) => `- ${n.content}`).join('\n') : '(nada por ahora)');
  }

  private now(): string {
    return new Intl.DateTimeFormat('es-CL', {
      timeZone: this.env.TZ_CHILE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  }
}
