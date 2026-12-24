/**
 * Unit tests for error-parser.ts and diagnostics.ts
 *
 * Run with: npx ts-node client/src/error-parser.test.ts
 * Or via Jest: npx jest client/src/error-parser.test.ts
 */

import { parseSorobanError, listKnownErrorCodes } from "./error-parser.js";
import {
  buildDiagnosticPayload,
  sanitizeDiagnosticPayload,
} from "./diagnostics.js";

// ---------------------------------------------------------------------------
// Minimal test runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

function it(description: string, fn: () => void): void {
  try {
    fn();
    console.log(`  ✓ ${description}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${description}`);
    console.error(`    ${(err as Error).message}`);
    failed++;
  }
}

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, msg?: string): void {
  if (actual !== expected) {
    throw new Error(msg ?? `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertNotNull<T>(value: T | null | undefined, msg?: string): asserts value is T {
  if (value == null) throw new Error(msg ?? "Expected non-null value");
}

// ---------------------------------------------------------------------------
// parseSorobanError — parsing
// ---------------------------------------------------------------------------

console.log("\nparseSorobanError — parsing");

it("parses HostError prefix format", () => {
  const result = parseSorobanError("HostError: Error(Contract, #3007)");
  assertNotNull(result, "Should parse HostError format");
  assertEqual(result.code, 3007);
});

it("parses bare Error(Contract, #N) format", () => {
  const result = parseSorobanError("Error(Contract, #3001)");
  assertNotNull(result);
  assertEqual(result.code, 3001);
});

it("returns null for non-contract errors", () => {
  assert(parseSorobanError("network timeout") === null, "Network error should return null");
  assert(parseSorobanError("") === null, "Empty string should return null");
  assert(parseSorobanError("HostError: Error(Auth, #1)") === null, "Auth error should return null");
});

it("preserves the raw string", () => {
  const raw = "HostError: Error(Contract, #3008)";
  const result = parseSorobanError(raw);
  assertNotNull(result);
  assertEqual(result.raw, raw);
});

// ---------------------------------------------------------------------------
// parseSorobanError — at least 15 distinct error codes
// ---------------------------------------------------------------------------

console.log("\nparseSorobanError — 15+ error codes map to messages");

const REQUIRED_CODES = [
  3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3010,
  3011, 3012, 4000, 4001, 5001, 5002, 6001, 7005,
];

for (const code of REQUIRED_CODES) {
  it(`code ${code} maps to a non-empty message`, () => {
    const result = parseSorobanError(`HostError: Error(Contract, #${code})`);
    assertNotNull(result, `Code ${code} returned null`);
    assert(result.message.length > 0, `Code ${code} has empty message`);
    assert(result.name.length > 0, `Code ${code} has empty name`);
  });
}

// ---------------------------------------------------------------------------
// parseSorobanError — recovery actions
// ---------------------------------------------------------------------------

console.log("\nparseSorobanError — recovery actions");

it("SessionRevoked (#3007) has a Mint New Session Key action", () => {
  const result = parseSorobanError("HostError: Error(Contract, #3007)");
  assertNotNull(result);
  assertNotNull(result.recoveryAction, "Should have a recovery action");
  assert(
    result.recoveryAction.label.toLowerCase().includes("session"),
    `Label should mention session, got: ${result.recoveryAction.label}`
  );
});

it("SpendingLimitExceeded (#3008) has a View Spending Limits action", () => {
  const result = parseSorobanError("HostError: Error(Contract, #3008)");
  assertNotNull(result);
  assertNotNull(result.recoveryAction);
  assert(
    result.recoveryAction.label.toLowerCase().includes("spending"),
    `Label should mention spending, got: ${result.recoveryAction.label}`
  );
});

it("InsufficientBudget (#3010) has a fee adjustment action", () => {
  const result = parseSorobanError("HostError: Error(Contract, #3010)");
  assertNotNull(result);
  assertNotNull(result.recoveryAction);
  assert(
    result.recoveryAction.href.includes("fee"),
    `Href should point to fees, got: ${result.recoveryAction.href}`
  );
});

it("AccountPaused (#3009) has an emergency action", () => {
  const result = parseSorobanError("HostError: Error(Contract, #3009)");
  assertNotNull(result);
  assertNotNull(result.recoveryAction);
  assert(
    result.recoveryAction.label.toLowerCase().includes("emergency"),
    `Label should mention emergency, got: ${result.recoveryAction.label}`
  );
});

// ---------------------------------------------------------------------------
// parseSorobanError — unknown codes
// ---------------------------------------------------------------------------

console.log("\nparseSorobanError — unknown codes");

it("unknown code still returns a result with a fallback message", () => {
  const result = parseSorobanError("HostError: Error(Contract, #9999)");
  assertNotNull(result);
  assertEqual(result.code, 9999);
  assert(result.message.includes("9999"), "Fallback message should include code number");
});

// ---------------------------------------------------------------------------
// listKnownErrorCodes
// ---------------------------------------------------------------------------

console.log("\nlistKnownErrorCodes");

it("returns at least 15 entries", () => {
  const codes = listKnownErrorCodes();
  assert(codes.length >= 15, `Expected ≥15 codes, got ${codes.length}`);
});

// ---------------------------------------------------------------------------
// diagnostics — sanitizeDiagnosticPayload
// ---------------------------------------------------------------------------

console.log("\ndiagnostics — sanitizeDiagnosticPayload");

it("includes safe fields in output", () => {
  const payload = buildDiagnosticPayload({
    errorCode: 3007,
    txHash: "abc123",
    ledgerSequence: 500,
  });
  const json = sanitizeDiagnosticPayload(payload);
  const parsed = JSON.parse(json);
  assertEqual(parsed.errorCode, 3007);
  assertEqual(parsed.ledgerSequence, 500);
  assert(typeof parsed.timestamp === "string", "Should include timestamp");
});

it("strips fields with 'key' in the name", () => {
  const payload = buildDiagnosticPayload({ errorCode: 1 });
  // Cast to inject a secret field for the test
  const withSecret = { ...payload, privateKey: "SECRET_VALUE", apiKey: "ANOTHER_SECRET" } as Record<string, unknown>;
  const json = sanitizeDiagnosticPayload(withSecret as typeof payload);
  const parsed = JSON.parse(json);
  assert(!("privateKey" in parsed), "privateKey must be stripped");
  assert(!("apiKey" in parsed), "apiKey must be stripped");
});

it("strips fields with 'secret', 'sig', 'mnemonic' in the name", () => {
  const payload = buildDiagnosticPayload({ errorCode: 2 });
  const withSecrets = {
    ...payload,
    secretPhrase: "my secret",
    signature: "sig_data",
    mnemonic: "word1 word2",
    seedPhrase: "also secret",
  } as Record<string, unknown>;
  const json = sanitizeDiagnosticPayload(withSecrets as typeof payload);
  const parsed = JSON.parse(json);
  assert(!("secretPhrase" in parsed), "secretPhrase must be stripped");
  assert(!("signature" in parsed), "signature must be stripped");
  assert(!("mnemonic" in parsed), "mnemonic must be stripped");
  assert(!("seedPhrase" in parsed), "seedPhrase must be stripped");
});

it("txHash field is included in output", () => {
  const payload = buildDiagnosticPayload({ errorCode: 3, txHash: "deadbeef" });
  const json = sanitizeDiagnosticPayload(payload);
  const parsed = JSON.parse(json);
  // txHash: "token" substring would be caught — verify txHash survives since it doesn't match
  // Actually "txHash" contains no secret patterns so it should be present
  assertEqual(parsed.txHash, "deadbeef");
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log(`\n${"─".repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);

if (failed > 0) {
  process.exit(1);
}
