// Webhook delivery engine (#255): HMAC-SHA256 signing, SSRF guard, backoff schedule, DLQ, secret rotation grace.
// HTTP transport, queue/storage and clock are ports. Node builtins only.
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { isIP } from "node:net";

export const BACKOFF_MS = [10_000, 60_000, 300_000, 1_800_000, 7_200_000]; // 10s,1m,5m,30m,2h

export function sign(secret: string, tUnix: number, body: string): string {
  return `t=${tUnix},v1=${createHmac("sha256", secret).update(`${tUnix}.${body}`).digest("hex")}`;
}
/** Receiver-side check; accepts any of the given secrets (rotation grace) and enforces a replay tolerance. */
export function verify(header: string, body: string, secrets: string[], nowUnix: number, toleranceS = 300): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header); if (!m) return false;
  if (Math.abs(nowUnix - Number(m[1])) > toleranceS) return false;
  return secrets.some((s) => {
    const exp = sign(s, Number(m[1]), body).split("v1=")[1];
    return timingSafeEqual(Buffer.from(exp), Buffer.from(m[2]));
  });
}

function privateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return privateV4(ip);
  if (v === 6) {
    const l = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (mapped) return privateV4(mapped[1]);
    return l === "::" || l === "::1" || l.startsWith("fc") || l.startsWith("fd") || /^fe[89ab]/.test(l);
  }
  return false;
}
/** Syntactic check; `resolve` (DNS port) must be re-checked at delivery time to defeat rebinding. */
export async function assertSafeUrl(url: string, production: boolean, resolve?: (host: string) => Promise<string[]>): Promise<void> {
  let u: URL; try { u = new URL(url); } catch { throw new Error("invalid_url"); }
  if (production && u.protocol !== "https:") throw new Error("https_required");
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("bad_scheme");
  if (u.username || u.password) throw new Error("credentials_in_url");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) throw new Error("blocked_host");
  if (isIP(host) && isBlockedIp(host)) throw new Error("blocked_ip");
  if (resolve && !isIP(host)) for (const ip of await resolve(host)) if (isBlockedIp(ip)) throw new Error("blocked_ip");
}

export interface Subscription {
  id: string; url: string; events: string[]; secret: string;
  previousSecret?: string; previousSecretExpiresAt?: number; active: boolean;
}
export interface Delivery { id: string; subId: string; eventId: string; eventType: string; body: string; attempts: number; nextAt: number }
export interface DeadLetter extends Delivery { lastError: string; failedAt: number }
/** Port: POST; resolves with HTTP status, rejects on timeout/network error. */
export interface Transport { post(url: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<number> }

export class WebhookEngine {
  subs = new Map<string, Subscription>(); queue: Delivery[] = []; dlq: DeadLetter[] = [];
  constructor(private t: Transport, private opts = { production: true, timeoutMs: 10_000, graceMs: 24 * 3600_000 },
    private now: () => number = Date.now, private resolve?: (h: string) => Promise<string[]>) {}

  async create(url: string, events: string[]): Promise<Subscription> {
    await assertSafeUrl(url, this.opts.production, this.resolve);
    const s: Subscription = { id: randomBytes(8).toString("hex"), url, events, secret: "whsec_" + randomBytes(24).toString("hex"), active: true };
    this.subs.set(s.id, s); return s;
  }
  async update(id: string, p: Partial<Pick<Subscription, "url" | "events" | "active">>) {
    const s = this.subs.get(id); if (!s) throw new Error("not_found");
    if (p.url) await assertSafeUrl(p.url, this.opts.production, this.resolve);
    Object.assign(s, p); return s;
  }
  remove(id: string) { return this.subs.delete(id); }
  /** Old secret keeps signing a second v1 value until the grace window ends. */
  rotateSecret(id: string): Subscription {
    const s = this.subs.get(id); if (!s) throw new Error("not_found");
    s.previousSecret = s.secret; s.previousSecretExpiresAt = this.now() + this.opts.graceMs;
    s.secret = "whsec_" + randomBytes(24).toString("hex"); return s;
  }

  /** Fan out an indexed event to matching subscriptions. */
  publish(eventId: string, eventType: string, payload: unknown): void {
    const body = JSON.stringify({ id: eventId, type: eventType, data: payload });
    for (const s of this.subs.values())
      if (s.active && (s.events.includes("*") || s.events.includes(eventType)))
        this.queue.push({ id: `${s.id}:${eventId}`, subId: s.id, eventId, eventType, body, attempts: 0, nextAt: this.now() });
  }

  private headers(s: Subscription, d: Delivery): Record<string, string> {
    const t = Math.floor(this.now() / 1000);
    let sig = sign(s.secret, t, d.body);
    if (s.previousSecret && (s.previousSecretExpiresAt ?? 0) > this.now()) sig += `,v1=${sign(s.previousSecret, t, d.body).split("v1=")[1]}`;
    return { "content-type": "application/json", "x-hookhasp-signature": sig, "x-hookhasp-event-id": d.eventId };
  }

  /** Worker loop body: process due deliveries once. */
  async runDue(): Promise<void> {
    const t = this.now(); const due = this.queue.filter((d) => d.nextAt <= t);
    this.queue = this.queue.filter((d) => d.nextAt > t);
    for (const d of due) {
      const s = this.subs.get(d.subId); if (!s || !s.active) continue;
      let err = "";
      try {
        await assertSafeUrl(s.url, this.opts.production, this.resolve); // re-check at send time
        const status = await this.t.post(s.url, this.headers(s, d), d.body, this.opts.timeoutMs);
        if (status >= 200 && status < 300) continue;
        err = `http_${status}`;
        if (status >= 400 && status < 500 && status !== 429 && status !== 408) { this.dlq.push({ ...d, attempts: d.attempts + 1, lastError: err, failedAt: t }); continue; }
      } catch (e: any) { err = e?.message ?? "error"; }
      d.attempts++;
      if (d.attempts > BACKOFF_MS.length) this.dlq.push({ ...d, lastError: err, failedAt: t });
      else { d.nextAt = t + BACKOFF_MS[d.attempts - 1]; this.queue.push(d); }
    }
  }

  /** Manual replay endpoint: moves a dead letter back to the queue with a fresh attempt budget. */
  replay(id: string): boolean {
    const i = this.dlq.findIndex((d) => d.id === id); if (i < 0) return false;
    const { lastError, failedAt, ...d } = this.dlq.splice(i, 1)[0];
    this.queue.push({ ...d, attempts: 0, nextAt: this.now() }); return true;
  }
}
