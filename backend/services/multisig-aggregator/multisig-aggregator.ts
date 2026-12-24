import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';

/** The aggregator only ever sees public keys and signatures; it never holds or requests private keys. */
export type SignerScheme = 'ed25519' | 'p256' | 'secp256k1' | 'webauthn';
export interface Signer { id: string; scheme: SignerScheme; publicKey: Buffer; weight: number }
export interface SignerSet { signers: Signer[]; /** M-of-N when weights are all 1, else weighted threshold. */ threshold: number }
export type Status = 'pending' | 'ready' | 'executed' | 'expired';
export interface Signature { signerId: string; sigData: SigData; weight: number }
export type SigData = { signature: Buffer } | { signature: Buffer; authenticatorData: Buffer; clientDataJSON: Buffer };
export interface Proposal { id: string; account: string; txXdr: string; authEntryXdr: string; payloadHash: string; signerSet: SignerSet; expirationLedger: number; status: Status; signatures: Signature[]; txHash?: string }

/** Ports */
export interface SignerSetSource { snapshot(account: string, contextRuleId: number): Promise<SignerSet> }
export interface LedgerClock { currentLedger(): Promise<number> }
export interface ProposalStore { put(p: Proposal): Promise<void>; get(id: string): Promise<Proposal | undefined>; list(f: { account?: string; status?: Status }): Promise<Proposal[]> }
export class InMemoryProposalStore implements ProposalStore {
  m = new Map<string, Proposal>();
  async put(p: Proposal) { this.m.set(p.id, p); }
  async get(id: string) { return this.m.get(id); }
  async list(f: { account?: string; status?: Status }) { return [...this.m.values()].filter(p => (!f.account || p.account === f.account) && (!f.status || p.status === f.status)); }
}

export class AggError extends Error { constructor(public status: 400 | 403 | 404 | 409, message: string) { super(message); } }

const b64u = (b: Buffer) => b.toString('base64url');
function pubKey(s: Signer) {
  const k = s.publicKey;
  if (s.scheme === 'ed25519') return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(k) }, format: 'jwk' });
  if (k.length !== 65 || k[0] !== 4) throw new AggError(400, 'EC public key must be 65-byte uncompressed point');
  return createPublicKey({ key: { kty: 'EC', crv: s.scheme === 'secp256k1' ? 'secp256k1' : 'P-256', x: b64u(k.subarray(1, 33)), y: b64u(k.subarray(33)) }, format: 'jwk' });
}

/** Verifies one partial signature over the 32-byte payload hash. EC signatures are 64-byte r||s. */
export function verifyPartial(s: Signer, payloadHash: Buffer, d: SigData): boolean {
  try {
    const key = pubKey(s);
    if (s.scheme === 'ed25519') return verify(null, payloadHash, key, d.signature);
    if (s.scheme === 'webauthn') {
      if (!('authenticatorData' in d)) return false;
      const cd = JSON.parse(d.clientDataJSON.toString());
      if (cd.type !== 'webauthn.get' || cd.challenge !== b64u(payloadHash)) return false;
      const msg = Buffer.concat([d.authenticatorData, createHash('sha256').update(d.clientDataJSON).digest()]);
      return verify('sha256', msg, { key, dsaEncoding: 'ieee-p1363' }, d.signature);
    }
    return verify('sha256', payloadHash, { key, dsaEncoding: 'ieee-p1363' }, d.signature);
  } catch { return false; }
}

export const accumulatedWeight = (p: Proposal) => p.signatures.reduce((a, s) => a + s.weight, 0);
export const quorumReached = (p: Proposal) => accumulatedWeight(p) >= p.signerSet.threshold;

export class MultisigAggregator {
  constructor(private d: { store: ProposalStore; signers: SignerSetSource; clock: LedgerClock }) {}

  /** Canonical payload hash. NOTE: hashes the supplied auth-entry bytes; true canonical Soroban preimage hashing (network id + nonce + expiration + invocation XDR) needs the stellar SDK and is not implemented. */
  static payloadHash(authEntryXdr: string) { return createHash('sha256').update(Buffer.from(authEntryXdr, 'base64')).digest('hex'); }

  async createProposal(i: { account: string; contextRuleId: number; txXdr: string; authEntryXdr: string; expirationLedger: number }) {
    if (!i.txXdr || !i.authEntryXdr) throw new AggError(400, 'txXdr and authEntryXdr required');
    const p: Proposal = { id: randomUUID(), account: i.account, txXdr: i.txXdr, authEntryXdr: i.authEntryXdr, payloadHash: MultisigAggregator.payloadHash(i.authEntryXdr), signerSet: await this.d.signers.snapshot(i.account, i.contextRuleId), expirationLedger: i.expirationLedger, status: 'pending', signatures: [] };
    await this.d.store.put(p);
    return p;
  }

  private async fresh(id: string) {
    const p = await this.d.store.get(id);
    if (!p) throw new AggError(404, 'proposal not found');
    if ((p.status === 'pending' || p.status === 'ready') && (await this.d.clock.currentLedger()) > p.expirationLedger) { p.status = 'expired'; await this.d.store.put(p); }
    return p;
  }

  async addSignature(id: string, signerId: string, sigData: SigData) {
    const p = await this.fresh(id);
    if (p.status === 'expired') throw new AggError(400, 'proposal expired');
    if (p.status === 'executed') throw new AggError(409, 'proposal already executed');
    const s = p.signerSet.signers.find(x => x.id === signerId);
    if (!s) throw new AggError(403, 'signer is not a member of the context rule');
    if (p.signatures.some(x => x.signerId === signerId)) throw new AggError(409, 'duplicate signature');
    if (!verifyPartial(s, Buffer.from(p.payloadHash, 'hex'), sigData)) throw new AggError(400, 'invalid signature');
    p.signatures.push({ signerId, sigData, weight: s.weight });
    if (quorumReached(p)) p.status = 'ready';
    await this.d.store.put(p);
    return p;
  }

  async list(f: { account?: string; status?: Status }) {
    const out = [];
    for (const p of await this.d.store.list({ account: f.account })) { const q = await this.fresh(p.id); if (!f.status || q.status === f.status) out.push({ id: q.id, status: q.status, signatureCount: q.signatures.length, accumulatedWeight: accumulatedWeight(q), threshold: q.signerSet.threshold }); }
    return out;
  }

  /** Assembled output: tx + auth entry + collected signatures. Re-encoding into a final signed auth entry needs the stellar SDK (not done). */
  async assemble(id: string) {
    const p = await this.fresh(id);
    if (!quorumReached(p)) throw new AggError(409, 'quorum not reached');
    return { txXdr: p.txXdr, authEntryXdr: p.authEntryXdr, payloadHash: p.payloadHash, signatures: p.signatures.map(s => ({ signer: s.signerId, ...Object.fromEntries(Object.entries(s.sigData).map(([k, v]) => [k, (v as Buffer).toString('base64')])) })) };
  }

  async markExecuted(id: string, txHash: string) {
    const p = await this.fresh(id);
    if (p.status !== 'ready') throw new AggError(409, `cannot mark ${p.status} proposal executed`);
    p.status = 'executed'; p.txHash = txHash; await this.d.store.put(p);
    return p;
  }
}
