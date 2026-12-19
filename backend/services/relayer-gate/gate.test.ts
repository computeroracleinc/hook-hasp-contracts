import test from "node:test";
import assert from "node:assert/strict";
import { RelayerGate, MemoryWindowStore, validateStructure, isValidStrkey, GateConfig, RelayRequest } from "./gate.ts";

// Synthetic strkey built with a local encoder so the checksum is valid.
function strkey(prefix: number): string {
  const data = [prefix, ...Array(32).fill(7)];
  let crc = 0;
  for (const x of data) { crc ^= x << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  const bytes = [...data, crc & 0xff, crc >> 8];
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0, out = "";
  for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += A[(v >> bits) & 31]; } }
  return out;
}
const ACC = strkey(2 << 3), TOKEN = strkey(2 << 3);
const lim = { quote: { limit: 5, windowMs: 1000 }, submit: { limit: 2, windowMs: 1000 } };
const cfg: GateConfig = { maxPayloadSize: 100, enabledFeeTokens: new Set([TOKEN]), currentLedger: () => 100,
  limits: { ip: lim, account: lim, apiKey: lim }, cooldownBaseMs: 1000, cooldownMaxMs: 8000, failuresBeforeCooldown: 2, minSamplesForRatio: 100, maxFailRatio: 0.5 };
const req = (o: Partial<RelayRequest> = {}): RelayRequest => ({ ip: "1.1.1.1", smartAccount: ACC, route: "quote", xdr: "AAAA", feeToken: TOKEN, signatureExpirationLedger: 200, maxFee: 10n, ...o });
function mk() { let t = 0; const log: any[] = []; const g = new RelayerGate(cfg, new MemoryWindowStore(), () => t, { write: (e) => log.push(e) }); return { g, log, adv: (ms: number) => (t += ms) }; }

test("strkey checksum", () => { assert.equal(isValidStrkey(ACC), true); assert.equal(isValidStrkey(ACC.slice(0, 55) + (ACC.endsWith("A") ? "B" : "A")), false); });
test("structural rejections", () => {
  assert.equal(validateStructure(req({ xdr: "A".repeat(101) }), cfg), "payload_too_large");
  assert.equal(validateStructure(req({ feeToken: "x" }), cfg), "fee_token_disabled");
  assert.equal(validateStructure(req({ signatureExpirationLedger: 100 }), cfg), "signature_expired");
  assert.equal(validateStructure(req({ maxFee: 0n }), cfg), "non_positive_fee_cap");
  assert.equal(validateStructure(req({ smartAccount: "GBAD" }), cfg), "bad_smart_account");
  assert.equal(validateStructure(req(), cfg), null);
});
test("buckets are independent per route and per identity", async () => {
  const { g } = mk();
  for (let i = 0; i < 2; i++) assert.equal((await g.check(req({ route: "submit" }))).ok, true);
  const d = await g.check(req({ route: "submit" }));
  assert.equal(d.ok, false); if (!d.ok) { assert.equal(d.status, 429); assert.ok(d.headers!["Retry-After"]); }
  assert.equal((await g.check(req({ route: "quote" }))).ok, true);
  assert.equal((await g.check(req({ route: "submit", ip: "2.2.2.2", smartAccount: strkey(6 << 3) }))).ok, true);
});
test("repeated reverts escalate exponential cooldown with audit", async () => {
  const { g, log, adv } = mk();
  g.recordSimulation(req(), false); g.recordSimulation(req(), false);
  assert.equal((await g.check(req())).ok, false);
  adv(1001); assert.equal((await g.check(req())).ok, true);
  g.recordSimulation(req(), false); g.recordSimulation(req(), false);
  const c = log.filter((e) => e.event === "cooldown_applied");
  assert.equal(c.at(-1).durationMs, 2000);
});
