import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Event definitions are derived from docs/EVENT_INDEXING_SCHEMA.json, never hard-coded. */
export interface SchemaField { name: string; type: string }
export interface SchemaEvent { contract: string; name: string; topics: { index: number; name: string; type: string; value?: string }[]; fields: SchemaField[] }

export function loadSchema(path = join(__dirname, '../../../docs/EVENT_INDEXING_SCHEMA.json')): Map<string, SchemaEvent> {
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const out = new Map<string, SchemaEvent>();
  for (const [contract, c] of Object.entries<any>(doc.contracts)) {
    for (const e of c.events) out.set(`${contract}:${e.name}`, { contract, name: e.name, topics: e.topics, fields: e.data?.fields ?? [] });
  }
  return out;
}

/** Raw event as returned by Soroban getEvents. */
export interface RawEvent { id: string; contractId: string; ledger: number; txHash: string; topic: string[]; value: string; pagingToken?: string }
/** Port: ScVal XDR (base64) decoding. Real impl wraps @stellar/stellar-sdk (not a dependency here). */
export interface ScValDecoder { decode(xdrBase64: string): unknown }
/** Port: maps a contract id to a schema contract name (e.g. via config / factory registry). */
export interface ContractResolver { resolve(contractId: string): string | undefined }
export interface RpcPage { events: RawEvent[]; cursor?: string; latestLedger: number }
export interface EventRpc { getEvents(args: { startLedger?: number; cursor?: string; limit: number }): Promise<RpcPage> }

export interface IndexedEvent { eventId: string; contractId: string; contractType: string; eventType: string; smartAccount?: string; signerKeyHash?: string; txHash: string; ledgerSeq: number; payload: Record<string, unknown> }
export interface DeadLetter { eventId: string; raw: RawEvent; reason: string }
export interface Checkpoint { ledgerSeq: number; cursor?: string }

/** Port mirroring the Postgres tables; commitBatch must be one DB transaction. */
export interface IndexerStore {
  getCheckpoint(name: string): Promise<Checkpoint | undefined>;
  commitBatch(name: string, events: IndexedEvent[], dead: DeadLetter[], cp: Checkpoint): Promise<void>;
}

export class InMemoryIndexerStore implements IndexerStore {
  events = new Map<string, IndexedEvent>();
  dead = new Map<string, DeadLetter>();
  checkpoints = new Map<string, Checkpoint>();
  async getCheckpoint(n: string) { return this.checkpoints.get(n); }
  async commitBatch(n: string, ev: IndexedEvent[], dead: DeadLetter[], cp: Checkpoint) {
    for (const e of ev) if (!this.events.has(e.eventId)) this.events.set(e.eventId, e); // ON CONFLICT DO NOTHING
    for (const d of dead) if (!this.dead.has(d.eventId)) this.dead.set(d.eventId, d);
    this.checkpoints.set(n, cp);
  }
}

const SCALARS: Record<string, (v: unknown) => boolean> = {
  Symbol: v => typeof v === 'string', Address: v => typeof v === 'string' && /^[CG][A-Z2-7]{55}$/.test(v),
  u32: v => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff,
  i128: v => typeof v === 'bigint' || typeof v === 'string' || Number.isInteger(v),
  'BytesN<32>': v => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v),
};
function typeOk(type: string, v: unknown): boolean {
  const vec = /^Vec<(.+)>$/.exec(type);
  if (vec) return Array.isArray(v) && v.every(x => typeOk(vec[1], x));
  return (SCALARS[type] ?? (() => false))(v);
}

export type DecodeResult = { ok: true; event: IndexedEvent } | { ok: false; reason: string };

