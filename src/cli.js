#!/usr/bin/env node
import { login, status, callCodex, deleteTokens } from './codexClient.js';

const command = process.argv[2] || 'help';
const rest = process.argv.slice(3);

function usage() {
  console.log(`
Codex Auth POC

Commands:
  npm run login          Sign in with ChatGPT/Codex OAuth
  npm run status         Show token/account status
  npm run test-link      Send a tiny prompt to verify the link
  npm run test-json      Send a simple JSON extraction prompt
  npm run prompt -- ...  Send your own prompt
  npm run server         Start local HTTP API on :8787
  npm run logout         Delete saved token

Examples:
  npm run prompt -- "Say hello in 7 words"
  CODEX_POC_MODEL=gpt-5.1 npm run test-link
`);
}

try {
  if (command === 'login') {
    await login();
  } else if (command === 'status') {
    console.log(JSON.stringify(await status(), null, 2));
  } else if (command === 'logout') {
    await deleteTokens();
    console.log('Deleted saved token.');
  } else if (command === 'test-link') {
    const result = await callCodex({ prompt: 'Reply with exactly: LINK_OK', reasoningEffort: 'low' });
    console.log(result.text || result.raw);
  } else if (command === 'test-json') {
    const system = 'You are a strict JSON generator. Return only valid compact JSON, no Markdown.';
    const prompt = 'Extract journal knowledge from this entry: "Lunch with Maya. She may move to Berlin in June. I promised to send her the design notes tomorrow." Return JSON with keys summary, people, places, tasks.';
    const result = await callCodex({ prompt, system, reasoningEffort: 'low' });
    console.log(result.text || result.raw);
  } else if (command === 'prompt') {
    const prompt = rest.join(' ').trim();
    if (!prompt) throw new Error('Missing prompt. Example: npm run prompt -- "Say hi"');
    const result = await callCodex({ prompt, reasoningEffort: process.env.CODEX_POC_REASONING || 'low' });
    console.log(result.text || result.raw);
  } else {
    usage();
  }
} catch (err) {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
}
