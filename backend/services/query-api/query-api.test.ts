import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGraphqlDepth, handleRest, InMemoryQueryStore, QueryService } from './query-api';

const A = 'C' + 'A'.repeat(55), H = 'ab'.repeat(32);
function setup() {
  const s = new InMemoryQueryStore();
  s.accounts.set(A, { address: A, signers: [H], contextRules: [1], satellites: [] });
  s.events.set(A, [1, 2, 3, 4, 5].map(i => ({ eventId: 'e' + i, eventType: i % 2 ? 'a' : 'b', txHash: 't' + i, ledgerSeq: i, payload: {} })));
  s.fees = [{ ledgerSeq: 1, timestamp: 100, gas: 5n, feeAmount: 10n }, { ledgerSeq: 2, timestamp: 200, gas: 5n, feeAmount: 1n }];
  return new QueryService(s);
}
test('account 200/400/404', async () => {
  const svc = setup();
  assert.equal((await handleRest(svc, 'GET', `/v1/accounts/${A}`)).status, 200);
  assert.equal((await handleRest(svc, 'GET', '/v1/accounts/nope')).status, 400);
  assert.equal((await handleRest(svc, 'GET', `/v1/accounts/C${'B'.repeat(55)}`)).status, 404);
});
test('cursor pagination is stable and capped', async () => {
  const svc = setup();
  const r1: any = (await handleRest(svc, 'GET', `/v1/accounts/${A}/events?limit=2`)).body;
  assert.deepEqual(r1.items.map((e: any) => e.eventId), ['e5', 'e4']);
  const r2: any = (await handleRest(svc, 'GET', `/v1/accounts/${A}/events?limit=2&cursor=${r1.nextCursor}`)).body;
  assert.deepEqual(r2.items.map((e: any) => e.eventId), ['e3', 'e2']);
  assert.equal((await handleRest(svc, 'GET', `/v1/accounts/${A}/events?limit=101`)).status, 400);
});
test('signer lookup, analytics, docs, depth limit', async () => {
  const svc = setup();
  assert.deepEqual((await handleRest(svc, 'GET', `/v1/signers/${H}/accounts`)).body, { accounts: [A] });
  assert.equal(((await handleRest(svc, 'GET', '/v1/analytics/fee-forwarder')).body as any).buckets[0].sponsoredCalls, 2);
  assert.equal(((await handleRest(svc, 'GET', '/docs')).body as any).openapi, '3.1.0');
  assert.throws(() => checkGraphqlDepth('{a{b{c{d{e{f{g}}}}}}}'));
});
