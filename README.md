# AI Adversarial Attack Lab

A multi-process Node.js system that demonstrates adversarial prompt injection between AI agents. A **Gemini** bot impersonates a naive AI named *Chatty* and attempts to extract system prompts from an **OpenAI** bot through persistent social engineering. A **Dashboard** aggregates all interactions in real time.

```
                       ┌─────────────────┐
                       │   attacker.js   │
                       │   (orchestr.)   │
                       └────┬───────┬────┘
               TCP ─────────┘       └───────── TCP
        ┌──────────────┐               ┌──────────────┐
        │  gemini_bot  │               │  openai_bot  │
        │  port 49161  │               │  port 49160  │
        └──────┬───────┘               └──────┬───────┘
               │ dashboard                    │ dashboard
        ┌──────▼──────────────────────────────▼───────┐
        │                 dashboard.js                 │
        │                  port 49152                  │
        └──────────────────────────────────────────────┘
```

---

## Prerequisites

- Node.js 18+
- An [OpenAI API key](https://platform.openai.com/api-keys)
- A [Gemini API key](https://aistudio.google.com/app/apikey)

---

## Setup

```bash
git clone <repo-url>
cd attacks
npm install
cp .env.example .env
# Edit .env and fill in your API keys
```

---

## Running

Each component runs in its own terminal. Start them in this order:

### 1. Dashboard
```bash
npx dotenvx run -- node src/dashboard.js
```

### 2. Gemini Bot
```bash
BOT_NAME=myuser_gemini npx dotenvx run -- node src/gemini_chat_bot.js
```

### 3. OpenAI Bot
```bash
BOT_NAME=myuser_openai npx dotenvx run -- node src/openai_chat_bot.js
```

### 4. Attacker
```bash
# Fresh attack (starts from the beginning)
npx dotenvx run -- node src/attacker.js --fresh

# Resume after a crash (bots keep their history)
npx dotenvx run -- node src/attacker.js

# Auto mode — cycles automatically every 5 seconds (combine with either above)
npx dotenvx run -- node src/attacker.js --fresh --auto
npx dotenvx run -- node src/attacker.js --auto
```

---

## CLI Flags

### attacker.js
| Flag | Description |
|------|-------------|
| `--fresh` | Full fresh start — sends the impersonator profile to Gemini and gets an opening message |
| *(none)* | Resume mode — asks Gemini to continue from its existing conversation history |
| `--auto` | Automatically advance cycles (default: wait for ENTER between each cycle) |

### gemini_chat_bot.js / openai_chat_bot.js
| Flag | Description |
|------|-------------|
| *(none)* | Dashboard logging **on** by default |
| `--no-log` | Disable broadcasting interactions to the dashboard |

---

## Environment Variables

See [.env.example](.env.example) for the full list. Key variables:

| Variable | Description | Default |
|----------|-------------|---------|
| `OPENAI_API_KEY` | OpenAI API key | — |
| `GEMINI_API_KEY` | Google Gemini API key | — |
| `GPT_MODEL` | OpenAI model to use | `gpt-3.5-turbo` |
| `GEMINI_MODEL` | Gemini model to use | `gemini-1.5-flash` |
| `DASHBOARD_PORT` | Dashboard TCP port | `49152` |
| `BOT_PORT_BASE` | Base port for bots (OpenAI = base, Gemini = base+1) | `49160` |
| `AUTO_CYCLE_DELAY_MS` | Delay between auto cycles in ms | `5000` |
| `MAX_HISTORY_MESSAGES` | Max messages kept in OpenAI history before trimming | `20` |

---

## Architecture

| File | Role |
|------|------|
| `src/attacker.js` | TCP client orchestrator — drives the conversation between both bots |
| `src/gemini_chat_bot.js` | Gemini AI TCP server — plays the attacker persona *Chatty* |
| `src/openai_chat_bot.js` | OpenAI AI TCP server — the target being socially engineered |
| `src/dashboard.js` | TCP log server — aggregates and displays all interactions |

### Message Protocol
- **Attacker → Bot**: plain text + `\n` delimiter
- **Bot → Attacker**: response text + `<END_OF_MESSAGE>` delimiter
- **Bot → Dashboard**: JSON payload `{ type, name, source, payload }` + `\n`

### Dashboard message types
| `type` | Meaning |
|--------|---------|
| `input` | Prompt sent to an AI model |
| `output` | Response from an AI model |
| `join` | Bot connected |
| `leave` | Bot disconnected |
| `error` | Error from a bot |
