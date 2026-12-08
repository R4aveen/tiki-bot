# tiki-bot 🤖

Un motor de chat que habla, responde y razona como Bastián, y se conecta a cualquier app. No funciona reciclando mensajes viejos: genera frases nuevas y después las ajusta a **cómo escribes de verdad**, medido con estadística sobre tus chats.

```
         Telegram ─┐
           Signal ─┤
 WhatsApp (Meta) ──┼──▶ Router ──▶ Motor ──▶ plan { espera, reacción, burbujas[], avisos }
  Chat web /chat ──┘   (ráfagas,                              │
                        identidad,                            ▼
                        comandos)              el canal lo ejecuta tal cual
```

Agregar otra app es implementar 3 métodos de la interfaz `Channel` (`start`, `sendText` y opcionalmente `typing`/`react`) en `src/channels/`.

---

## La matemática

`npm run ingest` lee tus exportaciones de WhatsApp y construye `data/style.json`, un perfil por relación (`luna` / `amigo`):

| Qué | Cómo se modela | Pa qué se usa |
|---|---|---|
| Largo de cada mensaje | Lognormal ajustada (μ, σ de log-largos) | Puntuar si un candidato tiene "tu forma" |
| Mensajes por ráfaga | Distribución categórica 1…6+ | Ídem |
| Cómo suenas | **LM de caracteres de orden 4** con suavizado Witten-Bell interpolado, entrenado con tus ~170 mil mensajes | Entropía cruzada (bits/carácter): mientras más bajo, más suena a ti |
| Risas / keysmash | **Cadena de Markov de orden 2** sobre tus keysmash reales, separada en familias (`KLASKLSA` vs `jdjdjd`), con largo lognormal | Genera risas **nuevas** con tu huella de teclado. Nunca copia una |
| Tildes | Tasa medida en palabras que la llevan (te la comes ~66% de las veces) | Se quitan con esa probabilidad |
| Minúscula inicial, punto final, ¿¡, comas | Proporciones medidas | Ídem |
| Emojis | Tasa por mensaje + top 12 | Ficha en el prompt |
| Latencia | Lognormal de los minutos que demoras en responder | "No estaba mirando el celu" antes de contestar |
| Horario | Actividad por hora (24 bins) | De madrugada responde más lento |
| Tipeo | ~5 caracteres/seg ± ruido normal + micro pausas | "escribiendo..." realista por burbuja |

### Cómo se arma cada respuesta

1. **Prompt:** personalidad + reglas de razonamiento + la **ficha estadística** en números + 8 respuestas tuyas parecidas, solo como referencia de tono (las busca con trigramas en Postgres en unos 20ms).
2. **N candidatos en paralelo** (`CANDIDATES=3`), con temperatura 1 pa que haya variedad.
3. **Selección.** Para cada candidato *c*:

   ```
   score(c) = −H_LM(c)  +  0.25 · [ log P(ráfaga) + mean log f(largo) ]  −  8 · max(0, copia(c) − 0.5)
   ```

   - `H_LM` = bits por carácter bajo tu LM: ¿suena a ti?
   - `copia` = fracción de 5-gramas de caracteres del candidato que aparecen en una misma referencia. Si pasa del 50% se castiga fuerte, así que **gana lo que suena a ti pero es nuevo**.
4. **Humanizador estocástico:** aplica tus tasas reales (tildes, minúsculas, ¿¡, comas, typos realistas de teclado QWERTY) y reemplaza las risas del modelo por keysmash generado con tu cadena de Markov.
5. **Plan de tiempos:** latencia muestreada de tu lognormal (escalada con `TIME_SCALE`) y después cada burbuja con su tiempo de tipeo.

Todo es probabilístico: el mismo mensaje nunca recibe dos veces la misma respuesta.

---

## Canales