export function decodeEvent(raw: RawEvent, schema: Map<string, SchemaEvent>, xdr: ScValDecoder, resolver: ContractResolver): DecodeResult {
  try {
    const contract = resolver.resolve(raw.contractId);
    if (!contract) return { ok: false, reason: `unknown contract ${raw.contractId}` };
    const topics = raw.topic.map(t => xdr.decode(t));
    const name = topics[0];
    if (typeof name !== 'string') return { ok: false, reason: 'topic[0] is not a Symbol' };
    const def = schema.get(`${contract}:${name}`);
    if (!def) return { ok: false, reason: `unknown event ${contract}:${name}` };
    if (topics.length !== def.topics.length) return { ok: false, reason: 'topic count mismatch' };
    const payload: Record<string, unknown> = {};
    for (const t of def.topics.slice(1)) {
      if (!typeOk(t.type, topics[t.index])) return { ok: false, reason: `topic ${t.name} is not ${t.type}` };
      payload[t.name] = topics[t.index];
    }
    const data = xdr.decode(raw.value) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return { ok: false, reason: 'data is not a Map' };
    for (const f of def.fields) {
      if (!typeOk(f.type, data[f.name])) return { ok: false, reason: `field ${f.name} is not ${f.type}` };
      payload[f.name] = typeof data[f.name] === 'bigint' ? String(data[f.name]) : data[f.name];
    }
    const smartAccount = (payload.smart_account ?? (def.name === 'contract_deployed' ? raw.contractId : undefined)) as string | undefined;
    return { ok: true, event: { eventId: raw.id, contractId: raw.contractId, contractType: contract, eventType: name, smartAccount, signerKeyHash: payload.signer_key_hash as string | undefined, txHash: raw.txHash, ledgerSeq: raw.ledger, payload } };
  } catch (e) { return { ok: false, reason: `decode error: ${(e as Error).message}` }; }
}

export interface IndexerOptions { name?: string; startLedger: number; pageLimit?: number; baseDelayMs?: number; maxDelayMs?: number; maxRetries?: number }
export interface IndexerDeps { rpc: EventRpc; store: IndexerStore; xdr: ScValDecoder; resolver: ContractResolver; schema: Map<string, SchemaEvent>; sleep?: (ms: number) => Promise<void> }

export class EventIndexer {
  constructor(private d: IndexerDeps, private o: IndexerOptions) {}

  private async withBackoff<T>(fn: () => Promise<T>): Promise<T> {
    const sleep = this.d.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
    const base = this.o.baseDelayMs ?? 500, max = this.o.maxDelayMs ?? 30_000, retries = this.o.maxRetries ?? 8;
    for (let attempt = 0; ; attempt++) {
      try { return await fn(); } catch (e) {
        if (attempt >= retries) throw e;
        await sleep(Math.min(max, base * 2 ** attempt));
      }
    }
  }

  /** Processes one RPC page; returns true if more pages may be available. */
  async step(): Promise<{ events: number; dead: number; caughtUp: boolean }> {
    const name = this.o.name ?? 'soroban-events';
    const cp = await this.d.store.getCheckpoint(name);
    const page = await this.withBackoff(() => this.d.rpc.getEvents(cp?.cursor ? { cursor: cp.cursor, limit: this.o.pageLimit ?? 100 } : { startLedger: cp ? cp.ledgerSeq + 1 : this.o.startLedger, limit: this.o.pageLimit ?? 100 }));
    const good: IndexedEvent[] = [], dead: DeadLetter[] = [];
    for (const raw of page.events) {
      const r = decodeEvent(raw, this.d.schema, this.d.xdr, this.d.resolver);
      if (r.ok) good.push(r.event); else dead.push({ eventId: raw.id, raw, reason: r.reason });
    }
    const last = page.events[page.events.length - 1];
    const next: Checkpoint = { ledgerSeq: last ? last.ledger : Math.max(cp?.ledgerSeq ?? 0, this.o.startLedger - 1), cursor: page.cursor ?? last?.pagingToken ?? cp?.cursor };
    await this.d.store.commitBatch(name, good, dead, next);
    return { events: good.length, dead: dead.length, caughtUp: page.events.length < (this.o.pageLimit ?? 100) };
  }

  /** Backfill + live tail: loops until stopped. */
  async run(shouldStop: () => boolean, idleMs = 2000): Promise<void> {
    const sleep = this.d.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
    while (!shouldStop()) { const r = await this.step(); if (r.caughtUp) await sleep(idleMs); }
  }
}
