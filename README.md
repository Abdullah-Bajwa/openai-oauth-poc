# Codex Auth POC

Personal-use proof of concept for testing ChatGPT/Codex OAuth access and simple prompts.

This uses the OAuth constants/helpers exposed by `opencode-openai-codex-auth`, which mirror the Codex CLI-style ChatGPT sign-in flow.

## Install

```bash
npm install
```

## Login

```bash
npm run login
```

The script opens a ChatGPT/OpenAI auth URL and waits on:

```text
http://localhost:1455/auth/callback
```

Tokens are saved at:

```text
~/.codex-auth-poc/tokens.json
```

## Test

```bash
npm run status
npm run test-link
npm run test-json
npm run prompt -- "Say hello in 7 words"
```

## Local HTTP adapter

```bash
npm run server
```

Then:

```bash
curl http://127.0.0.1:8787/status
curl -X POST http://127.0.0.1:8787/prompt \
  -H 'content-type: application/json' \
  -d '{"prompt":"Reply with exactly LINK_OK"}'

curl -X POST http://127.0.0.1:8787/journal/extract \
  -H 'content-type: application/json' \
  -d '{"entry":"Lunch with Maya. She may move to Berlin in June. I promised to send design notes tomorrow."}'
```

For a phone on the same private network, expose this service intentionally, e.g. through Tailscale/WireGuard or a private HTTPS tunnel. Do not expose it publicly without auth.

Optional local bearer token:

```bash
POC_API_TOKEN=change-me npm run server
curl -H 'authorization: Bearer change-me' http://127.0.0.1:8787/status
```

## Environment

```bash
CODEX_POC_MODEL=gpt-5.1
CODEX_POC_REASONING=low
CODEX_POC_TIMEOUT_MS=120000
CODEX_POC_TOKEN_PATH=/custom/path/tokens.json
PORT=8787
POC_API_TOKEN=change-me
```

## Notes

- This is for personal testing only.
- It targets the ChatGPT/Codex backend path and may break if backend behavior changes.
- If embeddings are unavailable through this path, use SQLite FTS first, then add Gemini/OpenAI/local embeddings later.
