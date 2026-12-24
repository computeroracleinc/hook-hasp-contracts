/**
 * Unit tests for the Smart Account Self-Upgrade Wizard helpers (issue #230).
 *
 * Covers:
 *   - compareVersions: up-to-date, upgrade-available, unknown-hash
 *   - validateWasmHash: valid, wrong length, invalid chars
 *   - truncateHash: truncation and passthrough
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  compareVersions,
  validateWasmHash,
  truncateHash,
} from "../src/upgrade-wizard/types.js";
import type { ReleaseEntry } from "../src/upgrade-wizard/types.js";

// ── Test fixtures ─────────────────────────────────────────────────────────────

const HASH_V1 = "a".repeat(64);
const HASH_V2 = "b".repeat(64);
const HASH_V3 = "c".repeat(64);
const HASH_UNKNOWN = "9".repeat(64);

const manifest: ReleaseEntry[] = [
  {
    version: "1.0.0",
    wasmHashHex: HASH_V1,
    changelogSummary: "Initial release.",
    releasedAt: "2024-01-01",
  },
  {
    version: "1.1.0",
    wasmHashHex: HASH_V2,
    changelogSummary: "Security hardening.",
    auditBadgeUrl: "https://example.com/audit",
    reproducibleBuildUrl: "https://example.com/build",
    releasedAt: "2024-06-01",
  },
  {
    version: "2.0.0",
    wasmHashHex: HASH_V3,
    changelogSummary: "Major upgrade.",
    releasedAt: "2025-01-01",
  },
];

// ── compareVersions ───────────────────────────────────────────────────────────

describe("compareVersions", () => {
  it("returns up-to-date when deployed hash matches latest", () => {
    const result = compareVersions(HASH_V3, manifest);
    assert.equal(result.status, "up-to-date");
    if (result.status === "up-to-date") {
      assert.equal(result.current.version, "2.0.0");
    }
  });

  it("returns upgrade-available when deployed hash is an older release", () => {
    const result = compareVersions(HASH_V1, manifest);
    assert.equal(result.status, "upgrade-available");
    if (result.status === "upgrade-available") {
      assert.equal(result.current.version, "1.0.0");
      assert.equal(result.latest.version, "2.0.0");
    }
  });

  it("returns upgrade-available for middle release", () => {
    const result = compareVersions(HASH_V2, manifest);
    assert.equal(result.status, "upgrade-available");
    if (result.status === "upgrade-available") {
      assert.equal(result.current.version, "1.1.0");
      assert.equal(result.latest.version, "2.0.0");
    }
  });

  it("returns unknown-hash when deployed hash is not in manifest", () => {
    const result = compareVersions(HASH_UNKNOWN, manifest);
    assert.equal(result.status, "unknown-hash");
    if (result.status === "unknown-hash") {
      assert.equal(result.currentHashHex, HASH_UNKNOWN);
    }
  });

  it("returns unknown-hash when manifest is empty", () => {
    const result = compareVersions(HASH_V1, []);
    assert.equal(result.status, "unknown-hash");
  });

  it("is case-insensitive for hash comparison", () => {
    const upperHash = HASH_V3.toUpperCase();
    const result = compareVersions(upperHash, manifest);
    assert.equal(result.status, "up-to-date");
  });

  it("handles single-entry manifest (only one version)", () => {
    const single = [manifest[0]];
    const result = compareVersions(HASH_V1, single);
    assert.equal(result.status, "up-to-date");
  });
});

// ── validateWasmHash ──────────────────────────────────────────────────────────

describe("validateWasmHash", () => {
  it("accepts a valid 64-char lowercase hex hash", () => {
    const { valid } = validateWasmHash("a".repeat(64));
    assert.equal(valid, true);
  });

  it("accepts a valid mixed-case hex hash (normalises)", () => {
    const { valid } = validateWasmHash("A".repeat(32) + "f".repeat(32));
    assert.equal(valid, true);
  });

  it("rejects a hash that is too short", () => {
    const { valid, error } = validateWasmHash("abc");
    assert.equal(valid, false);
    assert.ok(error?.includes("64"));
  });

  it("rejects a hash that is too long", () => {
    const { valid, error } = validateWasmHash("a".repeat(65));
    assert.equal(valid, false);
    assert.ok(error?.includes("64"));
  });

  it("rejects a hash with non-hex characters", () => {
    const { valid, error } = validateWasmHash("g".repeat(64));
    assert.equal(valid, false);
    assert.ok(error?.toLowerCase().includes("hex"));
  });

  it("rejects an empty string", () => {
    const { valid } = validateWasmHash("");
    assert.equal(valid, false);
  });

  it("strips surrounding whitespace before validating", () => {
    const { valid } = validateWasmHash("  " + "a".repeat(64) + "  ");
    assert.equal(valid, true);
  });
});

// ── truncateHash ──────────────────────────────────────────────────────────────

describe("truncateHash", () => {
  it("truncates a 64-char hash with default lengths", () => {
    const hash = "a".repeat(64);
    const result = truncateHash(hash);
    assert.equal(result, "aaaaaaaa…aaaaaaaa");
  });

  it("includes prefix and suffix correctly", () => {
    const hash = "1234567890abcdef" + "0".repeat(32) + "fedcba0987654321";
    const result = truncateHash(hash, 8, 8);
    assert.equal(result.startsWith("12345678"), true);
    assert.equal(result.endsWith("87654321"), true);
    assert.ok(result.includes("…"));
  });

  it("returns short strings unchanged", () => {
    const short = "abc";
    assert.equal(truncateHash(short, 8, 8), "abc");
  });

  it("handles custom prefix/suffix lengths", () => {
    const hash = "a".repeat(64);
    const result = truncateHash(hash, 4, 4);
    assert.equal(result, "aaaa…aaaa");
  });
});
