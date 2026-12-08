import { Module } from '@nestjs/common';
import { ChannelsController } from './channels/channels.controller';
import { SignalChannel } from './channels/signal.channel';
import { TelegramChannel } from './channels/telegram.channel';
import { WebChannel } from './channels/web.channel';
import { WhatsAppChannel } from './channels/whatsapp.channel';
import { ENV, Env, loadEnv } from './config/env';
import { EngineService } from './core/engine.service';
import { RouterService } from './core/router.service';
import { CHANNELS, Channel } from './core/types';
import { DbService } from './db/db.service';
import { LlmService } from './llm/llm.service';
import { MemoryService } from './memory/memory.service';
import { RetrievalService } from './retrieval/retrieval.service';

/** Cada canal se enciende solo si su configuración está en el .env */
function buildChannels(env: Env): Channel[] {
  const list: Channel[] = [];
  if (env.TELEGRAM_BOT_TOKEN) list.push(new TelegramChannel(env.TELEGRAM_BOT_TOKEN));
  if (env.WEB_CHAT) list.push(new WebChannel());
  if (env.SIGNAL_API_URL && env.SIGNAL_NUMBER) list.push(new SignalChannel(env.SIGNAL_API_URL, env.SIGNAL_NUMBER));
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_VERIFY_TOKEN) {
    list.push(new WhatsAppChannel(env.WHATSAPP_TOKEN, env.WHATSAPP_PHONE_NUMBER_ID, env.WHATSAPP_VERIFY_TOKEN, env.WHATSAPP_API_VERSION));
  }
  return list;
}

@Module({
  controllers: [ChannelsController],
  providers: [
    { provide: ENV, useFactory: loadEnv },
    { provide: CHANNELS, useFactory: buildChannels, inject: [ENV] },
    DbService,
    MemoryService,
    RetrievalService,
    LlmService,
    EngineService,
    RouterService,
  ],
})
export class AppModule {}
