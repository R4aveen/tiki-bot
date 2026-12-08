import {
  Body, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, NotFoundException, Post, Query, Req, Res,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { ENV, Env } from '../config/env';
import { CHANNELS, Channel } from '../core/types';
import { MemoryService } from '../memory/memory.service';
import { WebChannel } from './web.channel';
import { WhatsAppChannel } from './whatsapp.channel';

@Controller()
export class ChannelsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(CHANNELS) private readonly channels: Channel[],
    private readonly memory: MemoryService,
  ) {}

  @Get('health')
  health() {
    return { ok: true, channels: this.channels.map((c) => c.name) };
  }

  // ---------------- chat web ----------------

  private web(): WebChannel {
    const c = this.channels.find((x) => x.name === 'web');
    if (!c) throw new NotFoundException();
    return c as WebChannel;
  }

  private auth(token?: string): string {
    if (!token || !this.env.identities.has(`web:${token}`)) throw new ForbiddenException();
    return token;
  }

  @Get('chat')
  page(@Res() res: Response) {
    this.web();
    res.sendFile(join(process.cwd(), 'public', 'chat.html'));
  }

  @Get('chat/api/history')
  async history(@Headers('authorization') authz?: string) {
    const token = this.auth(authz?.replace(/^Bearer /, ''));
    const rows = await this.memory.history(`web:${token}`);
    return rows.map((r) => ({ from: r.role === 'user' ? 'me' : 'bot', text: r.content, at: r.created_at }));
  }

  @Post('chat/api/send')
  send(@Headers('authorization') authz: string | undefined, @Body() body: { text?: string }) {
    const token = this.auth(authz?.replace(/^Bearer /, ''));
    const text = String(body?.text ?? '').slice(0, 4000).trim();
    if (!text) return { ok: false };
    return { ok: true, ref: this.web().receive(token, text) };
  }

  /** EventSource no manda headers, así que acá el token va por query. */
  @Get('chat/api/stream')
  stream(@Query('token') token: string, @Res() res: Response) {
    this.auth(token);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': hola\n\n');
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    res.on('close', () => clearInterval(ping));
    this.web().subscribe(token, res);
  }

  // ---------------- WhatsApp Cloud API ----------------

  private wa(): WhatsAppChannel {
    const c = this.channels.find((x) => x.name === 'whatsapp');
    if (!c) throw new NotFoundException();
    return c as WhatsAppChannel;
  }

  @Get('channels/whatsapp/webhook')
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') t: string, @Query('hub.challenge') challenge: string) {
    if (mode === 'subscribe' && t === this.wa().verifyToken) return challenge;
    throw new ForbiddenException();
  }

  @Post('channels/whatsapp/webhook')
  @HttpCode(200)
  incoming(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') sig?: string) {
    const secret = process.env.WHATSAPP_APP_SECRET;
    if (secret) {
      const expected = 'sha256=' + createHmac('sha256', secret).update(req.rawBody ?? '').digest('hex');
      if (!sig || sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
        throw new ForbiddenException('firma inválida');
      }
    }
    this.wa().handleWebhook(req.body);
    return 'ok';
  }
}
