import test from "node:test";
import assert from "node:assert/strict";
import { CounterfactualRegistry, MemoryStore, RegistryError, canonicalize, deploySalt, signerHash, type AccountInitParams } from "./registry.ts";

const k1 = "11".repeat(32), k2 = "22".repeat(32), salt = "00".repeat(32);
const p = (signers: any[], threshold?: number): AccountInitParams => ({ signers, threshold, accountSalt: salt });
const fakeFactory = { getAccountAddress: async (x: AccountInitParams) => "C" + deploySalt(x).slice(0, 8) };

test("canonical order and salt independent of input order", () => {
  const a = p([{ kind: "ed25519", keyData: k2 }, { kind: "ed25519", keyData: k1 }], 2);
  const b = p([{ kind: "ed25519", keyData: k1.toUpperCase() }, { kind: "ed25519", keyData: k2 }], 2);
  assert.equal(deploySalt(a), deploySalt(b));
  assert.equal(canonicalize(a).signers[0].keyData, k1);
});
test("salt changes with account salt and threshold", () => {
  const s = [{ kind: "ed25519", keyData: k1 }, { kind: "webauthn", keyData: "aa".repeat(65) }];
  assert.notEqual(deploySalt(p(s, 1)), deploySalt(p(s, 2)));
  assert.notEqual(deploySalt(p(s, 2)), deploySalt({ ...p(s, 2), accountSalt: "01".repeat(32) }));
});
test("contract validation errors mirrored", () => {
  assert.throws(() => canonicalize(p([])), { code: "no_signers" });
  assert.throws(() => canonicalize(p([{ kind: "ed25519", keyData: k1 }, { kind: "ed25519", keyData: k2 }])), { code: "missing_threshold" });
  assert.throws(() => canonicalize(p([{ kind: "ed25519", keyData: k1 }], 2)), { code: "invalid_threshold" });
  assert.throws(() => canonicalize(p([{ kind: "ed25519", keyData: k1 }, { kind: "ed25519", keyData: k1 }], 1)), { code: "duplicate_signer" });
});
test("signer hash is canonical and kind-sensitive", () => {
  assert.equal(signerHash({ kind: "ed25519", keyData: k1 }), signerHash({ kind: "ed25519", keyData: k1.toUpperCase() }));
  assert.notEqual(signerHash({ kind: "ed25519", keyData: k1 }), signerHash({ kind: "webauthn", keyData: k1 }));
});
test("spoofed address rejected, valid registered, discover finds it, deploy transition", async () => {
  const store = new MemoryStore(); const r = new CounterfactualRegistry(fakeFactory, store);
  const params = p([{ kind: "ed25519", keyData: k1 }]);
  await assert.rejects(r.register("c", "CBAD", params), { code: "address_mismatch" });
  const addr = await fakeFactory.getAccountAddress(canonicalize(params) as any);
  const rec = await r.register("c", addr, params);
  assert.equal(rec.status, "counterfactual");
  let found = await r.discover([{ kind: "ed25519", keyData: k1 }]);
  assert.equal(found.length, 1);
  assert.equal(await r.onAccountCreated(addr), true);
  found = await r.discover([{ kind: "ed25519", keyData: k1 }]);
  assert.deepEqual(found.map((x) => x.status), ["deployed"]);
});
test("rate limit", async () => {
  const r = new CounterfactualRegistry(fakeFactory, new MemoryStore(), () => 0, { max: 2, windowMs: 1000 });
  for (let i = 0; i < 2; i++) await assert.rejects(r.register("c", "x", p([{ kind: "ed25519", keyData: k1 }])), { code: "address_mismatch" });
  await assert.rejects(r.register("c", "x", p([{ kind: "ed25519", keyData: k1 }])), { code: "rate_limited" });
});
