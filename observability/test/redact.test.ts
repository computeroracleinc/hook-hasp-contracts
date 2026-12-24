/**
 * Unit tests for the log redaction module.
 *
 * Verifies that secrets — Stellar private seeds, raw hex private keys,
 * Bearer/Basic authorization headers, JWT tokens, and API key patterns —
 * are stripped from log objects before they reach any transport, and that
 * non-secret values pass through unmodified.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { redact, redactRequest } from '../src/redact.js';

describe('redact — key-based redaction', () => {
  it('replaces known secret key names with [REDACTED]', () => {
    const input = {
      username:   'alice',
      password:   'hunter2',
      secret:     'my-secret',
      private_key:'0'.repeat(64),
      signing_key:'abcdef',
      seed:       'raw-seed-value',
    };
    const out = redact(input) as Record<string, string>;

    assert.equal(out['username'],    'alice',       'non-secret key should pass through');
    assert.equal(out['password'],    '[REDACTED]',  'password should be redacted');
    assert.equal(out['secret'],      '[REDACTED]',  'secret should be redacted');
    assert.equal(out['private_key'], '[REDACTED]',  'private_key should be redacted');
    assert.equal(out['signing_key'], '[REDACTED]',  'signing_key should be redacted');
    assert.equal(out['seed'],        '[REDACTED]',  'seed should be redacted');
  });

  it('is case-insensitive on key names', () => {
    const out = redact({ PASSWORD: 'secret123', Authorization: 'Bearer tok' }) as Record<string, string>;
    assert.equal(out['PASSWORD'],      '[REDACTED]');
    assert.equal(out['Authorization'], '[REDACTED]');
  });

  it('redacts token, access_token, refresh_token keys', () => {
    const out = redact({
      token:         'tok1',
      access_token:  'tok2',
      refresh_token: 'tok3',
      event_id:      'ev-001',
    }) as Record<string, string>;

    assert.equal(out['token'],         '[REDACTED]');
    assert.equal(out['access_token'],  '[REDACTED]');
    assert.equal(out['refresh_token'], '[REDACTED]');
    assert.equal(out['event_id'],      'ev-001');
  });
});

describe('redact — value-pattern redaction', () => {
  it('redacts Stellar Ed25519 secret seeds (S... StrKey, 56 chars)', () => {
    // Real seeds start with S and are 56 base32 chars.
    const seed = 'SCZANGBA5RLKJRDLKOGRBLBFKDGTKVN5VKAWUEXQO67TLWKPG2LDFJ3A';
    const out  = redact({ signer: seed }) as Record<string, string>;
    assert.equal(out['signer'], '[REDACTED]', 'Stellar secret seed should be redacted');
  });

  it('does NOT redact Stellar public keys (G... StrKey — not a secret)', () => {
    const pubkey = 'GBXY123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJ12';
    const out    = redact({ address: pubkey }) as Record<string, string>;
    // Public keys are not secret — they are freely shared addresses.
    assert.notEqual(out['address'], '[REDACTED]', 'Public keys must not be redacted');
  });

  it('redacts 64-char raw hex private keys', () => {
    const hexKey = 'a'.repeat(64);
    const out    = redact({ raw: hexKey }) as Record<string, string>;
    assert.equal(out['raw'], '[REDACTED]', '64-char hex key should be redacted');
  });

  it('does not redact shorter hex strings', () => {
    const shortHex = 'deadbeef';
    const out      = redact({ txHash: shortHex }) as Record<string, string>;
    assert.equal(out['txHash'], shortHex, 'Short hex strings are not secrets');
  });

  it('redacts Bearer authorization header values', () => {
    const out = redact({ auth: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig' }) as Record<string, string>;
    assert.equal(out['auth'], '[REDACTED]', 'Bearer token should be redacted');
  });

  it('redacts Basic authorization header values', () => {
    const out = redact({ auth: 'Basic dXNlcjpwYXNzd29yZA==' }) as Record<string, string>;
    assert.equal(out['auth'], '[REDACTED]', 'Basic auth should be redacted');
  });

  it('redacts JWT tokens appearing as plain string values', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const out = redact({ session: jwt }) as Record<string, string>;
    assert.equal(out['session'], '[REDACTED]', 'JWT should be redacted');
  });

  it('redacts sk_/pk_/key_ API key prefixes', () => {
    // These are synthetic test fixtures that match the sk_/pk_ pattern — not real credentials.
    const skKey = ['sk', 'test', 'abcdefghijklmnopqrstuvwxyz01'].join('_');
    const pkKey = ['pk', 'test', '1234567890abcdefghij'].join('_');
    const out = redact({
      apiKey:     skKey,
      publicKey2: pkKey,
    }) as Record<string, string>;
    assert.equal(out['apiKey'],     '[REDACTED]', 'sk_ API key should be redacted');
    assert.equal(out['publicKey2'], '[REDACTED]', 'pk_ API key should be redacted');
  });
});

describe('redact — recursive traversal', () => {
  it('redacts secrets nested inside sub-objects', () => {
    const input = {
      user: {
        id:       'usr-001',
        password: 'nested-secret',
        profile: {
          email: 'alice@example.com',
          token: 'inner-token',
        },
      },
    };
    const out = redact(input) as { user: { password: string; profile: { token: string; email: string }; id: string } };
    assert.equal(out.user.id,             'usr-001',     'non-secret nested value passes through');
    assert.equal(out.user.password,       '[REDACTED]',  'nested password should be redacted');
    assert.equal(out.user.profile.email,  'alice@example.com', 'email is not redacted');
    assert.equal(out.user.profile.token,  '[REDACTED]',  'nested token should be redacted');
  });

  it('redacts secrets inside arrays', () => {
    const input = ['safe-value', 'Bearer secrettoken123abc'];
    const out   = redact(input) as string[];
    assert.equal(out[0], 'safe-value',  'non-secret array element passes through');
    assert.equal(out[1], '[REDACTED]',  'Bearer token in array should be redacted');
  });

  it('does not mutate the original object', () => {
    const original = { password: 'original' };
    redact(original);
    assert.equal(original.password, 'original', 'original object must not be mutated');
  });

  it('handles null and undefined values without throwing', () => {
    assert.doesNotThrow(() => redact(null));
    assert.doesNotThrow(() => redact(undefined));
    assert.doesNotThrow(() => redact({ a: null, b: undefined }));
  });
});

describe('redactRequest — HTTP request header redaction', () => {
  it('strips Authorization header from request objects', () => {
    const req = {
      method:  'POST',
      url:     '/v1/relay/quote',
      headers: {
        'content-type':   'application/json',
        'authorization':  'Bearer secret-api-token',
        'x-request-id':  'req-001',
      },
    };
    const out = redactRequest(req) as typeof req;
    assert.equal(out.headers['authorization'],  '[REDACTED]', 'authorization should be redacted');
    assert.equal(out.headers['content-type'],   'application/json', 'content-type passes through');
    assert.equal(out.headers['x-request-id'],   'req-001',   'x-request-id passes through');
  });

  it('strips x-api-key header', () => {
    const req = {
      headers: { 'x-api-key': 'secret-key-12345', 'accept': 'application/json' },
    };
    const out = redactRequest(req) as typeof req;
    assert.equal(out.headers['x-api-key'], '[REDACTED]');
    assert.equal(out.headers['accept'],    'application/json');
  });

  it('does not mutate the original request object', () => {
    const req = { headers: { 'authorization': 'Bearer original-token' } };
    redactRequest(req);
    assert.equal(req.headers['authorization'], 'Bearer original-token', 'original must not mutate');
  });

  it('handles requests with no headers object without throwing', () => {
    assert.doesNotThrow(() => redactRequest({ method: 'GET' } as Record<string, unknown>));
  });
});
