import { Inject, Injectable, Logger } from '@nestjs/common';
import { generateText, ModelMessage } from 'ai';
import { ENV, Env } from '../config/env';

@Injectable()
export class LlmService {
  private readonly log = new Logger(LlmService.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  async reply(system: string, messages: ModelMessage[]): Promise<string> {
    if (this.env.MODEL === 'mock') return mockReply(); // pa probar canales sin gastar tokens
    const started = Date.now();
    const { text, usage } = await generateText({
      model: this.env.MODEL, // string → Vercel AI Gateway (AI_GATEWAY_API_KEY)
      instructions: system,
      messages,
      temperature: this.env.TEMPERATURE,
      maxOutputTokens: 800,
      maxRetries: 2,
    });
    this.log.debug(`LLM ${Date.now() - started}ms, tokens in=${usage.inputTokens} out=${usage.outputTokens}`);
    return text;
  }
}

const MOCKS = [
  '[[REACCION:🥰]]\nHola mi cielo\nComo está usted?',
  'jajaja\nque paso amor?',
  'Sí, después lo vemos también.\n👀',
  'oe que wea\nKLASKLSA',
];
function mockReply(): string {
  return MOCKS[Math.floor(Math.random() * MOCKS.length)];
}
