import test from "node:test";
import assert from "node:assert/strict";
import { BACKOFF_MS, WebhookEngine, assertSafeUrl, sign, verify } from "./webhooks.ts";

test("signature verifies, rejects tamper and stale", () => {
  const h = sign("s", 1000, "{}");
  assert.ok(verify(h, "{}", ["s"], 1010));
  assert.ok(!verify(h, "{ }", ["s"], 1010));
  assert.ok(!verify(h, "{}", ["s"], 5000));
  assert.ok(!verify(h, "{}", ["other"], 1010));
});
test("SSRF blocker", async () => {
  for (const u of ["https://127.0.0.1/x", "https://169.254.169.254/latest", "https://10.0.0.5", "https://192.168.1.1", "https://172.16.0.1",
    "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://localhost/", "http://example.com/", "https://u:p@example.com/"])
    await assert.rejects(assertSafeUrl(u, true), u);
  await assertSafeUrl("https://example.com/hook", true);
  await assert.rejects(assertSafeUrl("https://evil.example", true, async () => ["10.1.1.1"]), /blocked_ip/);
});
const mk = (statuses: (number | "timeout")[]) => {
  let t = 0, i = 0; const calls: Record<string, string>[] = [];
  const eng = new WebhookEngine({ post: async (_u, h) => { calls.push(h); const s = statuses[Math.min(i++, statuses.length - 1)]; if (s === "timeout") throw new Error("timeout"); return s; } },
    { production: true, timeoutMs: 1, graceMs: 1000 }, () => t);
  return { eng, calls, adv: (x: number) => (t += x) };
};
test("retries 5xx/timeout on schedule then DLQ, replay works", async () => {
  const { eng, adv } = mk([500, "timeout"]);
  const s = await eng.create("https://example.com/h", ["*"]); eng.publish("ev1", "AccountCreated", {});
  for (let n = 0; n < BACKOFF_MS.length; n++) { await eng.runDue(); assert.equal(eng.queue[0].nextAt, adv(0) + BACKOFF_MS[n]); adv(BACKOFF_MS[n]); }
  await eng.runDue();
  assert.equal(eng.queue.length, 0); assert.equal(eng.dlq.length, 1);
  assert.ok(eng.replay(eng.dlq[0].id)); assert.equal(eng.queue.length, 1); assert.equal(s.active, true);
});
test("2xx delivers once with headers; 4xx goes straight to DLQ", async () => {
  const a = mk([200]); await a.eng.create("https://example.com/h", ["AccountCreated"]);
  a.eng.publish("e", "Other", {}); assert.equal(a.eng.queue.length, 0);
  a.eng.publish("e", "AccountCreated", {}); await a.eng.runDue();
  assert.equal(a.calls.length, 1); assert.match(a.calls[0]["x-hookhasp-signature"], /^t=0,v1=[0-9a-f]{64}$/); assert.equal(a.calls[0]["x-hookhasp-event-id"], "e");
  const b = mk([400]); await b.eng.create("https://example.com/h", ["*"]); b.eng.publish("e", "X", {}); await b.eng.runDue();
  assert.equal(b.eng.dlq.length, 1);
});
test("secret rotation grace window dual-signs then expires", async () => {
  const { eng, calls, adv } = mk([200]);
  const s = await eng.create("https://example.com/h", ["*"]); const old = s.secret; eng.rotateSecret(s.id);
  eng.publish("e1", "X", {}); await eng.runDue();
  assert.equal(calls[0]["x-hookhasp-signature"].match(/v1=/g)!.length, 2);
  assert.ok(calls[0]["x-hookhasp-signature"].includes(sign(old, 0, eng.queue[0]?.body ?? JSON.stringify({ id: "e1", type: "X", data: {} })).split("v1=")[1]));
  adv(2000); eng.publish("e2", "X", {}); await eng.runDue();
  assert.equal(calls[1]["x-hookhasp-signature"].match(/v1=/g)!.length, 1);
});
