-- Postgres migration 001 for the Soroban event indexer. Not executed in CI; no DB driver is bundled.
BEGIN;
CREATE TABLE IF NOT EXISTS indexer_checkpoints (name TEXT PRIMARY KEY, ledger_seq BIGINT NOT NULL, cursor TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS accounts (address TEXT PRIMARY KEY, created_ledger BIGINT, wasm_hash TEXT, created_tx_hash TEXT);
CREATE TABLE IF NOT EXISTS account_signers (smart_account TEXT NOT NULL, signer_key_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'signer', ledger_seq BIGINT NOT NULL, PRIMARY KEY (smart_account, signer_key_hash));
CREATE TABLE IF NOT EXISTS context_rules (smart_account TEXT NOT NULL, context_rule_id BIGINT NOT NULL, active BOOLEAN NOT NULL DEFAULT true, ledger_seq BIGINT NOT NULL, PRIMARY KEY (smart_account, context_rule_id));
CREATE TABLE IF NOT EXISTS signer_proposals (id TEXT PRIMARY KEY, smart_account TEXT NOT NULL, status TEXT NOT NULL, ledger_seq BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS sponsored_calls (event_id TEXT PRIMARY KEY, smart_account TEXT, tx_hash TEXT, ledger_seq BIGINT NOT NULL, fee_token TEXT, amount NUMERIC);
CREATE TABLE IF NOT EXISTS satellite_contracts (smart_account TEXT NOT NULL, address TEXT NOT NULL, wasm_hash TEXT, ledger_seq BIGINT NOT NULL, PRIMARY KEY (smart_account, address));
CREATE TABLE IF NOT EXISTS policy_events (event_id TEXT PRIMARY KEY, contract TEXT NOT NULL, event_type TEXT NOT NULL, smart_account TEXT, context_rule_id BIGINT, payload JSONB NOT NULL, tx_hash TEXT, ledger_seq BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS vault_vesting_events (event_id TEXT PRIMARY KEY, contract TEXT NOT NULL, event_type TEXT NOT NULL, token TEXT, owner TEXT, payload JSONB NOT NULL, tx_hash TEXT, ledger_seq BIGINT NOT NULL);
-- Canonical store of every decoded event; the typed tables above are projections of it.
CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY, contract_id TEXT NOT NULL, contract_type TEXT NOT NULL, event_type TEXT NOT NULL, smart_account TEXT, signer_key_hash TEXT, tx_hash TEXT, ledger_seq BIGINT NOT NULL, payload JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS dead_letter_events (event_id TEXT PRIMARY KEY, raw JSONB NOT NULL, reason TEXT NOT NULL, ledger_seq BIGINT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS events_account_ledger ON events (smart_account, ledger_seq DESC);
CREATE INDEX IF NOT EXISTS events_tx ON events (tx_hash);
CREATE INDEX IF NOT EXISTS events_type_ledger ON events (event_type, ledger_seq);
CREATE INDEX IF NOT EXISTS events_signer ON events (signer_key_hash);
CREATE INDEX IF NOT EXISTS account_signers_hash ON account_signers (signer_key_hash);
-- Ingestion per batch: INSERT INTO events ... ON CONFLICT (event_id) DO NOTHING; then UPSERT indexer_checkpoints in the SAME transaction.
COMMIT;
