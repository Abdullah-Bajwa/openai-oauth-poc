import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

import {
  createAuthorizationFlow,
  decodeJWT,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from 'opencode-openai-codex-auth/dist/lib/auth/auth.js';
import {
  CODEX_BASE_URL,
  OPENAI_HEADER_VALUES,
} from 'opencode-openai-codex-auth/dist/lib/constants.js';

export const TOKEN_PATH = process.env.CODEX_POC_TOKEN_PATH || join(homedir(), '.codex-auth-poc', 'tokens.json');
const DEFAULT_MODEL = process.env.CODEX_POC_MODEL || 'gpt-5.1';
const DEFAULT_TIMEOUT_MS = Number(process.env.CODEX_POC_TIMEOUT_MS || 120000);

export async function readTokens() {
  if (!existsSync(TOKEN_PATH)) return null;
  return JSON.parse(await readFile(TOKEN_PATH, 'utf8'));
}

export async function writeTokens(tokens) {
  await mkdir(dirname(TOKEN_PATH), { recursive: true, mode: 0o700 });
  await writeFile(TOKEN_PATH, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

export async function deleteTokens() {
  await rm(TOKEN_PATH, { force: true });
}

export function getAccountId(accessToken) {
  const decoded = decodeJWT(accessToken);
  return decoded?.['https://api.openai.com/auth']?.chatgpt_account_id || null;
}

export async function ensureFreshTokens() {
  let tokens = await readTokens();
  if (!tokens) throw new Error(`Not logged in. Run: npm run login\nToken path: ${TOKEN_PATH}`);
  if (!tokens.access || !tokens.refresh || !tokens.expires) throw new Error('Stored token file is missing required fields. Run: npm run login');

  const refreshEarlyMs = 60_000;
  if (tokens.expires > Date.now() + refreshEarlyMs) return tokens;

  const refreshed = await refreshAccessToken(tokens.refresh);
  if (refreshed?.type !== 'success') throw new Error('Token refresh failed. Run: npm run login');
  tokens = {
    type: 'oauth',
    access: refreshed.access,
    refresh: refreshed.refresh,
    expires: refreshed.expires,
    updatedAt: new Date().toISOString(),
  };
  await writeTokens(tokens);
  return tokens;
}

function openBrowser(url) {
  const command = process.platform === 'darwin'
    ? 'open'
    : process.platform === 'win32'
      ? 'cmd'
      : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

function waitForCallback(expectedState, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost:1455');
      if (url.pathname !== '/auth/callback') {
        res.writeHead(404).end('Not found');
        return;
      }
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || state !== expectedState) {
        res.writeHead(400, { 'content-type': 'text/plain' }).end('Invalid OAuth callback. You can close this tab.');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Codex auth complete</h1><p>You can close this tab and return to the terminal.</p>');
      clearTimeout(timer);
      server.close(() => resolve({ code, state }));
    });
    const timer = setTimeout(() => {
      server.close(() => reject(new Error('Timed out waiting for OAuth callback')));
    }, timeoutMs);
    server.on('error', reject);
    server.listen(1455, '127.0.0.1');
  });
}

export async function login() {
  const { pkce, state, url } = await createAuthorizationFlow();
  console.log('\nOpen this URL and sign in with ChatGPT:\n');
  console.log(url);
  console.log('\nWaiting for redirect on http://localhost:1455/auth/callback ...\n');
  openBrowser(url);
  const { code } = await waitForCallback(state);
  const result = await exchangeAuthorizationCode(code, pkce.verifier);
  if (result?.type !== 'success') throw new Error('OAuth code exchange failed');
  const tokens = {
    type: 'oauth',
    access: result.access,
    refresh: result.refresh,
    expires: result.expires,
    updatedAt: new Date().toISOString(),
  };
  await writeTokens(tokens);
  const accountId = getAccountId(tokens.access);
  console.log(`Logged in. Token saved to ${TOKEN_PATH}`);
  console.log(`ChatGPT account id: ${accountId || '(not found in token)'}`);
}

export async function status() {
  const tokens = await readTokens();
  if (!tokens) return { loggedIn: false, tokenPath: TOKEN_PATH };
  const accountId = tokens.access ? getAccountId(tokens.access) : null;
  return {
    loggedIn: true,
    tokenPath: TOKEN_PATH,
    expiresAt: new Date(tokens.expires).toISOString(),
    expired: tokens.expires <= Date.now(),
    accountId,
  };
}

function normalizeResponsesInput(prompt, system) {
  const input = [];
  if (system) input.push({ role: 'system', content: [{ type: 'input_text', text: system }] });
  input.push({ role: 'user', content: [{ type: 'input_text', text: prompt }] });
  return input;
}

export async function callCodex({ prompt, system, model = DEFAULT_MODEL, reasoningEffort = 'low', timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const tokens = await ensureFreshTokens();
  const accountId = getAccountId(tokens.access);
  if (!accountId) throw new Error('Could not find chatgpt_account_id in access token. Login may not be a Codex-compatible ChatGPT token.');

  const body = {
    model,
    input: normalizeResponsesInput(prompt, system),
    store: false,
    stream: true,
    reasoning: { effort: reasoningEffort, summary: 'auto' },
    text: { verbosity: 'low' },
    include: ['reasoning.encrypted_content'],
    metadata: { poc: 'codex-auth-poc', request_id: randomUUID() },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
  try {
    const res = await fetch(`${CODEX_BASE_URL}/codex/responses`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'authorization': `Bearer ${tokens.access}`,
        'chatgpt-account-id': accountId,
        'openai-beta': 'responses=experimental',
        'originator': OPENAI_HEADER_VALUES.ORIGINATOR_CODEX || 'codex_cli_rs',
        'content-type': 'application/json',
        'accept': 'text/event-stream',
      },
      body: JSON.stringify(body),
    });

    const raw = await res.text();
    if (!res.ok) {
      const err = new Error(`Codex request failed: ${res.status} ${res.statusText}\n${raw.slice(0, 2000)}`);
      err.status = res.status;
      throw err;
    }
    return { raw, text: extractTextFromSse(raw), response: extractFinalResponseFromSse(raw) };
  } finally {
    clearTimeout(timer);
  }
}

export function extractFinalResponseFromSse(raw) {
  let final = null;
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const event = JSON.parse(payload);
      if (event.type === 'response.done' || event.type === 'response.completed') final = event.response;
    } catch {}
  }
  return final;
}

function collectText(value, out) {
  if (value == null) return;
  if (typeof value === 'string') return;
  if (Array.isArray(value)) return value.forEach((v) => collectText(v, out));
  if (typeof value !== 'object') return;
  if ((value.type === 'output_text' || value.type === 'text') && typeof value.text === 'string') out.push(value.text);
  if (typeof value.content === 'string' && (value.role === 'assistant' || value.type === 'message')) out.push(value.content);
  for (const key of ['output', 'content', 'message', 'messages']) collectText(value[key], out);
}

export function extractTextFromSse(raw) {
  const chunks = [];
  // Try streaming text delta events first.
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const event = JSON.parse(payload);
      if (typeof event.delta === 'string') chunks.push(event.delta);
      if (typeof event.text === 'string' && /delta/i.test(event.type || '')) chunks.push(event.text);
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') chunks.push(event.delta);
    } catch {}
  }
  if (chunks.length) return chunks.join('').trim();

  const final = extractFinalResponseFromSse(raw);
  const out = [];
  collectText(final, out);
  return out.join('\n').trim();
}
