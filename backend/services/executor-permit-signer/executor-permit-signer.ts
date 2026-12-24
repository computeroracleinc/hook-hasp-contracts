import { createHash } from 'node:crypto';

/** Mirrors fee-forwarder PERMIT_DOMAIN_TAG (b"FeeForwarder:ExecutorPermit:v1\x00\x00", 32 bytes). */
export const PERMIT_DOMAIN_TAG = Buffer.concat([Buffer.from('FeeForwarder:ExecutorPermit:v1', 'utf8'), Buffer.alloc(2)]);
/** Issue maximum horizon: deadline_ledger <= current_ledger + 60 (~5 min). */
export const MAX_DEADLINE_HORIZON = 60;

/** XDR-encoded ScVal/Address blobs are produced by the caller's Stellar SDK; the signer treats them as opaque bytes. */
export interface PermitRequest {
  apiKey: string; dappId?: string;
  networkId: Buffer;            // 32 B
  contractXdr: Buffer;          // fee-forwarder address.to_xdr()
  executorXdr: Buffer;
  nonce: bigint;                // u64
  deadlineLedger: number;       // permit.expiration_ledger (u32)
  feeTokenXdr: Buffer; feeAmount: bigint; maxFeeAmount: bigint; // i128
  callExpirationLedger: number;
  targetContractXdr: Buffer; targetFnXdr: Buffer; targetArgsXdr: Buffer; userXdr: Buffer;
  /** Strkey of target contract + account, used for policy only. */
  targetContract: string; account: string;
}

