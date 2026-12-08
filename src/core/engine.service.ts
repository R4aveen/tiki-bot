import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV, Env, Rol } from '../config/env';
import { LlmService } from '../llm/llm.service';
import { MemoryService } from '../memory/memory.service';
import { RetrievalService } from '../retrieval/retrieval.service';
import { ComposeResult, compose } from './compose';
import { CharLm } from './style/char-lm';
import { Rel, StyleProfile } from './style/profile';

/** Versión servidor (Nest + Postgres) del motor. La lógica vive en compose.ts. */
@Injectable()
export class EngineService implements OnModuleInit {
  private readonly log = new Logger(EngineService.name);
  private template = '';
  private profile?: StyleProfile;
  private lms: Partial<Record<Rel, CharLm>> = {};

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly memory: MemoryService,
    private readonly retrieval: RetrievalService,
    private readonly llm: LlmService,
  ) {}

  onModuleInit() {
    this.template = readFileSync(process.env.PROMPT_PATH ?? join(process.cwd(), 'prompts', 'system.md'), 'utf8');
    if (existsSync(this.env.STYLE_PATH)) {
      this.profile = JSON.parse(readFileSync(this.env.STYLE_PATH, 'utf8')) as StyleProfile;
      for (const [rel, p] of Object.entries(this.profile.rels)) this.lms[rel as Rel] = new CharLm(p!.lm);
      this.log.log(`Perfil de estilo cargado (${Object.keys(this.profile.rels).join(', ')})`);
    } else {
      this.log.warn(`Sin ${this.env.STYLE_PATH}: corre "npm run ingest" pa activar el modelo estadístico`);
    }
  }

  async reply(conv: string, rol: Rol, incoming: string): Promise<ComposeResult> {
    const rel: Rel = rol === 'luna' ? 'luna' : 'amigo';
    await this.memory.add(conv, 'user', incoming);
    const [history, examples, notes] = await Promise.all([
      this.memory.history(conv),
      this.retrieval.similar(rel, incoming),
      this.memory.notes(),
    ]);
    const result = await compose({
      rol,
      history: history.map((h) => ({ role: h.role, content: h.content, at: h.created_at })),
      incoming,
      examples,
      notes: notes.map((n) => n.content),
      profile: this.profile?.rels[rel],
      lm: this.lms[rel],
      template: this.template,
      llm: (s, m) => this.llm.reply(s, m),
      cfg: {
        candidates: this.env.CANDIDATES,
        typoRate: this.env.TYPO_RATE,
        timeScale: this.env.TIME_SCALE,
        maxFirstDelayMs: this.env.MAX_FIRST_DELAY_MS,
        tz: this.env.TZ_CHILE,
      },
      onWarn: (m) => this.log.warn(m),
    });
    if (result.text) await this.memory.add(conv, 'assistant', result.text);
    return result;
  }
}
