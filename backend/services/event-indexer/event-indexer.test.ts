import test from 'node:test';
import assert from 'node:assert/strict';
import { EventIndexer, InMemoryIndexerStore, loadSchema, RawEvent, ScValDecoder } from './event-indexer';

const ACC = 'C' + 'A'.repeat(55);
// Synthetic decoder: "xdr" strings are JSON.
const xdr: ScValDecoder = { decode: s => JSON.parse(s) };
const resolver = { resolve: (id: string) => (id === 'sess' ? 'session-policy' : id === 'bad' ? undefined : undefined) };
const mk = (id: string, ledger: number, topic: unknown[], value: unknown, contractId = 'sess'): RawEvent => ({ id, contractId, ledger, txHash: 'tx' + id, topic: topic.map(t => JSON.stringify(t)), value: JSON.stringify(value) });

test('schema loads all events from docs json', () => {
  assert.ok(loadSchema().size >= 15);
});

test('indexes valid events, dead-letters bad ones, resumes without duplicates', async () => {
  const schema = loadSchema();
  const store = new InMemoryIndexerStore();
  const pages = [
    { events: [mk('1', 10, ['session_installed', ACC], { context_rule_id: 1, allowed_fns: ['a'] }), mk('2', 11, ['nope', ACC], {})], latestLedger: 11 },
    { events: [mk('1', 10, ['session_installed', ACC], { context_rule_id: 1, allowed_fns: ['a'] })], latestLedger: 12 },
  ];
  let calls = 0, fail = true; const sleeps: number[] = [];
  const rpc = { getEvents: async () => { if (fail) { fail = false; throw new Error('down'); } return pages[Math.min(calls++, 1)]; } };
  const mkIdx = () => new EventIndexer({ rpc, store, xdr, resolver, schema, sleep: async ms => { sleeps.push(ms); } }, { startLedger: 1, pageLimit: 2 });
  await mkIdx().step();
  assert.deepEqual(sleeps, [500]);
  assert.equal(store.events.size, 1);
  assert.equal(store.dead.size, 1);
  await mkIdx().step(); // "restart": replayed event id 1 must not duplicate
  assert.equal(store.events.size, 1);
  assert.equal((await store.getCheckpoint('soroban-events'))?.ledgerSeq, 10);
});
