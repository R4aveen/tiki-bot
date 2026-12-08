import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { webhookCallback } from 'grammy';
import { AppModule } from './app.module';
import { ENV, Env } from './config/env';
import { TelegramService } from './telegram/telegram.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  const env = app.get<Env>(ENV);

  if (env.BOT_MODE === 'webhook') {
    const { bot } = app.get(TelegramService);
    app.use('/telegram/webhook', webhookCallback(bot, 'express', { secretToken: env.WEBHOOK_SECRET }));
  }

  await app.listen(env.PORT);
  new Logger('main').log(`tiki-bot arriba en :${env.PORT} (${env.BOT_MODE}, ${env.MODEL})`);
}
void bootstrap();
