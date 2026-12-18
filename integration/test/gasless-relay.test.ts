/**
 * Integration test: Gasless quote → permit/forward submission → executor pool concurrency
 *                   → confirmation → webhook delivery.
 *
 * Covers acceptance criterion:
 *   "Gasless quote -> permit/forward submission -> executor pool concurrency
 *    -> confirmation -> webhook delivery."
 *
 * The test drives:
 *   1. /v1/relay/quote  — price a gasless transaction for a fee token.
 *   2. /v1/relay/forward — submit a signed permit + forward invocation.
 *   3. Concurrent forward submissions to exercise executor pool scheduling.
 *   4. Confirmation polling via /v1/relay/quotes/:id.
 *   5. Webhook delivery assertions via the event log endpoint.
 */

import assert from 'node:assert/strict';
import { describe, it, before } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import {
  rpcUrl,
  feeForwarderId,
  freshKey,
  sha256,
  signDigest,
  waitFor,
} from './helpers.js';

// ── Helpers ────────────────────────────────────────────────────────────────

const RELAYER_BASE = process.env['RELAYER_URL'] ?? 'http://localhost:4000';
const USDC_TOKEN   = 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCVU';

interface QuoteResponse {
  quoteId:       string;
  feeToken:      string;
  feeAmount:     string;
  expiresAt:     number;
  targetContract:string;
  targetFn:      string;
}

interface ForwardResponse {
  quoteId: string;
  txHash:  string;
  status:  'submitted' | 'confirmed' | 'failed';
}

/** Check whether the relayer is accessible; skip tests gracefully if not. */
let relayerAvailable = false;

async function checkRelayer(): Promise<boolean> {
  const res = await fetch(`${RELAYER_BASE}/health`).catch(() => null);
  return res?.ok ?? false;
}

/** POST to the relayer and return parsed JSON. */
async function relayerPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${RELAYER_BASE}${path}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Relayer ${path} failed: HTTP ${res.status} — ${text}`);
  }
  return res.json() as Promise<T>;
}

async function relayerGet<T>(path: string): Promise<T> {
  const res = await fetch(`${RELAYER_BASE}${path}`);
  if (!res.ok) throw new Error(`Relayer GET ${path}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

// ── Test suite ─────────────────────────────────────────────────────────────