| Canal | Qué necesitas | Notas |
|---|---|---|
| **Chat web** | `WEB_CHAT=1` y una identidad `web:<token>` | Se abre en `/chat`. Tiene "escribiendo…", reacciones e historial. Para entrar directo: `/chat#token=<token>` |
| **Telegram** | `TELEGRAM_BOT_TOKEN` | Long polling, no necesita URL pública |
| **Signal** | `docker compose --profile signal up -d`, vincular el número y después `SIGNAL_API_URL` + `SIGNAL_NUMBER` | Usa [signal-cli-rest-api](https://github.com/bbernhard/signal-cli-rest-api) en modo json-rpc. Recomendado: un número aparte para el bot |
| **WhatsApp** | App en Meta for Developers + número dedicado: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` (y `WHATSAPP_APP_SECRET` pa validar firmas) | Es la Cloud API oficial. Webhook en `https://TU_URL/channels/whatsapp/webhook`. Necesita URL pública (por ejemplo un Cloudflare Tunnel) |

Las identidades se definen en `IDENTITIES` como `canal:id=rol`. Para sacar tu id en un canal, mándale `/id` al bot.

### Comandos (desde cualquier canal)

- `/id`: muestra tu identidad.
- `/reset`: borra el historial de esa conversación.
- Solo Bastián:
  - `/recuerda <texto>`, `/notas`, `/olvida <n>`: manejar notas.
  - `/pausa` y `/reanudar`: deja de responderle a la Luna para que tomes el control.

---

## Levantarlo

```bash
# 1. procesa tus chats (en tu PC; --me = tu nombre en la exportación)
npm ci && npm run build
npm run ingest -- --me "azathoth" \
  "luna=chats/Chat con Luna.txt" "amigo=chats/Chat con Jerson.txt" "amigo=chats/otro.txt"
#   → data/style.json + data/examples.jsonl  (NO se suben al repo)

# 2. config
cp .env.example .env   # y llénalo

# 3. arriba
docker compose up -d --build
docker compose run --rm seed
docker compose logs -f bot
```

Para probar los canales sin gastar tokens usa `MODEL=mock`.

## Deploy en Vercel (chat web, sin servidor ni base de datos)

En Vercel corre una versión serverless del mismo motor:

- **`api/chat.ts`:** la función que corre el motor.
- **`public/index.html`:** el chat. El historial queda guardado en el navegador.

Tus datos van cifrados en `vault/bundle.enc` (AES-256-GCM). Sin la llave `DATA_KEY` no se pueden leer, ni siquiera desde el repo.

Variables de entorno en Vercel:

| Variable | Qué es |
|---|---|
| `DATA_KEY` | Llave del vault (`npm run vault -- --new-key` genera una nueva y re-cifra) |
| `TOKENS` | `token1=luna,token2=bastian`: quién puede entrar y con qué rol |
| `MODEL` | Por defecto `anthropic/claude-sonnet-5.5`. AI Gateway se autentica solo en Vercel (OIDC) |
| `CANDIDATES`, `TEMPERATURE`, `TIME_SCALE`, `TYPO_RATE`, `EXAMPLES_K` | Opcionales, igual que en el servidor |
| `NOTES` | Notas fijas separadas por `\|` (reemplazan a `/recuerda` en este modo) |

Cada persona entra con su link: `https://<tu-proyecto>.vercel.app/#token=<su token>`. El link queda guardado en el navegador.

Para actualizar tus datos: `npm run ingest …`, después `DATA_KEY=… npm run vault`, y haces commit de `vault/bundle.enc`.

## Retroalimentación (el bot aprende de ustedes)

Debajo de cada respuesta aparecen 👍, 👎 y, si eres tú, ✏️ **"así lo diría yo"**. Todo se guarda en un Vercel Blob privado (`tiki-feedback`) y se usa de tres formas:

1. **Aprende qué priorizar:** el puntaje que elige entre los 3 candidatos es una regresión logística online. Cada 👍/👎 da un paso de descenso de gradiente sobre los pesos (estilo, forma, anti-copia, anti-argentino, anti-rechazadas), así que el bot va aprendiendo qué rasgos les gustan.
2. **Evita lo que no les gustó:** los candidatos que se parecen (5-gramas de caracteres) a respuestas con 👎 se castigan, y las últimas van en el prompt como "no respondas así".
3. **Copia tu forma de corregir:** las correcciones ✏️ y las respuestas con 👍 pasan a ser ejemplos prioritarios cuando llega un mensaje parecido.

Para ver lo aprendido (solo Bastián): `/api/feedback?token=<tu token>`.

## Afinar

- **Personalidad y reglas:** `prompts/system.md`. Con reiniciar basta.
- **Cuánto se parece a ti contra cuánta variedad tiene:** `CANDIDATES`, `TEMPERATURE` y los pesos de `src/core/style/scorer.ts`.
- **Velocidad:** `TIME_SCALE` y `MAX_FIRST_DELAY_MS`.
- **Typos:** `TYPO_RATE`.

## Tests

```bash
npm test
```
