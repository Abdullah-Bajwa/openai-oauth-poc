#!/usr/bin/env node
import { createServer } from 'node:http';
import { callCodex, status } from './codexClient.js';

const PORT = Number(process.env.PORT || 8787);
const API_TOKEN = process.env.POC_API_TOKEN || '';

function send(res, statusCode, body) {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body, null, 2));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function authorized(req) {
  if (!API_TOKEN) return true;
  return req.headers.authorization === `Bearer ${API_TOKEN}`;
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (!authorized(req)) return send(res, 401, { error: 'Unauthorized' });

    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/status') return send(res, 200, await status());
    if (req.method === 'POST' && url.pathname === '/prompt') {
      const body = await readJson(req);
      if (!body.prompt) return send(res, 400, { error: 'Missing prompt' });
      const result = await callCodex({
        prompt: body.prompt,
        system: body.system,
        model: body.model,
        reasoningEffort: body.reasoningEffort || 'low',
      });
      return send(res, 200, { text: result.text, response: result.response });
    }
    if (req.method === 'POST' && url.pathname === '/journal/extract') {
      const body = await readJson(req);
      if (!body.entry) return send(res, 400, { error: 'Missing entry' });
      const system = 'You extract personal journal knowledge. Return only valid JSON. Preserve uncertainty. Include source quotes. Do not diagnose.';
      const prompt = `Extract a compact JSON object from this journal entry with keys summary, topics, entities, tasks, suggested_followups. Entry: ${JSON.stringify(body.entry)}`;
      const result = await callCodex({ prompt, system, reasoningEffort: 'low' });
      return send(res, 200, { text: result.text, response: result.response });
    }

    send(res, 404, { error: 'Not found' });
  } catch (err) {
    send(res, 500, { error: err?.message || String(err) });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Codex Auth POC server listening on http://127.0.0.1:${PORT}`);
  console.log('Endpoints: GET /health, GET /status, POST /prompt, POST /journal/extract');
  if (!API_TOKEN) console.log('POC_API_TOKEN not set; local server is unauthenticated. Bind is 127.0.0.1 only.');
});