const u = (n: bigint, bytes: number, signed = false) => {
  const b = Buffer.alloc(bytes); let v = BigInt.asUintN(bytes * 8, n);
  if (!signed && n < 0n) throw new Error('negative value');
  for (let i = bytes - 1; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
};
/** Canonical payload; byte layout identical to fee-forwarder `permit_payload`. */
export function permitPayload(r: PermitRequest): Buffer {
  if (r.networkId.length !== 32) throw new Error('networkId must be 32 bytes');
  return Buffer.concat([PERMIT_DOMAIN_TAG, r.networkId, r.contractXdr, r.executorXdr, u(r.nonce, 8), u(BigInt(r.deadlineLedger), 4),
    r.feeTokenXdr, u(r.feeAmount, 16, true), u(r.maxFeeAmount, 16, true), u(BigInt(r.callExpirationLedger), 4),
    r.targetContractXdr, r.targetFnXdr, r.targetArgsXdr, r.userXdr]);
}
/** sha256 of the payload: the digest the contract passes to ed25519_verify. */
export const permitDigest = (r: PermitRequest) => createHash('sha256').update(permitPayload(r)).digest();

/** Port: the private key never enters this process when backed by KMS/HSM. */
export interface KeySource { keyId: string; publicKey(): Buffer; sign(digest: Buffer): Promise<Buffer> }
export interface KeyProvider { get(keyId: string): KeySource }

export interface DappPolicy { dappId: string; allowedContracts: string[]; dailyBudgetPerAccount: bigint }
export interface PolicyStore { byApiKey(k: string): DappPolicy | undefined }
export interface AuditEntry { permitId: string; account: string; dappId: string; maxFee: bigint; deadlineLedger: number; signerKeyId: string; issuedAt: number }
export interface AuditLog { append(e: AuditEntry): Promise<void>; list(): Promise<AuditEntry[]> }
export class InMemoryAuditLog implements AuditLog {
  entries: AuditEntry[] = [];
  async append(e: AuditEntry) { this.entries.push(e); }
  async list() { return [...this.entries]; }
}
/** Port for the on-chain admin calls (register/revoke_permit_signer); admin auth lives outside this service. */
export interface ChainAdmin { registerPermitSigner(pub: Buffer): Promise<void>; revokePermitSigner(pub: Buffer): Promise<void>; currentLedger(): Promise<number> }

export class PermitError extends Error { constructor(public code: 'UNAUTHORIZED' | 'CONTRACT_NOT_ALLOWED' | 'DEADLINE_TOO_FAR' | 'DEADLINE_PASSED' | 'BUDGET_EXCEEDED' | 'NONCE_REUSED' | 'NOT_ACTIVE', m: string) { super(m); } }

export interface IssuedPermit { permitId: string; signerPubkey: Buffer; signature: Buffer; nonce: bigint; expirationLedger: number }

export class PermitSigner {
  private spent = new Map<string, bigint>(); private nonces = new Set<string>(); private seq = 0;
  constructor(private policies: PolicyStore, private keys: KeyProvider, private audit: AuditLog, private chain: Pick<ChainAdmin, 'currentLedger'>,
    private activeKeyId: () => string, private clock: () => number = Date.now) {}
  private day() { return Math.floor(this.clock() / 86_400_000); }

  async issue(r: PermitRequest): Promise<IssuedPermit> {
    const p = this.policies.byApiKey(r.apiKey);
    if (!p) throw new PermitError('UNAUTHORIZED', 'unknown dApp API key');
    if (!p.allowedContracts.includes(r.targetContract)) throw new PermitError('CONTRACT_NOT_ALLOWED', 'target contract not allowlisted');
    const cur = await this.chain.currentLedger();
    if (r.deadlineLedger < cur) throw new PermitError('DEADLINE_PASSED', 'deadline already passed');
    if (r.deadlineLedger > cur + MAX_DEADLINE_HORIZON) throw new PermitError('DEADLINE_TOO_FAR', `deadline exceeds current+${MAX_DEADLINE_HORIZON}`);
    const key = this.keys.get(this.activeKeyId());
    const nk = `${key.keyId}:${r.nonce}`;
    if (this.nonces.has(nk)) throw new PermitError('NONCE_REUSED', 'nonce already issued for this key');
    const bk = `${p.dappId}:${r.account}:${this.day()}`;
    const used = (this.spent.get(bk) ?? 0n) + r.maxFeeAmount;
    if (used > p.dailyBudgetPerAccount) throw new PermitError('BUDGET_EXCEEDED', 'per-account daily subsidy budget exceeded');
    const signature = await key.sign(permitDigest(r));
    this.nonces.add(nk); this.spent.set(bk, used);
    const permitId = `permit-${key.keyId}-${++this.seq}`;
    await this.audit.append({ permitId, account: r.account, dappId: p.dappId, maxFee: r.maxFeeAmount, deadlineLedger: r.deadlineLedger, signerKeyId: key.keyId, issuedAt: this.clock() });
    return { permitId, signerPubkey: key.publicKey(), signature, nonce: r.nonce, expirationLedger: r.deadlineLedger };
  }
}

/** Dual-key rotation: register(new) -> activate(new) -> wait for old permits to expire -> revoke(old). */
export type RotationState = 'IDLE' | 'REGISTERED' | 'ACTIVE_NEW' | 'REVOKED';
export class KeyRotation {
  active: string; state: RotationState = 'IDLE'; private oldId?: string; private newId?: string; private lastOldDeadline = 0;
  constructor(initialKeyId: string, private keys: KeyProvider, private chain: ChainAdmin, private audit: AuditLog) { this.active = initialKeyId; }
  activeKeyId = () => this.active;
  async begin(newKeyId: string) {
    if (this.state !== 'IDLE' && this.state !== 'REVOKED') throw new PermitError('NOT_ACTIVE', 'rotation already in progress');
    await this.chain.registerPermitSigner(this.keys.get(newKeyId).publicKey()); // both keys valid on-chain from here
    this.newId = newKeyId; this.oldId = this.active; this.state = 'REGISTERED';
  }
  /** Switch signing to the new key; old key stays registered so in-flight permits still verify. */
  async activate() {
    if (this.state !== 'REGISTERED') throw new PermitError('NOT_ACTIVE', 'register new key first');
    this.lastOldDeadline = Math.max(0, ...(await this.audit.list()).filter(e => e.signerKeyId === this.oldId).map(e => e.deadlineLedger));
    this.active = this.newId!; this.state = 'ACTIVE_NEW';
  }
  /** Revoke only once every permit signed by the old key is past its deadline. Returns false if still waiting. */
  async finish(): Promise<boolean> {
    if (this.state !== 'ACTIVE_NEW') throw new PermitError('NOT_ACTIVE', 'activate new key first');
    if ((await this.chain.currentLedger()) <= this.lastOldDeadline) return false;
    await this.chain.revokePermitSigner(this.keys.get(this.oldId!).publicKey()); this.state = 'REVOKED'; return true;
  }
}
