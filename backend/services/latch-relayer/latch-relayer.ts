/** Contract error codes from fee-forwarder (FeeForwarderError). */
export const CONTRACT_ERRORS: Record<number, { name: string; status: number }> = {
  1: { name: 'FeeCapExceeded', status: 422 }, 2: { name: 'InvalidFeeCap', status: 400 }, 3: { name: 'CircuitBreakerTripped', status: 503 },
  4: { name: 'InvalidBudget', status: 400 }, 5: { name: 'InvalidGasTierConfig', status: 500 }, 6: { name: 'GasTierOverflow', status: 500 },
  7: { name: 'PayloadTooLarge', status: 413 }, 8: { name: 'PermitExpired', status: 410 }, 9: { name: 'PermitNonceUsed', status: 409 },
  10: { name: 'UnauthorizedPermitSigner', status: 403 }, 8001: { name: 'UnauthorizedExecutor', status: 403 },
};

export type RelayState = 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';
export interface RelayRecord { relayId: string; state: RelayState; txHash?: string; feeToken: string; feeAmount: bigint; error?: ProblemDetails; submittedAtLedger?: number; expiresAtLedger: number }

/** RFC 7807 problem details. */
export interface ProblemDetails { type: string; title: string; status: number; detail?: string; contractErrorCode?: number; contractError?: string }
export class RelayError extends Error { constructor(public problem: ProblemDetails) { super(problem.title); } }
const problem = (status: number, slug: string, title: string, detail?: string, code?: number): RelayError =>
  new RelayError({ type: `https://hook-hasp.dev/problems/${slug}`, title, status, detail, ...(code !== undefined ? { contractErrorCode: code, contractError: CONTRACT_ERRORS[code]?.name } : {}) });
