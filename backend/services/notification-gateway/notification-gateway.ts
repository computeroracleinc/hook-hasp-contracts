import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';

export interface Envelope<T = unknown> { version: 1; channel: string; eventId: string; timestamp: number; data: T }

/** Port: pub/sub bus. Production adapter = Redis Pub/Sub (+ stream/ring buffer for replay); not included (no redis dependency). */
export interface Bus {
  subscribe(pattern: string, onMessage: (channel: string, payload: string) => void): () => void;
  publish(channel: string, payload: string): Promise<void>;
}
export class InMemoryBus implements Bus {
  private subs = new Set<{ re: RegExp; fn: (c: string, p: string) => void }>();
  subscribe(pattern: string, fn: (c: string, p: string) => void) {
    const s = { re: new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'), fn };
    this.subs.add(s); return () => { this.subs.delete(s); };
  }
  async publish(c: string, p: string) { for (const s of [...this.subs]) if (s.re.test(c)) s.fn(c, p); }
}

const CHANNEL = /^(account:C[A-Z2-7]{55}:(events|proposals)|relay:[A-Za-z0-9_-]{1,64}:status)$/;
export const isValidChannel = (c: string) => CHANNEL.test(c);

export interface GatewayOptions { maxPerIp?: number; heartbeatMs?: number; idleMs?: number; replaySize?: number; now?: () => number }

/** Per-channel ring buffer for Last-Event-ID catch-up. Event ids are `<seq>` strictly increasing per channel. */
export class RingBuffer {
  private items = new Map<string, Envelope[]>(); private seq = new Map<string, number>();
  constructor(private size = 50) {}
  push(channel: string, data: unknown, ts: number): Envelope {
    const n = (this.seq.get(channel) ?? 0) + 1; this.seq.set(channel, n);
    const env: Envelope = { version: 1, channel, eventId: String(n), timestamp: ts, data };
    const l = this.items.get(channel) ?? []; l.push(env); if (l.length > this.size) l.shift(); this.items.set(channel, l);
    return env;
  }
  since(channel: string, lastId: number): Envelope[] { return (this.items.get(channel) ?? []).filter(e => Number(e.eventId) > lastId); }
}

export class NotificationGateway {
  private ring: RingBuffer; private perIp = new Map<string, number>(); private conns = new Set<{ res: ServerResponse; last: number }>();
  private now: () => number; private timer?: NodeJS.Timeout; private server?: Server; private unsub?: () => void;
  constructor(private bus: Bus, private o: GatewayOptions = {}) { this.ring = new RingBuffer(o.replaySize ?? 50); this.now = o.now ?? Date.now; }

  /** Bridges bus messages (published by indexer/aggregator/relayer) into the ring buffer and live subscribers. */
  start(): void {
    this.unsub = this.bus.subscribe('*', (channel, payload) => {
      if (!isValidChannel(channel)) return;
      let data: unknown; try { data = JSON.parse(payload); } catch { return; }
      const env = this.ring.push(channel, data, this.now());
      for (const c of this.conns) if ((c as any).channel === channel) { c.res.write(frame(env)); c.last = this.now(); }
    });
    this.timer = setInterval(() => this.sweep(), this.o.heartbeatMs ?? 15_000); this.timer.unref?.();
  }
  /** Writes heartbeats and closes idle zombie connections (no successful write within idleMs). */
  sweep(): void {
    const idle = this.o.idleMs ?? 60_000;
    for (const c of [...this.conns]) {
      if (c.res.destroyed || c.res.writableEnded) { this.conns.delete(c); continue; }
      c.res.write(': ping\n\n'); // write failure on dead sockets triggers 'close'
      if (this.now() - c.last > idle) c.res.end();
    }
  }
  /** Request handler: GET /v1/stream?channel=... (SSE). */
  handle = (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://x'), channel = url.searchParams.get('channel') ?? '';
    if (url.pathname !== '/v1/stream') { res.writeHead(404).end(); return; }
    if (!isValidChannel(channel)) { res.writeHead(400).end('invalid channel'); return; }
    const ip = req.socket.remoteAddress ?? 'unknown', n = this.perIp.get(ip) ?? 0;
    if (n >= (this.o.maxPerIp ?? 20)) { res.writeHead(429).end('too many connections'); return; }
    this.perIp.set(ip, n + 1);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const conn = { res, last: this.now(), channel } as { res: ServerResponse; last: number };
    const lastId = Number(req.headers['last-event-id'] ?? 0);
    if (Number.isInteger(lastId) && lastId > 0) for (const e of this.ring.since(channel, lastId)) res.write(frame(e));
    else res.write(': connected\n\n');
    this.conns.add(conn);
    res.on('close', () => { this.conns.delete(conn); const m = (this.perIp.get(ip) ?? 1) - 1; m <= 0 ? this.perIp.delete(ip) : this.perIp.set(ip, m); });
  };
  listen(port: number): Promise<Server> { this.server = createServer(this.handle); return new Promise(r => this.server!.listen(port, () => r(this.server!))); }
  stop(): void { this.unsub?.(); if (this.timer) clearInterval(this.timer); for (const c of this.conns) c.res.end(); this.server?.close(); }
  connectionCount() { return this.conns.size; }
}
const frame = (e: Envelope) => `id: ${e.eventId}\nevent: message\ndata: ${JSON.stringify(e)}\n\n`;
