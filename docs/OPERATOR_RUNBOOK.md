# Hook-Hasp Operator Runbook

**Latch Relayer · Soroban Event Indexer · TTL Keeper**

> Issue #315 — Deployment, Day-2 Operations, and Incident Response.

This runbook is the single reference for teams self-hosting the three
off-chain Hook-Hasp services. Every incident section contains a numbered,
copy-pasteable checklist so on-call engineers can triage without needing
internal context. Cross-references to relevant scripts and companion docs
are provided inline.

---

## Table of Contents

1. [Service Overview](#1-service-overview)
2. [Infrastructure Sizing](#2-infrastructure-sizing)
3. [Environment Variable Reference](#3-environment-variable-reference)
4. [Initial Deployment](#4-initial-deployment)
5. [Day-2 Operations](#5-day-2-operations)
   - 5.1 [Rotating Executor Accounts and Permit Signers](#51-rotating-executor-accounts-and-permit-signers)
   - 5.2 [Enabling and Disabling Fee Tokens](#52-enabling-and-disabling-fee-tokens)
   - 5.3 [Running `sweep_tokens` Safely](#53-running-sweep_tokens-safely)
   - 5.4 [Backfilling the Event Indexer](#54-backfilling-the-event-indexer)
6. [Security Role Separation](#6-security-role-separation)
7. [Alert Response Checklists](#7-alert-response-checklists)
   - 7.1 [`CircuitBreakerTripped`](#71-circuitbreakertripped)
   - 7.2 [`ExecutorXLMLow`](#72-executorxlmlow)
   - 7.3 [`IndexerLagHigh`](#73-indexerlaghigh)
   - 7.4 [`SingletonTTLCritical`](#74-singletonttlcritical)
   - 7.5 [`RpcUpstreamDown`](#75-rpcupstreamdown)

---

## 1. Service Overview

| Service | Binary / Image | Purpose |
|---|---|---|
| **Latch Relayer** | `latch-relayer` | Submits sponsored Soroban transactions on behalf of users. Consumes permit-signed operations, pays fees from the treasury, and enforces the circuit-breaker. |
| **Soroban Event Indexer** | `event-indexer` | Streams contract events from the RPC node and writes them to PostgreSQL for downstream API and analytics consumers. |
| **TTL Keeper** | `scripts/keepalive_singletons.sh` | Cron-scheduled process that extends the TTL of deployed contract instances and WASM code before they expire. |

All three services are stateless except for PostgreSQL. The relayer and
indexer communicate with Stellar/Soroban over JSON-RPC; the TTL Keeper uses
the `stellar` CLI.

---

## 2. Infrastructure Sizing

### 2.1 Latch Relayer

| Resource | Testnet (dev) | Mainnet (production) |
|---|---|---|
| CPU | 0.5 vCPU | 2 vCPU |
| RAM | 256 MiB | 1 GiB |
| Network | Outbound-only to Soroban RPC | Outbound-only to Soroban RPC |
| Persistent storage | None | None |
| Recommended replicas | 1 | ≥ 2 behind a load balancer |

### 2.2 Soroban Event Indexer

| Resource | Testnet | Mainnet |
|---|---|---|
| CPU | 0.5 vCPU | 2 vCPU |
| RAM | 512 MiB | 2 GiB |
| PostgreSQL storage (initial) | 1 GiB | 20 GiB |
| PostgreSQL storage growth (est.) | ~50 MiB/month | ~2 GiB/month |
| Recommended PostgreSQL version | 15+ | 15+ with connection pooling (PgBouncer) |

> **Sizing note:** Mainnet event volume depends on transaction throughput.
> Re-evaluate storage every 90 days. Enable autovacuum and monitor
> `pg_database_size()` via your existing observability stack.

### 2.3 TTL Keeper

The keeper runs as a cron job (or GitHub Actions scheduled workflow) and
consumes no persistent resources of its own. The only requirement is a funded
Stellar account (`STELLAR_SECRET_KEY`) with enough XLM to pay TTL-extension
transaction fees (~0.001 XLM per contract per run).

---

## 3. Environment Variable Reference

### 3.1 Latch Relayer

| Variable | Required | Default | Description |
|---|---|---|---|
| `STELLAR_RPC_URL` | ✓ | — | Soroban JSON-RPC endpoint (e.g. `https://soroban-mainnet.stellar.org`) |
| `STELLAR_NETWORK_PASSPHRASE` | ✓ | — | Full network passphrase string |
| `FEE_FORWARDER_CONTRACT_ID` | ✓ | — | Deployed `fee-forwarder` contract address (`C…`) |
| `EXECUTOR_SECRET_KEY` | ✓ | — | Secret key of the executor account that pays fees. Keep in a secrets manager. |
| `CIRCUIT_BREAKER_MAX_FAILURES` | | `5` | Consecutive submission failures before the circuit trips |
| `CIRCUIT_BREAKER_RESET_WINDOW_S` | | `60` | Seconds before the circuit resets to half-open |
| `MAX_FEE_STROOPS` | | `1000000` | Maximum fee (in stroops) the relayer will attach to any transaction |
| `SLACK_WEBHOOK` | | — | Slack incoming-webhook URL for treasury alerts |
| `PAGERDUTY_KEY` | | — | PagerDuty Events API v2 routing key |

### 3.2 Soroban Event Indexer

| Variable | Required | Default | Description |
|---|---|---|---|
| `STELLAR_RPC_URL` | ✓ | — | Soroban JSON-RPC endpoint |
| `DATABASE_URL` | ✓ | — | PostgreSQL connection string (`postgres://user:pass@host:5432/dbname`) |
| `START_LEDGER` | | `latest` | Ledger sequence to begin streaming from. Set to a specific sequence for backfill. |
| `BATCH_SIZE` | | `200` | Events fetched per `getEvents` RPC call |
| `INDEX_CONTRACT_IDS` | | (all) | Comma-separated list of contract IDs to index. Empty = index all. |
| `PROMETHEUS_PORT` | | `9090` | Port on which Prometheus metrics are exposed |

### 3.3 TTL Keeper (`keepalive_singletons.sh`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `STELLAR_SECRET_KEY` | ✓ | — | Funded signer account secret key |
| `STELLAR_NETWORK` | | `testnet` | `testnet` or `mainnet` |
| `STELLAR_SOURCE_ACCOUNT` | | `singleton-ttl-keepalive` | Local alias for the keeper key in the stellar CLI keystore |
| `STELLAR_LEDGERS_TO_EXTEND` | | `518400` | Number of ledgers to extend TTL by (~30 days at 5 s/ledger) |
| `STELLAR_TTL_TARGETS_FILE` | | `deployments/ttl-targets.json` | JSON file listing `contract_ids` and `wasm_hashes` to extend |

---

## 4. Initial Deployment

### 4.1 Latch Relayer

```bash
# 1. Export required secrets (or inject via your orchestrator's secret store)
export STELLAR_RPC_URL="https://soroban-mainnet.stellar.org"
export STELLAR_NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
export FEE_FORWARDER_CONTRACT_ID="C..."
export EXECUTOR_SECRET_KEY="S..."

# 2. Run the relayer (Docker example)
docker run --rm \
  -e STELLAR_RPC_URL \
  -e STELLAR_NETWORK_PASSPHRASE \
  -e FEE_FORWARDER_CONTRACT_ID \
  -e EXECUTOR_SECRET_KEY \
  -p 9090:9090 \
  ghcr.io/computeroracleinc/latch-relayer:latest

# 3. Verify health (relayer exposes /health on port 8080 by default)
curl -sf http://localhost:8080/health | jq .
```

### 4.2 Soroban Event Indexer

```bash
# 1. Apply database migrations
DATABASE_URL="postgres://..." event-indexer migrate

# 2. Start the indexer
docker run --rm \
  -e STELLAR_RPC_URL="https://soroban-mainnet.stellar.org" \
  -e DATABASE_URL="postgres://..." \
  -e START_LEDGER="latest" \
  -p 9090:9090 \
  ghcr.io/computeroracleinc/event-indexer:latest
```

### 4.3 TTL Keeper

```bash
# Schedule with cron (every 6 hours)
0 */6 * * * STELLAR_SECRET_KEY=S... \
  STELLAR_NETWORK=mainnet \
  /opt/hook-hasp/scripts/keepalive_singletons.sh >> /var/log/keepalive.log 2>&1
```

> **Reference:** `scripts/keepalive_singletons.sh` reads
> `deployments/ttl-targets.json` for the list of contracts and WASM hashes
> to extend. Update this file when deploying new contract versions.

---

## 5. Day-2 Operations

### 5.1 Rotating Executor Accounts and Permit Signers

The `fee-forwarder` maintains three privileged roles (see [Section 6](#6-security-role-separation) for details). Rotation procedure:

**Rotate the executor account:**

1. Generate a new Stellar keypair:
   ```bash
   stellar keys generate new-executor --network mainnet
   stellar keys address new-executor
   ```
2. Fund the new account with at least 10 XLM:
   ```bash
   # Fund via existing executor or treasury
   stellar payment --amount 10 --asset XLM \
     --source old-executor --destination <NEW_PUBLIC_KEY> --network mainnet
   ```
3. Call `add_executor` on the `fee-forwarder` contract (requires `manager` signature):
   ```bash
   stellar contract invoke \
     --id "$FEE_FORWARDER_CONTRACT_ID" \
     --source manager-account \
     --network mainnet \
     -- add_executor --executor <NEW_PUBLIC_KEY>
   ```
4. Update `EXECUTOR_SECRET_KEY` in your secrets manager / environment.
5. Restart the relayer service to pick up the new key.
6. Call `remove_executor` to decommission the old account:
   ```bash
   stellar contract invoke \
     --id "$FEE_FORWARDER_CONTRACT_ID" \
     --source manager-account \
     --network mainnet \
     -- remove_executor --executor <OLD_PUBLIC_KEY>
   ```
7. Drain and close the old account:
   ```bash
   stellar account merge \
     --source old-executor \
     --into <TREASURY_ADDRESS> \
     --network mainnet
   ```

**Rotate a permit signer:**

Permit signers are off-chain keys whose signatures authorise specific
sponsored operations. To rotate:

1. Generate a new keypair and distribute it to the signing service.
2. Update the signer allow-list in the relayer configuration.
3. Revoke the old signer key from the allow-list and redeploy the relayer.

---

### 5.2 Enabling and Disabling Fee Tokens

The `fee-forwarder` maintains a whitelist of accepted fee tokens (e.g. USDC,
native XLM). Only the `manager` role can modify this list.

**Enable a new fee token:**

```bash
stellar contract invoke \
  --id "$FEE_FORWARDER_CONTRACT_ID" \
  --source manager-account \
  --network mainnet \
  -- enable_fee_token --token <TOKEN_CONTRACT_ID>
```

**Disable a fee token:**

```bash
stellar contract invoke \
  --id "$FEE_FORWARDER_CONTRACT_ID" \
  --source manager-account \
  --network mainnet \
  -- disable_fee_token --token <TOKEN_CONTRACT_ID>
```

> **Note:** Disabling a token that users are actively paying with will cause
> their transactions to fail. Coordinate with the application team before
> disabling a token in production.

---

### 5.3 Running `sweep_tokens` Safely

`sweep_tokens` transfers accumulated fee-token balances from the
`fee-forwarder` contract to the treasury address. It requires the `manager`
role.

**Pre-flight checklist:**

- [ ] Verify the treasury address is funded and correct:
  ```bash
  ./scripts/fee_forwarder_treasury_alert.sh \
    --treasury "$TREASURY_ADDRESS" \
    --network mainnet \
    --dry-run
  ```
- [ ] Check that no pending relayer transactions are in-flight (pause the
  relayer first if sweeping during active load).
- [ ] Confirm the token contract IDs to sweep.

**Execute the sweep:**

```bash
stellar contract invoke \
  --id "$FEE_FORWARDER_CONTRACT_ID" \
  --source manager-account \
  --network mainnet \
  -- sweep_tokens \
    --token <TOKEN_CONTRACT_ID> \
    --to "$TREASURY_ADDRESS"
```

**Post-sweep verification:**

```bash
# Confirm treasury balance increased
./scripts/fee_forwarder_treasury_alert.sh \
  --treasury "$TREASURY_ADDRESS" \
  --network mainnet \
  --threshold 0
```

---

### 5.4 Backfilling the Event Indexer

After extended downtime or a schema upgrade, the indexer must reprocess
missed ledgers.

**Steps:**

1. Identify the last successfully indexed ledger:
   ```sql
   SELECT MAX(ledger_sequence) FROM events;
   ```
2. Stop the running indexer instance to avoid duplicate-write conflicts.
3. Restart with `START_LEDGER` set to the gap start:
   ```bash
   docker run --rm \
     -e STELLAR_RPC_URL="https://soroban-mainnet.stellar.org" \
     -e DATABASE_URL="postgres://..." \
     -e START_LEDGER="<LAST_INDEXED + 1>" \
     ghcr.io/computeroracleinc/event-indexer:latest
   ```
4. Monitor `IndexerLagHigh` alert (see [Section 7.3](#73-indexerlaghigh)) until
   lag returns to < 50 ledgers.
5. Restart the indexer in normal `latest` mode.

> **Reference:** See `docs/ARCHIVE_RESTORATION.md` for restoring archived
> contract state entries that the indexer may reference during backfill.

---

## 6. Security Role Separation

The `fee-forwarder` contract (`fee-forwarder/src/lib.rs`) enforces three
distinct privilege tiers. No single key should hold more than one role in
production.

| Role | Capabilities | Recommended Key Management |
|---|---|---|
| **admin** | Upgrade contract WASM; replace manager; emergency pause | Hardware wallet or multi-sig; never stored in hot infrastructure |
| **manager** | Add/remove executors; enable/disable fee tokens; execute `sweep_tokens`; update fee caps | Secrets manager (e.g. AWS Secrets Manager, HashiCorp Vault); rotated quarterly |
| **executor** | Submit individual sponsored transactions within the limits set by manager | Automated service account; rotated monthly or on any suspected compromise |

**Separation requirements:**

- The relayer service only needs access to the `executor` key.
- Sweep and token-list operations must originate from a separate `manager`
  key stored independently of the relayer.
- The `admin` key must never be on a machine that runs the relayer.

---

## 7. Alert Response Checklists

### 7.1 `CircuitBreakerTripped`

**Meaning:** The relayer has seen ≥ `CIRCUIT_BREAKER_MAX_FAILURES` consecutive
submission failures and has stopped accepting new transactions.

**Triage & Remediation:**

1. Check the relayer logs for the most recent error:
   ```bash
   docker logs latch-relayer --tail 100 | grep "ERROR\|circuit"
   ```
2. Determine the failure category:
   - **`tx_bad_seq`** → Executor account sequence out of sync. Wait for
     in-flight transactions to settle, then restart the relayer.
   - **`op_underfunded` / `tx_insufficient_fee`** → Treasury balance low.
     Proceed to Step 3 and 4.
   - **RPC error** → Upstream outage. Proceed to
     [Section 7.5](#75-rpcupstreamdown).
3. Check executor XLM balance:
   ```bash
   ./scripts/fee_forwarder_treasury_alert.sh \
     --treasury "$EXECUTOR_ADDRESS" \
     --network mainnet \
     --threshold 100000000
   ```
4. If balance is low, replenish from the treasury and confirm balance:
   ```bash
   stellar payment --amount 50 --asset XLM \
     --source treasury --destination "$EXECUTOR_ADDRESS" \
     --network mainnet
   ./scripts/fee_forwarder_treasury_alert.sh \
     --treasury "$EXECUTOR_ADDRESS" --threshold 0
   ```
5. Reset the circuit breaker by restarting the relayer service:
   ```bash
   docker restart latch-relayer
   ```
6. Monitor for 5 minutes; confirm `CircuitBreakerTripped` alert clears.

---

### 7.2 `ExecutorXLMLow`

**Meaning:** The executor account's XLM balance has dropped below the
configured alert threshold (default: 5 XLM / 50 000 000 stroops).

**Script:** `scripts/fee_forwarder_treasury_alert.sh`

**Triage & Remediation:**

1. Check current balance:
   ```bash
   ./scripts/fee_forwarder_treasury_alert.sh \
     --treasury "$EXECUTOR_ADDRESS" \
     --network mainnet \
     --threshold 50000000
   ```
2. If balance is below threshold, top up immediately:
   ```bash
   stellar payment \
     --amount 100 \
     --asset XLM \
     --source treasury-account \
     --destination "$EXECUTOR_ADDRESS" \
     --network mainnet
   ```
3. Verify the replenishment landed:
   ```bash
   ./scripts/fee_forwarder_treasury_alert.sh \
     --treasury "$EXECUTOR_ADDRESS" \
     --network mainnet \
     --threshold 0
   ```
4. If the depletion rate is higher than expected, review transaction volume
   and consider increasing `MAX_FEE_STROOPS` or the replenishment cadence.
5. Set up automated replenishment: add this script to a cron job:
   ```bash
   */15 * * * * ./scripts/fee_forwarder_treasury_alert.sh \
     --treasury "$EXECUTOR_ADDRESS" \
     --network mainnet \
     --threshold 50000000 \
     --pagerduty-key "$PAGERDUTY_KEY"
   ```

---

### 7.3 `IndexerLagHigh`

**Meaning:** The Event Indexer's most-recently-indexed ledger is more than 50
ledgers behind the network's latest ledger.

**Triage & Remediation:**

1. Check the indexer lag metric:
   ```bash
   curl -s http://localhost:9090/metrics \
     | grep indexer_lag_ledgers
   ```
2. Check indexer logs for the error:
   ```bash
   docker logs event-indexer --tail 200 | grep "ERROR\|lag"
   ```
3. If the indexer is restarting repeatedly:
   - Look for `DATABASE_URL` misconfiguration or PostgreSQL connection
     exhaustion.
   - Run: `psql "$DATABASE_URL" -c "SELECT count(*) FROM pg_stat_activity;"`
4. If the indexer is running but lagging due to high event volume:
   - Increase `BATCH_SIZE` (try `500`) and restart.
5. If the indexer was down and missed ledgers, follow the backfill procedure
   in [Section 5.4](#54-backfilling-the-event-indexer).
6. Monitor until lag drops below 10 ledgers; alert should auto-resolve.

---

### 7.4 `SingletonTTLCritical`

**Meaning:** The TTL Keeper has detected that one or more contract instances
or WASM bytecode entries are within 24 hours of expiry (< ~17 280 ledgers
remaining).

**Script:** `scripts/keepalive_singletons.sh`

**Triage & Remediation:**

1. Run the keeper manually to extend TTLs immediately:
   ```bash
   STELLAR_SECRET_KEY="$KEEPER_KEY" \
   STELLAR_NETWORK=mainnet \
   STELLAR_LEDGERS_TO_EXTEND=518400 \
   ./scripts/keepalive_singletons.sh
   ```
2. Verify that the keeper succeeded (zero non-zero exit):
   ```bash
   echo "Exit code: $?"
   ```
3. If the keeper fails with `Invalid Stellar contract ID` or
   `TTL target file is missing`:
   - Check that `deployments/ttl-targets.json` exists and is valid JSON.
   - Run: `jq . deployments/ttl-targets.json`
4. If the keeper fails with a network error, check RPC availability
   (see [Section 7.5](#75-rpcupstreamdown)).
5. Confirm the extended TTL via Stellar CLI:
   ```bash
   stellar contract info --id <CONTRACT_ID> --network mainnet \
     | jq .live_until_ledger_seq
   ```
6. For archive restoration when a contract has already expired, follow
   `docs/ARCHIVE_RESTORATION.md`.
7. Increase the keeper cron frequency from every 6 hours to every hour
   as a temporary mitigation until root cause is resolved.

---

### 7.5 `RpcUpstreamDown`

**Meaning:** The relayer or indexer cannot reach the configured Soroban
JSON-RPC endpoint. All transaction submissions and event streaming will fail.

**Triage & Remediation:**

1. Check RPC connectivity from the host:
   ```bash
   curl -sf --max-time 10 \
     -H "Content-Type: application/json" \
     -d '{"jsonrpc":"2.0","id":1,"method":"getHealth","params":{}}' \
     "$STELLAR_RPC_URL" | jq .
   ```
2. If the endpoint returns an error or times out:
   - Check the [Stellar network status page](https://dashboard.stellar.org).
   - Switch to a backup RPC endpoint:
     ```bash
     # Testnet backup
     export STELLAR_RPC_URL="https://rpc-futurenet.stellar.org"
     # Mainnet backup (community node or self-hosted)
     export STELLAR_RPC_URL="https://your-backup-rpc.example.com"
     ```
   - Restart the relayer and indexer with the backup URL.
3. If the primary RPC recovers, switch back and restart services.
4. If the outage exceeds 30 minutes, consider activating the circuit breaker
   manually to surface the issue upstream:
   ```bash
   # Signal the relayer to stop accepting new requests
   kill -USR1 $(pgrep latch-relayer)
   ```
5. File an incident report documenting:
   - Duration of outage
   - Ledger range missed by the indexer (for backfill planning)
   - Any transactions that require re-submission

---

*Cross-references:*
- `scripts/fee_forwarder_treasury_alert.sh` — treasury balance monitoring
- `scripts/keepalive_singletons.sh` — TTL extension automation
- `docs/ARCHIVE_RESTORATION.md` — restoring archived contract state
- `fee-forwarder/src/lib.rs` — role definitions and fee-forwarding logic
