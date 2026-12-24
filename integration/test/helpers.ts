/**
 * Shared helpers for Hook-Hasp integration tests.
 *
 * Loads environment from integration/.env (written by bootstrap-integration.sh)
 * and re-exports typed accessors so every test file imports from one place.
 */

import path from 'node:path';
import fs   from 'node:fs';
import crypto from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';

// ── Environment loading ────────────────────────────────────────────────────

const ENV_PATH = path.resolve(import.meta.dirname ?? __dirname, '../.env');

function loadEnv(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(
      `integration/.env not found. Run integration/bootstrap-integration.sh first, ` +
      `or use: npm run test:integration`
    );
  }
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split('\n');
  const env: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return env;
}

export const ENV = loadEnv();

export function env(key: string): string {
  const v = ENV[key];
  if (v === undefined) throw new Error(`Missing integration env var: ${key}`);
  return v;
}

// ── Typed accessors ────────────────────────────────────────────────────────

export const rpcUrl          = () => env('STELLAR_RPC_URL');
export const networkPhrase   = () => env('STELLAR_NETWORK_PASSPHRASE');
export const factoryId       = () => env('FACTORY_CONTRACT_ID');
export const ed25519Id       = () => env('ED25519_VERIFIER_ID');
export const webauthnId      = () => env('WEBAUTHN_VERIFIER_ID');
export const thresholdPolicy = () => env('THRESHOLD_POLICY_ID');
export const feeForwarderId  = () => env('FEE_FORWARDER_ID');
export const databaseUrl     = () => env('DATABASE_URL');
export const redisUrl        = () => env('REDIS_URL');

// ── Crypto helpers ─────────────────────────────────────────────────────────

/** SHA-256 hash of a string — the standard hook-hasp auth digest input in tests. */
export function sha256(input: string): Buffer {
  return crypto.createHash('sha256').update(input, 'utf8').digest();
}

/** Sign a 32-byte digest with an Ed25519 keypair, return base64. */
export function signDigest(kp: Keypair, digest: Buffer): string {
  return kp.sign(digest).toString('base64');
}

/** Create a fresh random keypair. */
export const freshKey = () => Keypair.random();

// ── HTTP helpers ───────────────────────────────────────────────────────────

/** POST a JSON-RPC request to the Soroban RPC endpoint. */
export async function rpcCall(method: string, params: unknown = {}): Promise<unknown> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const res  = await fetch(rpcUrl(), {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (!res.ok) throw new Error(`RPC HTTP error: ${res.status}`);
  const json = await res.json() as { result?: unknown; error?: { code: number; message: string } };
  if (json.error) throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
  return json.result;
}

/** GET a REST endpoint (Horizon / event indexer). */
export async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: GET ${url}`);
  return res.json();
}

// ── Polling helper ─────────────────────────────────────────────────────────

/**
 * Poll an async predicate up to `maxMs` milliseconds, checking every `intervalMs`.
 * Throws if the predicate never returns truthy within the timeout.
 */
export async function waitFor(
  predicate: () => Promise<boolean>,
  { maxMs = 30_000, intervalMs = 500, label = 'condition' } = {},
): Promise<void> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

// ── Multisig aggregation (mirrors client/test/multisig-workflow.test.ts) ──

export interface SignaturePacket {
  signerPublicKey: string;
  signatureBase64: string;
}

export function aggregateSignatures(
  digest:   Buffer,
  packets:  SignaturePacket[],
  threshold: number,
): { approved: boolean; validSigners: string[] } {
  const valid = new Set<string>();
  for (const pkt of packets) {
    const kp  = Keypair.fromPublicKey(pkt.signerPublicKey);
    const sig = Buffer.from(pkt.signatureBase64, 'base64');
    if (kp.verify(digest, sig)) valid.add(pkt.signerPublicKey);
  }
  return { approved: valid.size >= threshold, validSigners: [...valid] };
}
