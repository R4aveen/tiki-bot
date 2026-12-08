import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ENV, Env } from './config/env';

async function bootstrap() {
  // rawBody: pa validar la firma de los webhooks de WhatsApp
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableShutdownHooks();
  const env = app.get<Env>(ENV);
  await app.listen(env.PORT);
  new Logger('main').log(`tiki-bot arriba en :${env.PORT} · modelo ${env.MODEL} · ${env.CANDIDATES} candidatos`);
}
void bootstrap();
