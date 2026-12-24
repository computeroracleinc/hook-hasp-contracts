import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, InMemoryRelayStore, LatchRelayer, parseContractError, SorobanRpc } from './latch-relayer';

const quote = { quoteId: 'q1', feeToken: 'USDC', feeAmount: 100n, recommendedMaxFeeCap: 150n, expiresAtLedger: 100, mac: 'm' };
function setup(o: Partial<SorobanRpc> = {}) {
  const calls = { signed: 0, submitted: 0 }; let tx: 'NOT_FOUND' | 'SUCCESS' | 'FAILED' = 'NOT_FOUND';
  const rpc: SorobanRpc = { maxPayloadSize: async () => 64, circuitBreakerPaused: async () => false, simulate: async () => ({ ok: true, feeAmount: 100n, signatureValid: true }),
    submit: async () => { calls.submitted++; return { txHash: 'abc' }; }, txStatus: async () => tx, currentLedger: async () => 50, ...o };
  const signer = { sign: async () => { calls.signed++; return Buffer.alloc(64); } };
  const quotes = { verify: async () => quote, quote: async () => quote };
  const svc = new LatchRelayer(rpc, signer, quotes, new InMemoryRelayStore(), new Set(['USDC']));
  return { svc, calls, setTx: (t: typeof tx) => { tx = t; } };
}
const body = (o: any = {}) => ({ authEntryXdr: Buffer.from('hello').toString('base64'), userMaxFeeCap: '120', quote: { ...quote, feeAmount: '100', recommendedMaxFeeCap: '150' }, ...o });

test('happy path: submit then status confirms', async () => {
  const { svc, setTx } = setup();
  const r = await handle(svc, 'POST', '/v1/relay/submit', body());
  assert.equal(r.status, 202); const id = (r.body as any).relayId;
  assert.equal(((await handle(svc, 'GET', `/v1/relay/status/${id}`, null)).body as any).state, 'SUBMITTED');
  setTx('SUCCESS');
  assert.equal(((await handle(svc, 'GET', `/v1/relay/status/${id}`, null)).body as any).state, 'CONFIRMED');
});
test('failed simulation maps contract error and spends nothing', async () => {
  const { svc, calls } = setup({ simulate: async () => ({ ok: false, error: 'HostError: Error(Contract, #7)', feeAmount: 0n, signatureValid: true }) });
  const r = await handle(svc, 'POST', '/v1/relay/submit', body());
  assert.equal(r.status, 413); assert.equal((r.body as any).contractError, 'PayloadTooLarge');
  assert.equal(calls.signed + calls.submitted, 0);
  assert.equal(parseContractError('x'), undefined);
});
test('circuit breaker, oversized, bad signature and low cap are rejected pre-signing', async () => {
  const cb = setup({ circuitBreakerPaused: async () => true });
  assert.equal((await handle(cb.svc, 'POST', '/v1/relay/submit', body())).status, 503);
  assert.equal((await handle(cb.svc, 'POST', '/v1/relay/quote', { authEntryXdr: 'x', feeToken: 'USDC' })).status, 503);
  const big = setup();
  assert.equal((await handle(big.svc, 'POST', '/v1/relay/submit', body({ authEntryXdr: Buffer.alloc(100).toString('base64') }))).status, 413);
  const sig = setup({ simulate: async () => ({ ok: true, feeAmount: 1n, signatureValid: false }) });
  assert.equal((await handle(sig.svc, 'POST', '/v1/relay/submit', body())).status, 400);
  const cap = setup();
  assert.equal((await handle(cap.svc, 'POST', '/v1/relay/submit', body({ userMaxFeeCap: '50' }))).status, 422);
  for (const s of [cb, big, sig, cap]) assert.equal(s.calls.signed + s.calls.submitted, 0);
});
test('disabled token and unknown relay id', async () => {
  const { svc } = setup();
  assert.equal((await handle(svc, 'POST', '/v1/relay/quote', { authEntryXdr: 'x', feeToken: 'BAD' })).status, 400);
  assert.equal((await handle(svc, 'GET', '/v1/relay/status/nope', null)).status, 404);
});