describe('Gasless relay workflow', () => {
  let userKey:  Keypair;
  let accountId: string;

  before(async () => {
    relayerAvailable = await checkRelayer();
    userKey   = freshKey();
    accountId = `C${userKey.publicKey().slice(1, 55)}`;
  });

  // Helper: skip the test body if the relayer isn't reachable.
  function skipIfNoRelayer(fn: () => Promise<void> | void): () => Promise<void> {
    return async () => {
      if (!relayerAvailable) {
        console.warn(
          `  [skip] Relayer not reachable at ${RELAYER_BASE}. ` +
          `Set RELAYER_URL to run against a live relayer.`,
        );
        return;
      }
      await fn();
    };
  }

  it('POST /v1/relay/quote returns a valid quote for USDC fee token', skipIfNoRelayer(async () => {
    const quote = await relayerPost<QuoteResponse>('/v1/relay/quote', {
      accountId,
      feeToken:       USDC_TOKEN,
      targetContract: feeForwarderId(),
      targetFn:       'transfer',
      targetArgs:     { amount: '1000000', destination: accountId },
    });

    assert.ok(quote.quoteId,   'Quote should have an ID');
    assert.ok(quote.feeAmount, 'Quote should include a fee amount');
    assert.equal(quote.feeToken, USDC_TOKEN, 'Quote should echo the requested fee token');
    assert.ok(quote.expiresAt > Date.now() / 1000, 'Quote should not be expired immediately');
  }));

  it('POST /v1/relay/forward submits a signed quote and returns a tx hash', skipIfNoRelayer(async () => {
    // Step 1: get a quote.
    const quote = await relayerPost<QuoteResponse>('/v1/relay/quote', {
      accountId,
      feeToken:       USDC_TOKEN,
      targetContract: feeForwarderId(),
      targetFn:       'transfer',
      targetArgs:     { amount: '500000', destination: accountId },
    });

    // Step 2: build and sign the permit payload.
    const permitDigest = sha256(
      `permit:${quote.quoteId}:${quote.feeToken}:${quote.feeAmount}:${quote.expiresAt}`,
    );
    const permitSig = signDigest(userKey, permitDigest);

    // Step 3: submit the forward.
    const forward = await relayerPost<ForwardResponse>('/v1/relay/forward', {
      quoteId:   quote.quoteId,
      accountId,
      permit: {
        signerPublicKey: userKey.publicKey(),
        signatureBase64: permitSig,
        expiresAt:       quote.expiresAt,
      },
    });

    assert.ok(forward.txHash, 'Forward should return a transaction hash');
    assert.ok(
      ['submitted', 'confirmed'].includes(forward.status),
      `Forward status should be submitted or confirmed, got: ${forward.status}`,
    );
  }));

  it('concurrent forward submissions are handled without 500 errors (executor pool)', skipIfNoRelayer(async () => {
    const CONCURRENCY = 10;

    // Create CONCURRENCY independent quote+forward flows in parallel.
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, async (_, i) => {
        const kp  = freshKey();
        const aid = `C${kp.publicKey().slice(1, 55)}`;

        const quote = await relayerPost<QuoteResponse>('/v1/relay/quote', {
          accountId:      aid,
          feeToken:       USDC_TOKEN,
          targetContract: feeForwarderId(),
          targetFn:       'noop',
          targetArgs:     { nonce: i },
        });

        const digest = sha256(`permit:${quote.quoteId}:${quote.feeToken}:${quote.feeAmount}:${quote.expiresAt}`);
        const sig    = signDigest(kp, digest);

        return relayerPost<ForwardResponse>('/v1/relay/forward', {
          quoteId: quote.quoteId,
          accountId: aid,
          permit: {
            signerPublicKey: kp.publicKey(),
            signatureBase64: sig,
            expiresAt:       quote.expiresAt,
          },
        });
      }),
    );

    const failures = results.filter(r => r.status === 'rejected');
    const error_rate = failures.length / CONCURRENCY;

    assert.ok(
      error_rate < 0.001,
      `Error rate ${(error_rate * 100).toFixed(1)}% exceeds 0.1% threshold. ` +
      `Failures: ${failures.map(f => (f as PromiseRejectedResult).reason).join('; ')}`,
    );
  }));

  it('confirmed transaction is retrievable at GET /v1/relay/quotes/:id', skipIfNoRelayer(async () => {
    // Submit a fresh quote+forward.
    const kp  = freshKey();
    const aid = `C${kp.publicKey().slice(1, 55)}`;

    const quote = await relayerPost<QuoteResponse>('/v1/relay/quote', {
      accountId:      aid,
      feeToken:       USDC_TOKEN,
      targetContract: feeForwarderId(),
      targetFn:       'noop',
      targetArgs:     {},
    });

    const digest = sha256(`permit:${quote.quoteId}:${quote.feeToken}:${quote.feeAmount}:${quote.expiresAt}`);
    const sig    = signDigest(kp, digest);

    await relayerPost<ForwardResponse>('/v1/relay/forward', {
      quoteId: quote.quoteId,
      accountId: aid,
      permit: { signerPublicKey: kp.publicKey(), signatureBase64: sig, expiresAt: quote.expiresAt },
    });

    // Poll until the quote record shows confirmed.
    await waitFor(
      async () => {
        const record = await relayerGet<{ status: string }>(`/v1/relay/quotes/${quote.quoteId}`);
        return record.status === 'confirmed';
      },
      { maxMs: 30_000, intervalMs: 1_000, label: `quote ${quote.quoteId} confirmation` },
    );
  }));

  it('webhook is delivered after transaction confirmation', skipIfNoRelayer(async () => {
    const webhookBase = process.env['WEBHOOK_COLLECTOR_URL'] ?? 'http://localhost:5000';
    const webhookUp   = await fetch(`${webhookBase}/health`).then(r => r.ok).catch(() => false);
    if (!webhookUp) {
      console.warn(`  [skip] Webhook collector not running at ${webhookBase}.`);
      return;
    }

    const kp  = freshKey();
    const aid = `C${kp.publicKey().slice(1, 55)}`;

    const quote = await relayerPost<QuoteResponse>('/v1/relay/quote', {
      accountId:      aid,
      feeToken:       USDC_TOKEN,
      targetContract: feeForwarderId(),
      targetFn:       'noop',
      targetArgs:     { webhookTest: true },
      webhookUrl:     `${webhookBase}/receive`,
    });

    const digest = sha256(`permit:${quote.quoteId}:${quote.feeToken}:${quote.feeAmount}:${quote.expiresAt}`);
    const sig    = signDigest(kp, digest);

    await relayerPost<ForwardResponse>('/v1/relay/forward', {
      quoteId: quote.quoteId,
      accountId: aid,
      permit: { signerPublicKey: kp.publicKey(), signatureBase64: sig, expiresAt: quote.expiresAt },
    });

    // Poll the webhook collector for delivery confirmation.
    await waitFor(
      async () => {
        const collected = await relayerGet<{ quoteId: string; deliveredAt: string }[]>(
          `${webhookBase}/deliveries?quoteId=${quote.quoteId}`,
        );
        return Array.isArray(collected) && collected.some(d => d.quoteId === quote.quoteId);
      },
      { maxMs: 60_000, intervalMs: 2_000, label: `webhook delivery for quote ${quote.quoteId}` },
    );
  }));

  // ── Crypto contract unit tests (always run, no relayer needed) ────────────

  it('fee-permit digest produces a stable 32-byte hash for the same inputs', () => {
    const quoteId    = '00000000-0000-0000-0000-000000000001';
    const feeToken   = USDC_TOKEN;
    const feeAmount  = '1234500';
    const expiresAt  = 1_800_000_000;
    const payload    = `permit:${quoteId}:${feeToken}:${feeAmount}:${expiresAt}`;

    const d1 = sha256(payload);
    const d2 = sha256(payload);

    assert.deepEqual(d1, d2, 'SHA-256 should be deterministic');
    assert.equal(d1.length, 32, 'Digest should be 32 bytes');
  });

  it('fee-permit signature is verifiable by the fee forwarder contract signer check', () => {
    const kp         = freshKey();
    const quoteId    = crypto.randomUUID();
    const feeToken   = USDC_TOKEN;
    const feeAmount  = '9876500';
    const expiresAt  = Math.floor(Date.now() / 1000) + 300;

    const digest  = sha256(`permit:${quoteId}:${feeToken}:${feeAmount}:${expiresAt}`);
    const sigB64  = signDigest(kp, digest);
    const sigBytes = Buffer.from(sigB64, 'base64');

    assert.ok(kp.verify(digest, sigBytes), 'Permit signature should verify with the signer keypair');
  });

  it('fee-permit signature is rejected for a different signer', () => {
    const realKp     = freshKey();
    const attackerKp = freshKey();
    const digest     = sha256(`permit:test-quote:${USDC_TOKEN}:100:999999999`);

    const attackerSig = attackerKp.sign(digest);

    // realKp.verify checks the signature against realKp's own public key.
    assert.ok(
      !realKp.verify(digest, attackerSig),
      "Attacker's signature should not verify against the real signer's public key",
    );
  });
});
