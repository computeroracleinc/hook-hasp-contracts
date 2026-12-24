# Hook-Hasp Observability Runbook

## IndexerLagHigh
- **Condition**: `soroban_chain_tip_ledger - soroban_indexer_indexed_ledger > 20` for 3m.
- **Impact**: Stale event streams, delayed WebSocket notifications, and outdated account state.
- **Remediation**:
  1. Check Soroban RPC upstream health and rate limits.
  2. Inspect indexer logs for PostgreSQL lock contention or failed ledger parsing.
  3. Restart the indexer worker if stalled; verify `soroban_indexer_indexed_ledger` catches up.

## ExecutorXLMLow
- **Condition**: `latch_relayer_executor_xlm_balance < 100` for 5m.
- **Impact**: Gasless transaction sponsorship will fail once XLM reaches 0.
- **Remediation**:
  1. Run `scripts/fee_forwarder_treasury_alert.sh` to verify treasury/executor balances.
  2. Top up the executor account with XLM from the operations treasury.

## CircuitBreakerTripped
- **Condition**: `latch_relayer_circuit_breaker_open == 1` for 1m.
- **Impact**: All gasless sponsorships are rejected.
- **Remediation**:
  1. Inspect relayer error logs and recent failed simulations.
  2. Verify upstream RPC and fee-forwarder contract state.
  3. Reset the circuit breaker after root cause is resolved.

## SingletonTTLCritical
- **Condition**: `soroban_contract_ttl_remaining_days{role=~"singleton|factory"} < 14` for 10m.
- **Impact**: Core singleton or factory contract state may be archived, breaking smart account execution.
- **Remediation**:
  1. Run `scripts/keepalive_singletons.sh` against `deployments/ttl-targets.json`.
  2. Verify keeper XLM balance and renewal transaction confirmation.

## RelayerErrorRateSpike
- **Condition**: Sponsorship error rate > 5% over 5m.
- **Impact**: Users experience failed gasless transactions.
- **Remediation**:
  1. Check error breakdown by reason (simulation failure, RPC timeout, insufficient fee).
  2. Inspect Soroban RPC latency and failover metrics in Grafana.
