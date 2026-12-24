import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto';
import { InMemoryAuditLog, KeyRotation, PermitSigner, PermitError, permitDigest, permitPayload, PERMIT_DOMAIN_TAG, PermitRequest, KeySource } from './executor-permit-signer';

/** Synthetic key generated per test run; never a real secret. */
function synth(id: string): KeySource & { pem: any } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { keyId: id, pem: publicKey, publicKey: () => Buffer.from(raw), sign: async d => sign(null, d, privateKey) };
}
const req = (o: Partial<PermitRequest> = {}): PermitRequest => ({
  apiKey: 'k1', networkId: Buffer.alloc(32, 7), contractXdr: Buffer.from('c1'), executorXdr: Buffer.from('ex'), nonce: 1n, deadlineLedger: 1050,
  feeTokenXdr: Buffer.from('tok'), feeAmount: 5n, maxFeeAmount: 10n, callExpirationLedger: 1100, targetContractXdr: Buffer.from('tc'),
  targetFnXdr: Buffer.from('fn'), targetArgsXdr: Buffer.from('args'), userXdr: Buffer.from('usr'), targetContract: 'CT', account: 'CU', ...o });
function setup() {
  const keys = new Map([['a', synth('a')], ['b', synth('b')]]);
  const provider = { get: (id: string) => keys.get(id)! };
  const audit = new InMemoryAuditLog(); let ledger = 1000;
  const registered = new Set<string>();
  const chain = { currentLedger: async () => ledger, registerPermitSigner: async (p: Buffer) => { registered.add(p.toString('hex')); }, revokePermitSigner: async (p: Buffer) => { registered.delete(p.toString('hex')); } };
  const rot = new KeyRotation('a', provider, chain, audit);
  const signer = new PermitSigner({ byApiKey: k => k === 'k1' ? { dappId: 'd1', allowedContracts: ['CT'], dailyBudgetPerAccount: 25n } : undefined }, provider, audit, chain, rot.activeKeyId);
  return { keys, audit, chain, rot, signer, registered, setLedger: (n: number) => { ledger = n; } };
}

test('payload layout mirrors the Rust permit_payload', () => {
  assert.equal(PERMIT_DOMAIN_TAG.length, 32);
  const p = permitPayload(req());
  assert.deepEqual(p.subarray(0, 32), PERMIT_DOMAIN_TAG);
  assert.deepEqual(p.subarray(32, 64), Buffer.alloc(32, 7));
  // after tag+net+contract(2)+executor(2): nonce BE-8
  assert.equal(p.readBigUInt64BE(68), 1n);
  assert.equal(p.readUInt32BE(76), 1050);
  assert.equal(permitDigest(req()).length, 32);
});
test('issued signature verifies as ed25519 over sha256(payload)', async () => {
  const s = setup(); const r = req(); const out = await s.signer.issue(r);
  assert.ok(verify(null, permitDigest(r), s.keys.get('a')!.pem, out.signature));
  assert.equal((await s.audit.list()).length, 1);
});
test('policy rejections', async () => {
  const s = setup();
  await assert.rejects(s.signer.issue(req({ apiKey: 'bad' })), (e: PermitError) => e.code === 'UNAUTHORIZED');
  await assert.rejects(s.signer.issue(req({ targetContract: 'X' })), (e: PermitError) => e.code === 'CONTRACT_NOT_ALLOWED');
  await assert.rejects(s.signer.issue(req({ deadlineLedger: 1061 })), (e: PermitError) => e.code === 'DEADLINE_TOO_FAR');
  await s.signer.issue(req({ deadlineLedger: 1060 }));
  await assert.rejects(s.signer.issue(req({ deadlineLedger: 1060 })), (e: PermitError) => e.code === 'NONCE_REUSED');
  await s.signer.issue(req({ nonce: 2n, maxFeeAmount: 10n }));
  await assert.rejects(s.signer.issue(req({ nonce: 3n })), (e: PermitError) => e.code === 'BUDGET_EXCEEDED');
});
test('dual-key rotation keeps in-flight permits valid until expiry', async () => {
  const s = setup();
  const old = await s.signer.issue(req({ deadlineLedger: 1040 }));
  await s.rot.begin('b');
  assert.equal(s.registered.size, 1);
  await s.rot.activate();
  const fresh = await s.signer.issue(req({ nonce: 9n, maxFeeAmount: 1n }));
  assert.notDeepEqual(fresh.signerPubkey, old.signerPubkey);
  assert.equal(await s.rot.finish(), false);      // old permit still live: not revoked
  assert.equal(s.registered.size, 1);
  s.setLedger(1041);
  assert.equal(await s.rot.finish(), true);
  assert.equal(s.registered.has(s.keys.get('a')!.publicKey().toString('hex')), false);
});
