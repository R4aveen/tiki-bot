import { Controller, Get, Module } from '@nestjs/common';
import { ENV, loadEnv } from './config/env';
import { DbService } from './db/db.service';
import { LlmService } from './llm/llm.service';
import { MemoryService } from './memory/memory.service';
import { PersonaService } from './persona/persona.service';
import { RetrievalService } from './retrieval/retrieval.service';
import { TelegramService } from './telegram/telegram.service';

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  controllers: [HealthController],
  providers: [
    { provide: ENV, useFactory: loadEnv },
    DbService,
    MemoryService,
    RetrievalService,
    PersonaService,
    LlmService,
    TelegramService,
  ],
})
export class AppModule {}
