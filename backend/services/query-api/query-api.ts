export const MAX_PAGE_SIZE = 100;
export const MAX_GRAPHQL_DEPTH = 6;

export interface EventRow { eventId: string; eventType: string; txHash: string; ledgerSeq: number; payload: Record<string, unknown> }
export interface AccountRow { address: string; createdLedger?: number; wasmHash?: string; signers: string[]; contextRules: number[]; satellites: string[] }
export interface FeeRow { ledgerSeq: number; timestamp: number; gas: bigint; feeAmount: bigint }
export interface EventFilter { type?: string; fromLedger?: number; toLedger?: number; txHash?: string; before?: { ledgerSeq: number; eventId: string }; limit: number }
/** Port over the PostgreSQL state written by the event indexer. */
export interface QueryStore {
  getAccount(address: string): Promise<AccountRow | undefined>;
  /** Ordered by (ledgerSeq DESC, eventId DESC). */
  listEvents(address: string, f: EventFilter): Promise<EventRow[]>;
  accountsBySigner(hash: string): Promise<string[]>;
  feeRows(): Promise<FeeRow[]>;
}
export class InMemoryQueryStore implements QueryStore {
  accounts = new Map<string, AccountRow>(); events = new Map<string, EventRow[]>(); fees: FeeRow[] = [];
  async getAccount(a: string) { return this.accounts.get(a); }
  async listEvents(a: string, f: EventFilter) {
    return (this.events.get(a) ?? [])
      .filter(e => (!f.type || e.eventType === f.type) && (f.fromLedger === undefined || e.ledgerSeq >= f.fromLedger) && (f.toLedger === undefined || e.ledgerSeq <= f.toLedger) && (!f.txHash || e.txHash === f.txHash))
      .sort((x, y) => y.ledgerSeq - x.ledgerSeq || (y.eventId < x.eventId ? -1 : 1))
      .filter(e => !f.before || e.ledgerSeq < f.before.ledgerSeq || (e.ledgerSeq === f.before.ledgerSeq && e.eventId < f.before.eventId))
      .slice(0, f.limit);
  }
  async accountsBySigner(h: string) { return [...this.accounts.values()].filter(a => a.signers.includes(h)).map(a => a.address); }
  async feeRows() { return this.fees; }
}

export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const ADDR = /^[CG][A-Z2-7]{55}$/;
const assertAddress = (a: string) => { if (!ADDR.test(a)) throw new HttpError(400, 'invalid Stellar address'); };

export const encodeCursor = (e: { ledgerSeq: number; eventId: string }) => Buffer.from(`${e.ledgerSeq}:${e.eventId}`).toString('base64url');
export function decodeCursor(c: string) {
  const [l, ...rest] = Buffer.from(c, 'base64url').toString().split(':');
  const ledgerSeq = Number(l);
  if (!Number.isInteger(ledgerSeq) || !rest.length) throw new HttpError(400, 'invalid cursor');
  return { ledgerSeq, eventId: rest.join(':') };
}
const intParam = (v: string | undefined, name: string) => {
  if (v === undefined) return undefined;
  const n = Number(v); if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `invalid ${name}`); return n;
};

export class QueryService {
  private cache = new Map<string, { at: number; v: unknown }>();
  constructor(private store: QueryStore, private now: () => number = Date.now, private cacheTtlMs = 2000) {}

  async account(address: string) {
    assertAddress(address);
    const a = await this.store.getAccount(address);
    if (!a) throw new HttpError(404, 'account not found');
    return a;
  }
  async accountEvents(address: string, q: { type?: string; fromLedger?: string; toLedger?: string; txHash?: string; limit?: string; cursor?: string }) {
    await this.account(address);
    const limit = q.limit === undefined ? 50 : intParam(q.limit, 'limit')!;
    if (limit < 1 || limit > MAX_PAGE_SIZE) throw new HttpError(400, `limit must be 1..${MAX_PAGE_SIZE}`);
    const rows = await this.store.listEvents(address, { type: q.type, fromLedger: intParam(q.fromLedger, 'fromLedger'), toLedger: intParam(q.toLedger, 'toLedger'), txHash: q.txHash, before: q.cursor ? decodeCursor(q.cursor) : undefined, limit: limit + 1 });
    const page = rows.slice(0, limit);
    return { items: page, nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null };
  }
  async accountsBySigner(hash: string) {
    if (!/^[0-9a-fA-F]{64}$/.test(hash)) throw new HttpError(400, 'invalid signerKeyHash');
    return { accounts: await this.store.accountsBySigner(hash) };
  }
  async feeAnalytics(bucket: 'hour' | 'day' = 'day') {
    const key = `fees:${bucket}`, hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheTtlMs) return hit.v as any;
    const size = bucket === 'hour' ? 3600 : 86400, agg = new Map<number, { sponsoredCalls: number; gasConsumed: bigint; feeTokenVolume: bigint }>();
    for (const r of await this.store.feeRows()) {
      const k = Math.floor(r.timestamp / size) * size, b = agg.get(k) ?? { sponsoredCalls: 0, gasConsumed: 0n, feeTokenVolume: 0n };
      b.sponsoredCalls++; b.gasConsumed += r.gas; b.feeTokenVolume += r.feeAmount; agg.set(k, b);
    }
    const v = { buckets: [...agg].sort((a, b) => a[0] - b[0]).map(([bucketStart, b]) => ({ bucketStart, sponsoredCalls: b.sponsoredCalls, gasConsumed: String(b.gasConsumed), feeTokenVolume: String(b.feeTokenVolume) })) };
    this.cache.set(key, { at: this.now(), v });
    return v;
  }
}