/** Extracts `Error(Contract, #N)` from a simulation/diagnostic string. */
export const parseContractError = (s: string) => { const m = /Error\(Contract, #(\d+)\)/.exec(s); return m ? Number(m[1]) : undefined; };

/** Ports. */
export interface SimulationOutcome { ok: boolean; error?: string; feeAmount: bigint; signatureValid: boolean }
export interface SorobanRpc {
  maxPayloadSize(): Promise<number | undefined>;
  circuitBreakerPaused(token: string): Promise<boolean>;
  simulate(authEntryXdr: string, feeToken: string): Promise<SimulationOutcome>;
  /** `signature` comes from the Signer port; returns the tx hash. */
  submit(authEntryXdr: string, executorSignature: Buffer): Promise<{ txHash: string }>;
  txStatus(txHash: string): Promise<'NOT_FOUND' | 'SUCCESS' | 'FAILED'>;
  currentLedger(): Promise<number>;
}
/** KMS/HSM port: the relayer never sees raw executor key material (env-secret adapter is dev-only). */
export interface ExecutorSigner { sign(payload: Buffer): Promise<Buffer> }
export interface QuoteVerifier { verify(q: { quoteId: string; feeToken: string; feeAmount: bigint; recommendedMaxFeeCap: bigint; expiresAtLedger: number; mac: string }): Promise<unknown>; quote(callXdr: string, feeToken: string): Promise<{ quoteId: string; feeToken: string; feeAmount: bigint; recommendedMaxFeeCap: bigint; expiresAtLedger: number; mac: string }> }
export interface RelayStore { put(r: RelayRecord): Promise<void>; get(id: string): Promise<RelayRecord | undefined> }
export class InMemoryRelayStore implements RelayStore { m = new Map<string, RelayRecord>(); async put(r: RelayRecord) { this.m.set(r.relayId, r); } async get(id: string) { return this.m.get(id); } }

export interface SubmitRequest { authEntryXdr: string; quote: Parameters<QuoteVerifier['verify']>[0]; userMaxFeeCap: bigint }

export class LatchRelayer {
  private n = 0;
  constructor(private rpc: SorobanRpc, private signer: ExecutorSigner, private quotes: QuoteVerifier, private store: RelayStore, private enabledTokens: Set<string>) {}

  async quote(body: { authEntryXdr: string; feeToken: string }) {
    if (!this.enabledTokens.has(body.feeToken)) throw problem(400, 'fee-token-disabled', 'Fee token not approved');
    if (await this.rpc.circuitBreakerPaused(body.feeToken)) throw problem(503, 'circuit-breaker', 'Fee token paused', undefined, 3);
    return this.quotes.quote(body.authEntryXdr, body.feeToken);
  }

  /** All rejection checks run before the relayer signs or spends XLM. */
  async submit(req: SubmitRequest): Promise<RelayRecord> {
    const size = Buffer.byteLength(req.authEntryXdr, 'base64');
    const max = await this.rpc.maxPayloadSize();
    if (max !== undefined && size > max) throw problem(413, 'payload-too-large', 'Payload too large', `${size} > ${max}`, 7);
    if (!this.enabledTokens.has(req.quote.feeToken)) throw problem(400, 'fee-token-disabled', 'Fee token not approved');
    if (await this.rpc.circuitBreakerPaused(req.quote.feeToken)) throw problem(503, 'circuit-breaker', 'Fee token paused', undefined, 3);
    try { await this.quotes.verify(req.quote); } catch (e: any) { throw problem(e.status ?? 400, 'quote-invalid', 'Quote invalid or expired', e.message); }
    const sim = await this.rpc.simulate(req.authEntryXdr, req.quote.feeToken);
    if (!sim.signatureValid) throw problem(400, 'invalid-signature', 'Invalid authorization signature');
    if (!sim.ok) { const c = parseContractError(sim.error ?? ''); throw problem(c ? (CONTRACT_ERRORS[c]?.status ?? 422) : 422, 'simulation-failed', 'Simulation failed', sim.error, c); }
    if (sim.feeAmount > req.userMaxFeeCap || sim.feeAmount > req.quote.recommendedMaxFeeCap) throw problem(422, 'fee-cap-exceeded', 'Fee exceeds cap', `${sim.feeAmount}`, 1);
    const sig = await this.signer.sign(Buffer.from(req.authEntryXdr, 'base64'));
    const ledger = await this.rpc.currentLedger();
    const rec: RelayRecord = { relayId: `relay-${++this.n}`, state: 'PENDING', feeToken: req.quote.feeToken, feeAmount: sim.feeAmount, expiresAtLedger: req.quote.expiresAtLedger };
    await this.store.put(rec);
    const { txHash } = await this.rpc.submit(req.authEntryXdr, sig);
    const out = { ...rec, state: 'SUBMITTED' as const, txHash, submittedAtLedger: ledger };
    await this.store.put(out); return out;
  }

  /** Lazily advances SUBMITTED records by polling the RPC. */
  async status(relayId: string): Promise<RelayRecord> {
    const r = await this.store.get(relayId);
    if (!r) throw problem(404, 'not-found', 'Unknown relay id');
    if (r.state !== 'SUBMITTED' || !r.txHash) return r;
    const s = await this.rpc.txStatus(r.txHash);
    let next = r;
    if (s === 'SUCCESS') next = { ...r, state: 'CONFIRMED' };
    else if (s === 'FAILED') next = { ...r, state: 'FAILED', error: { type: 'https://hook-hasp.dev/problems/tx-failed', title: 'Transaction failed', status: 502 } };
    else if ((await this.rpc.currentLedger()) > r.expiresAtLedger) next = { ...r, state: 'EXPIRED' };
    if (next !== r) await this.store.put(next);
    return next;
  }
}

/** Framework-free router; wire to node:http in the daemon entrypoint. Body JSON uses string bigints. */
export async function handle(svc: LatchRelayer, method: string, path: string, body: any): Promise<{ status: number; body: unknown }> {
  const ser = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() : x));
  try {
    if (method === 'POST' && path === '/v1/relay/quote') return { status: 200, body: ser(await svc.quote(body)) };
    if (method === 'POST' && path === '/v1/relay/submit') {
      const q = body.quote;
      return { status: 202, body: ser(await svc.submit({ authEntryXdr: body.authEntryXdr, userMaxFeeCap: BigInt(body.userMaxFeeCap), quote: { ...q, feeAmount: BigInt(q.feeAmount), recommendedMaxFeeCap: BigInt(q.recommendedMaxFeeCap) } })) };
    }
    const m = /^\/v1\/relay\/status\/([\w-]+)$/.exec(path);
    if (method === 'GET' && m) return { status: 200, body: ser(await svc.status(m[1])) };
    return { status: 404, body: { type: 'about:blank', title: 'Not found', status: 404 } };
  } catch (e) {
    if (e instanceof RelayError) return { status: e.problem.status, body: e.problem };
    return { status: 500, body: { type: 'about:blank', title: 'Internal error', status: 500 } };
  }
}
