/**
 * Deterministic Soroban RPC stub.
 *
 * Returns hard-coded but structurally valid JSON-RPC 2.0 responses for the
 * subset of Soroban RPC methods used by the integration tests. Activated by
 * running docker compose --profile stub up, or by setting USE_STUB_RPC=true
 * and pointing STELLAR_RPC_URL at port 18080.
 *
 * Adding a new stubbed method: push an entry into RESPONSES below.
 */

'use strict';

const http = require('http');

const PORT = 8080;

// Hardcoded contract IDs returned by stub deploys.
const STUB_FACTORY_ID     = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
const STUB_ACCOUNT_ID     = 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBSC4';
const STUB_ED25519_ID     = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCSC4';
const STUB_WASM_HASH      = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** Map of JSON-RPC method → response factory. */
const RESPONSES = {
  getHealth: () => ({ status: 'healthy' }),

  getNetwork: () => ({
    friendbotUrl: 'http://localhost:8080/friendbot',
    passphrase:   'Hook-Hasp Integration Test Network ; September 2024',
    protocolVersion: 23,
  }),

  simulateTransaction: (_params) => ({
    cost:   { cpuInsns: '100000', memBytes: '10000' },
    results: [{ auth: [], xdr: 'AAAAAQAAAAAAAAAB' }],
    latestLedger: 42,
  }),

  sendTransaction: (_params) => ({
    hash:   'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    status: 'PENDING',
    latestLedger: 42,
    latestLedgerCloseTime: String(Math.floor(Date.now() / 1000)),
  }),

  getTransaction: (_params) => ({
    status: 'SUCCESS',
    latestLedger: 43,
    latestLedgerCloseTime: String(Math.floor(Date.now() / 1000)),
    ledger: 43,
    createdAt: String(Math.floor(Date.now() / 1000)),
    applicationOrder: 1,
    envelopeXdr: 'AAAAAQAAAAAAAAAB',
    resultXdr:   'AAAAAAAAAAAAAAAA',
    resultMetaXdr: 'AAAAAAAAAAAAAAAA',
  }),

  getLedgerEntries: (_params) => ({
    entries: [],
    latestLedger: 43,
  }),

  uploadContractWasm: (_params) => ({
    hash: STUB_WASM_HASH,
  }),

  createContractV2: (params) => {
    // Return a stable fake contract ID per function/salt combination.
    const fnName = params?.contractArgs?.functionName ?? 'unknown';
    const ids = {
      'initialize_factory': STUB_FACTORY_ID,
      'create_account':     STUB_ACCOUNT_ID,
      'default':            STUB_ED25519_ID,
    };
    return { contractId: ids[fnName] ?? ids['default'] };
  },
};

function handleRpc(body, res) {
  let req;
  try {
    req = JSON.parse(body);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'invalid json' }));
    return;
  }

  const isBatch = Array.isArray(req);
  const requests = isBatch ? req : [req];

  const responses = requests.map((r) => {
    const handler = RESPONSES[r.method];
    if (!handler) {
      return {
        jsonrpc: '2.0',
        id: r.id,
        error: { code: -32601, message: `Method not found: ${r.method}` },
      };
    }
    return {
      jsonrpc: '2.0',
      id: r.id,
      result: handler(r.params),
    };
  });

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(isBatch ? responses : responses[0]));
}

const server = http.createServer((req, res) => {
  // Health check endpoint.
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'healthy' }));
    return;
  }

  // Friendbot stub — returns a minimal funded-account response.
  if (req.method === 'GET' && req.url?.startsWith('/friendbot')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ funded: true }));
    return;
  }

  // JSON-RPC endpoint.
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end',  () => handleRpc(body, res));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

server.listen(PORT, () => {
  console.log(`[rpc-stub] Listening on :${PORT}`);
});