/** Framework-free REST dispatcher: (method, url) -> { status, body }. Wire into node:http or any router. */
export async function handleRest(svc: QueryService, method: string, rawUrl: string): Promise<{ status: number; body: unknown }> {
  const url = new URL(rawUrl, 'http://x'), p = url.pathname.split('/').filter(Boolean), q = Object.fromEntries(url.searchParams);
  try {
    if (method !== 'GET') return { status: 405, body: { error: 'method not allowed' } };
    if (p[0] === 'docs' && p.length === 1) return { status: 200, body: openApiSpec() };
    if (p[0] !== 'v1') return { status: 404, body: { error: 'not found' } };
    if (p[1] === 'accounts' && p.length === 3) return { status: 200, body: await svc.account(p[2]) };
    if (p[1] === 'accounts' && p[3] === 'events' && p.length === 4) return { status: 200, body: await svc.accountEvents(p[2], q) };
    if (p[1] === 'signers' && p[3] === 'accounts' && p.length === 4) return { status: 200, body: await svc.accountsBySigner(p[2]) };
    if (p[1] === 'analytics' && p[2] === 'fee-forwarder') return { status: 200, body: await svc.feeAnalytics(q.bucket === 'hour' ? 'hour' : 'day') };
    return { status: 404, body: { error: 'not found' } };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

/** Hand-maintained OpenAPI 3.1 document (not generated from types; not validated). */
export function openApiSpec() {
  const addr = { name: 'address', in: 'path', required: true, schema: { type: 'string', pattern: '^[CG][A-Z2-7]{55}$' } };
  const r = { '200': { description: 'OK' }, '400': { description: 'Bad request' }, '404': { description: 'Not found' } };
  return { openapi: '3.1.0', info: { title: 'Hook-Hasp Query API', version: '1.0.0' }, paths: {
    '/v1/accounts/{address}': { get: { parameters: [addr], responses: r } },
    '/v1/accounts/{address}/events': { get: { parameters: [addr, ...['type', 'fromLedger', 'toLedger', 'txHash', 'cursor', 'limit'].map(n => ({ name: n, in: 'query', schema: { type: 'string' } }))], responses: r } },
    '/v1/signers/{signerKeyHash}/accounts': { get: { parameters: [{ name: 'signerKeyHash', in: 'path', required: true, schema: { type: 'string' } }], responses: r } },
    '/v1/analytics/fee-forwarder': { get: { parameters: [{ name: 'bucket', in: 'query', schema: { enum: ['hour', 'day'] } }], responses: r } } } };
}

/** Naive depth check on a GraphQL query string by counting brace nesting. */
export function checkGraphqlDepth(query: string, max = MAX_GRAPHQL_DEPTH) {
  let d = 0, m = 0;
  for (const c of query) { if (c === '{') m = Math.max(m, ++d); else if (c === '}') d--; }
  if (m > max) throw new HttpError(400, `query depth ${m} exceeds ${max}`);
}

/** Resolver map for a future GraphQL server lib (graphql-js / yoga); SDL is in schema.graphql. */
export const makeResolvers = (svc: QueryService) => ({
  Query: {
    account: (_: unknown, a: { address: string }) => svc.account(a.address),
    accountEvents: async (_: unknown, a: { address: string; type?: string; fromLedger?: number; toLedger?: number; txHash?: string; first?: number; after?: string }) => {
      const r = await svc.accountEvents(a.address, { type: a.type, fromLedger: a.fromLedger?.toString(), toLedger: a.toLedger?.toString(), txHash: a.txHash, limit: String(a.first ?? 50), cursor: a.after });
      return { nodes: r.items.map(e => ({ ...e, payload: JSON.stringify(e.payload) })), nextCursor: r.nextCursor };
    },
    accountsBySigner: async (_: unknown, a: { signerKeyHash: string }) => (await svc.accountsBySigner(a.signerKeyHash)).accounts,
    feeForwarderAnalytics: async (_: unknown, a: { bucket?: string }) => (await svc.feeAnalytics(a.bucket === 'HOUR' ? 'hour' : 'day')).buckets,
  },
});
