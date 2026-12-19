// Deterministic mock Soroban RPC + relayer + static harness page. Node builtins only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const state = { paused: false, proposals: {}, sessions: {} };
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise(r => { let s = ''; req.on('data', c => (s += c)); req.on('end', () => r(s ? JSON.parse(s) : {})); });

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' ) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(readFileSync(join(here, 'index.html'))); }
  if (url.pathname === '/__reset') { state.paused = false; state.proposals = {}; state.sessions = {}; return json(res, 200, {}); }
  if (url.pathname === '/__pause') { state.paused = true; return json(res, 200, {}); }
  const b = req.method === 'POST' ? await readBody(req) : {};
  if (url.pathname === '/v1/relay/quote') return state.paused ? json(res, 503, { title: 'Fee token paused' }) : json(res, 200, { quoteId: 'q1', feeAmount: '10711', feeToken: 'USDC' });
  if (url.pathname === '/v1/relay/submit') return state.paused ? json(res, 503, { title: 'Fee token paused' }) : json(res, 202, { relayId: 'relay-1', state: 'SUBMITTED', txHash: 'abc123' });
  if (url.pathname === '/v1/relay/status/relay-1') return json(res, 200, { relayId: 'relay-1', state: 'CONFIRMED', txHash: 'abc123' });
  if (url.pathname === '/multisig/propose') { state.proposals[b.id] = { sigs: [b.signer], threshold: 2 }; return json(res, 200, state.proposals[b.id]); }
  if (url.pathname === '/multisig/sign') { const p = state.proposals[b.id]; if (!p.sigs.includes(b.signer)) p.sigs.push(b.signer); return json(res, 200, p); }
  if (url.pathname === '/multisig/execute') { const p = state.proposals[b.id]; return p.sigs.length >= p.threshold ? json(res, 200, { executed: true }) : json(res, 409, { executed: false }); }
  if (url.pathname === '/session/create') { state.sessions[b.key] = true; return json(res, 200, { ok: true }); }
  if (url.pathname === '/session/simulate') return json(res, 200, { ok: !!state.sessions[b.key] });
  if (url.pathname === '/session/revoke') { delete state.sessions[b.key]; return json(res, 200, { ok: true }); }
  json(res, 404, {});
}).listen(4173, '127.0.0.1');
