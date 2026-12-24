import test from "node:test";
import assert from "node:assert/strict";
import { TokenRegistry, MemoryCache, MetadataSource, InvalidContractIdError, isContractId } from "./registry.ts";

const id = (c: string) => "C" + c.repeat(55);
const A = id("A"), B = id("B"), C = id("C");
function mk(table: Record<string, any>) {
  let calls = 0;
  const src: MetadataSource = { fetchMetadata: async (i) => (calls++, table[i] ?? null) };
  const reg = new TokenRegistry([{ contractId: A, name: "USD Coin", symbol: "USDC", decimals: 7 }], src, new MemoryCache());
  return { reg, calls: () => calls };
}
test("malformed ids rejected", async () => {
  const { reg } = mk({}); assert.equal(isContractId("GABC"), false);
  await assert.rejects(reg.get("nope"), InvalidContractIdError);
});
test("verified token served from allowlist without RPC", async () => {
  const { reg, calls } = mk({}); assert.equal((await reg.get(A))!.verificationStatus, "VERIFIED"); assert.equal(calls(), 0);
});
test("lookalike symbol flagged; custom token unverified", async () => {
  const { reg } = mk({ [B]: { contractId: B, name: "Fake", symbol: "usdc", decimals: 7 }, [C]: { contractId: C, name: "X", symbol: "XYZ", decimals: 2 } });
  assert.equal((await reg.get(B))!.verificationStatus, "UNVERIFIED_LOOKALIKE");
  assert.equal((await reg.get(C))!.verificationStatus, "UNVERIFIED");
});
test("non-SEP-41 negative cached; batch cap and caching", async () => {
  const { reg, calls } = mk({}); await reg.get(B); await reg.get(B); assert.equal(calls(), 1); assert.equal(await reg.get(B), null);
  await assert.rejects(reg.batch(Array(51).fill(A)), RangeError);
  const r = await reg.batch([A, "bad"]); assert.ok("error" in (r["bad"] as object));
});
