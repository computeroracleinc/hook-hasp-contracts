-- Hook-Hasp integration test database schema.
-- Applied automatically by postgres container on first start.

CREATE SCHEMA IF NOT EXISTS hasp;

-- Accounts indexed by the event indexer.
CREATE TABLE IF NOT EXISTS hasp.accounts (
    id              SERIAL PRIMARY KEY,
    contract_id     TEXT NOT NULL UNIQUE,
    factory_id      TEXT NOT NULL,
    network         TEXT NOT NULL DEFAULT 'local',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    signer_count    INT  NOT NULL DEFAULT 1,
    threshold       INT  NOT NULL DEFAULT 1,
    raw_meta        JSONB
);

CREATE INDEX IF NOT EXISTS idx_accounts_factory   ON hasp.accounts (factory_id);
CREATE INDEX IF NOT EXISTS idx_accounts_network   ON hasp.accounts (network);

-- Multisig proposals.
CREATE TABLE IF NOT EXISTS hasp.proposals (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id      TEXT NOT NULL REFERENCES hasp.accounts(contract_id) ON DELETE CASCADE,
    payload_hash    BYTEA NOT NULL,
    threshold       INT  NOT NULL,
    collected       INT  NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','rejected','executed')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    executed_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_proposals_account  ON hasp.proposals (account_id);
CREATE INDEX IF NOT EXISTS idx_proposals_status   ON hasp.proposals (status);

-- Individual co-signer submissions.
CREATE TABLE IF NOT EXISTS hasp.signatures (
    id              SERIAL PRIMARY KEY,
    proposal_id     UUID NOT NULL REFERENCES hasp.proposals(id) ON DELETE CASCADE,
    signer_pubkey   TEXT NOT NULL,
    signature_b64   TEXT NOT NULL,
    submitted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (proposal_id, signer_pubkey)
);

-- Gasless relay quotes and forwarding records.
CREATE TABLE IF NOT EXISTS hasp.relay_quotes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id      TEXT NOT NULL,
    fee_token       TEXT NOT NULL,
    fee_amount      NUMERIC NOT NULL,
    target_contract TEXT NOT NULL,
    target_fn       TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'quoted'
                    CHECK (status IN ('quoted','submitted','confirmed','failed')),
    tx_hash         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    confirmed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_quotes_account     ON hasp.relay_quotes (account_id);
CREATE INDEX IF NOT EXISTS idx_quotes_status      ON hasp.relay_quotes (status);

-- Webhook delivery log.
CREATE TABLE IF NOT EXISTS hasp.webhook_deliveries (
    id              SERIAL PRIMARY KEY,
    quote_id        UUID REFERENCES hasp.relay_quotes(id),
    endpoint_url    TEXT NOT NULL,
    payload         JSONB NOT NULL,
    http_status     INT,
    delivered_at    TIMESTAMPTZ,
    attempts        INT NOT NULL DEFAULT 0
);
