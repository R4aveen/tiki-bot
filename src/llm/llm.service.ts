import { Inject, Injectable, Logger } from '@nestjs/common';
import { generateText, ModelMessage } from 'ai';
import { ENV, Env } from '../config/env';

@Injectable()
export class LlmService {
  private readonly log = new Logger(LlmService.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  async reply(system: string, messages: ModelMessage[]): Promise<string> {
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
