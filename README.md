# tiki-bot 🤖

Clon de Bastián en Telegram. Habla, responde y razona como él, con su forma de escribir sacada de ~200 mil mensajes reales de WhatsApp. Es privado: solo responde a los IDs de `ALLOWED_USERS` (Bastián y la Luna).

## Cómo funciona

```
Telegram ──▶ grammY (polling o webhook)
              │
              ▼
          Debouncer ── espera a que dejes de escribir (ráfagas)
              │
              ▼
   PersonaService ── prompts/system.md
              │       + hora en Chile
              │       + 12 respuestas reales parecidas (pg_trgm)
              │       + notas (/recuerda)
              ▼
        LlmService ── AI SDK → Vercel AI Gateway (MODEL)
              │
              ▼
   parseReply() ── líneas → burbujas, [[REACCION]], [[AVISAR]], [[NADA]]
              │
              ▼
   Manda mensaje por mensaje con "escribiendo..." y delay humano
   Si hay [[AVISAR]] → te llega un 🔔 a tu chat con el bot
```

**Lógica que tiene**

- **Modos por persona:** con la Luna entra en modo pareja (mi cielo, usted, te amo). Contigo entra en modo espejo y te habla como tu mejor amigo.
- **Retrieval:** en cada respuesta busca en Postgres tus respuestas reales a mensajes parecidos y se las pasa como referencia. No necesita embeddings, es trigram GiST y toma unos 20ms.
- **Ráfagas en ambos sentidos:** espera `DEBOUNCE_MS` a que la otra persona termine de escribir, y responde en varias burbujas con delay de tipeo.
- **No se compromete por ti:** planes, plata, horarios y temas delicados no los decide. Responde en tu estilo y te avisa con 🔔.
- **Detecta pausas largas:** si pasaron más de 3 horas entre mensajes, no sigue el tema de ayer como si nada.
- **Entiende stickers, fotos, audios y gifs**, aunque sea solo con una descripción.
- **Reacciona a mensajes** (❤ 🥰 👀 😭 🤣) cuando calza.
- **Es honesto** si le preguntan en serio si es un bot.

## Comandos

| Comando | Quién | Qué hace |
|---|---|---|
| `/id` | cualquiera | te dice tu ID (pa configurar `ALLOWED_USERS`) |
| `/reset` | permitidos | borra el historial de ese chat |
| `/recuerda <texto>` | Bastián | agrega una nota que el bot tiene presente siempre |
| `/notas` · `/olvida <n>` | Bastián | lista y borra notas |
| `/pausa` · `/reanudar` | Bastián | el bot deja de responderle a la Luna (pa tomar el control) |

## Levantarlo

1. Crea el bot con [@BotFather](https://t.me/BotFather) y copia el token.
2. Saca una API key de AI Gateway en el dashboard de Vercel.
3. `cp .env.example .env` y llénalo. Para los IDs, levanta el bot una vez, mándale `/id` desde tu cuenta y desde la de la Luna, y después actualiza `ALLOWED_USERS`.
4. Pon `examples.jsonl` en `data/`. No está en el repo a propósito, porque son chats reales.
5. Levanta todo:

```bash
docker compose up -d --build
docker compose run --rm seed     # carga los ejemplos (una vez, o cuando los actualices)
docker compose logs -f bot
```

Con `BOT_MODE=polling` no necesitas URL pública, así que corre tal cual en el ThinkPad. Para webhook, define `PUBLIC_URL` y `WEBHOOK_SECRET` (por ejemplo detrás de un Cloudflare Tunnel).

### Sin Docker

```bash
npm ci && npm run build
npm run seed -- data/examples.jsonl
npm start
```

## Afinar la personalidad

Todo está en [`prompts/system.md`](prompts/system.md). No hay que recompilar, basta con reiniciar el contenedor. Los placeholders `{{INTERLOCUTOR}}`, `{{AHORA}}`, `{{EJEMPLOS}}` y `{{NOTAS}}` se llenan solos.

## Tests

```bash
npm test
```
