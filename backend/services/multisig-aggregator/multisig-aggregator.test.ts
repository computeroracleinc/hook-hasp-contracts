import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, KeyObject } from 'node:crypto';
import { AggError, InMemoryProposalStore, MultisigAggregator, Signer } from './multisig-aggregator';

const rawEd = (k: KeyObject) => Buffer.from(k.export({ format: 'jwk' }).x!, 'base64url');
const rawEc = (k: KeyObject) => { const j = k.export({ format: 'jwk' }); return Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]); };
function setup(weights = [1, 1, 1], threshold = 2, ledger = { n: 10 }) {
  const ed = generateKeyPairSync('ed25519'), p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' }), k1 = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const signers: Signer[] = [
    { id: 'ed', scheme: 'ed25519', publicKey: rawEd(ed.publicKey), weight: weights[0] },
    { id: 'p', scheme: 'p256', publicKey: rawEc(p256.publicKey), weight: weights[1] },
    { id: 'k', scheme: 'secp256k1', publicKey: rawEc(k1.publicKey), weight: weights[2] }];
  const agg = new MultisigAggregator({ store: new InMemoryProposalStore(), signers: { snapshot: async () => ({ signers, threshold }) }, clock: { currentLedger: async () => ledger.n } });
  return { agg, ed, p256, k1, ledger };
}
const mk = (agg: MultisigAggregator) => agg.createProposal({ account: 'CACC', contextRuleId: 0, txXdr: 'dHg=', authEntryXdr: Buffer.from('auth').toString('base64'), expirationLedger: 20 });

test('2-of-3 mixed schemes reaches quorum and assembles', async () => {
  const { agg, ed, p256 } = setup();
  const p = await mk(agg), h = Buffer.from(p.payloadHash, 'hex');
  await agg.addSignature(p.id, 'ed', { signature: sign(null, h, ed.privateKey) });
  await assert.rejects(agg.assemble(p.id), (e: AggError) => e.status === 409);
  const r = await agg.addSignature(p.id, 'p', { signature: sign('sha256', h, { key: p256.privateKey, dsaEncoding: 'ieee-p1363' }) });
  assert.equal(r.status, 'ready');
  assert.equal((await agg.assemble(p.id)).signatures.length, 2);
  assert.equal((await agg.markExecuted(p.id, 'txh')).status, 'executed');
});
test('rejects bad sig, non-member, duplicate, and expired', async () => {
  const { agg, ed, k1, ledger } = setup();
  const p = await mk(agg), h = Buffer.from(p.payloadHash, 'hex');
  await assert.rejects(agg.addSignature(p.id, 'ed', { signature: Buffer.alloc(64) }), (e: AggError) => e.status === 400);
  await assert.rejects(agg.addSignature(p.id, 'zz', { signature: Buffer.alloc(64) }), (e: AggError) => e.status === 403);
  await agg.addSignature(p.id, 'k', { signature: sign('sha256', h, { key: k1.privateKey, dsaEncoding: 'ieee-p1363' }) });
  await assert.rejects(agg.addSignature(p.id, 'k', { signature: Buffer.alloc(64) }), (e: AggError) => e.status === 409);
  ledger.n = 21;
  await assert.rejects(agg.addSignature(p.id, 'ed', { signature: sign(null, h, ed.privateKey) }), (e: AggError) => e.status === 400);
  assert.equal((await agg.list({ account: 'CACC', status: 'expired' })).length, 1);
});
test('weighted threshold', async () => {
  const { agg, ed, p256 } = setup([5, 1, 1], 5);
  const p = await mk(agg), h = Buffer.from(p.payloadHash, 'hex');
  await agg.addSignature(p.id, 'p', { signature: sign('sha256', h, { key: p256.privateKey, dsaEncoding: 'ieee-p1363' }) });
  assert.equal((await agg.list({}))[0].status, 'pending');
  assert.equal((await agg.addSignature(p.id, 'ed', { signature: sign(null, h, ed.privateKey) })).status, 'ready');
});
