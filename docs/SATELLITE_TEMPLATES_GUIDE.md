# Satellite Templates Integrator Guide (`timelock-vault` & `vesting-schedule`)

This guide walks integrators through deploying, funding, auditing, and claiming/withdrawing from the two personal satellite contract templates in this repository:

- [`templates/timelock-vault`](../templates/timelock-vault/src/lib.rs) — Single-unlock-ledger vault with `min_amount_out` slippage guard and permissionless `bump_ttl()`.
- [`templates/vesting-schedule`](../templates/vesting-schedule/src/lib.rs) — Linear + optional-cliff SEP-41 token vesting schedule with overflow-safe `mul_div_u128` math and zero-dust completion.

For full protocol specifications, see [`timelock-vault-spec.md`](../templates/timelock-vault/timelock-vault-spec.md) and [`docs/vesting-schedule-spec.md`](vesting-schedule-spec.md).

---

## 1. The `latch-smart-account::deploy_contract` Pattern & Discoverability

Both templates follow the **personal contract** model: each instance is deployed and owned by a user's `latch-smart-account` C-address rather than a shared singleton.

When you deploy a satellite contract through `latch-smart-account::deploy_contract(wasm_hash, salt, constructor_args)`:
1. The smart account authorizes and executes the Soroban `deployer().with_current_contract(salt).deploy_v2(wasm_hash, constructor_args)` call.
2. The smart account emits a `DeployedContract` event containing the deployer address, `wasm_hash`, `salt`, and resulting satellite `contract_id`.
3. Indexers and wallets (such as Hook Hasp Studio) automatically discover all satellite contracts owned by a smart account by filtering `DeployedContract` events and matching `wasm_hash` against known template artifacts (`timelock_vault.wasm` or `vesting_schedule.wasm`).

---

## 2. Worked Ledger-Math Examples

Soroban closes ledgers at **~5 seconds per ledger**:
- **1 day** = $86,400 / 5 = \mathbf{17,280\text{ ledgers}}$ (`DAY_IN_LEDGERS`)
- **1 year (365 days)** = $365 \times 17,280 = \mathbf{6,307,200\text{ ledgers}}$

### Example 1: 4-Year Contributor Token Vesting with 1-Year Cliff

Suppose a contributor is granted **1,000,000 tokens** (7 decimals = `10_000_000_000_000` stroops) starting at `start_ledger = 50_000_000`:
- `total_amount` ($T$) = `10_000_000_000_000`
- `start_ledger` ($L_{\text{start}}$) = `50_000_000`
- `cliff_ledger` ($L_{\text{cliff}}$) = $50,000,000 + 6,307,200 = \mathbf{56,307,200}$ (1 year)
- `end_ledger` ($L_{\text{end}}$) = $50,000,000 + (4 \times 6,307,200) = \mathbf{75,228,800}$ (4 years)
- Total duration ($\Delta L_{\text{total}}$) = $75,228,800 - 50,000,000 = \mathbf{25,228,800\text{ ledgers}}$

`templates/vesting-schedule/src/lib.rs::compute_vested` evaluates:

$$\text{Vested}(L_{\text{curr}}) = \begin{cases} 0 & L_{\text{curr}} < L_{\text{start}} \text{ or } L_{\text{curr}} < L_{\text{cliff}} \\ T & L_{\text{curr}} \ge L_{\text{end}} \\ \left\lfloor \dfrac{T \times (L_{\text{curr}} - L_{\text{start}})}{L_{\text{end}} - L_{\text{start}}} \right\rfloor & \text{otherwise} \end{cases}$$

| Checkpoint | `current_ledger` | Calculation | Exact `compute_vested` Output (stroops) |
|---|---|---|---|
| 1 ledger before cliff | `56,307,199` | `current_ledger < cliff_ledger` | `0` |
| Exact 1-year cliff | `56,307,200` | $\lfloor (10^{13} \times 6,307,200) / 25,228,800 \rfloor$ | `2_500_000_000_000` (250,000 tokens) |
| 1 ledger after cliff (rounding down) | `56,307,201` | $\lfloor (10^{13} \times 6,307,201) / 25,228,800 \rfloor = \lfloor 2,500,000,396,372.399\dots \rfloor$ | `2_500_000_396_372` |
| Completion (zero-dust) | `75,228,800` | `current_ledger >= end_ledger` returns `total_amount` directly | `10_000_000_000_000` (1,000,000 tokens) |

Because `current_ledger >= end_ledger` short-circuits to `total_amount`, any integer-division remainder from earlier claims is swept into the final claim (`total_amount - claimed_amount`), leaving **0 stroops** of dust.

### Example 2: 6-Month Treasury Timelock Vault with `min_amount_out` & `bump_ttl`

Suppose a DAO locks **500,000 USDC** (`5_000_000_000_000` stroops) for **6 months (180 days)** starting at ledger `50_000_000`:
- `unlock_ledger` = $50,000,000 + (180 \times 17,280) = 50,000,000 + 3,110,400 = \mathbf{53,110,400}$
- `EXTEND_AMOUNT` in `timelock-vault` = $120 \times 17,280 = \mathbf{2,073,600\text{ ledgers}}$ (~120 days)

**Why `bump_ttl()` is required:** `Owner` and `UnlockLedger` live in persistent storage and are initialized with a ~120-day TTL. Because `withdraw()` cannot execute until `53,110,400` (day 180), the vault's persistent state would be archived around day 120 unless someone calls `bump_ttl()` (or `deposit()`) at least once before ledger `52,073,600`.

**Slippage guard (`min_amount_out`):** When calling `withdraw(token, to, amount, min_amount_out)`, `amount >= min_amount_out > 0` is enforced (otherwise `VaultError::SlippageExceeded` #5). For a full 500,000 USDC withdrawal, pass `amount = 5000000000000` and `min_amount_out = 5000000000000` (or a lower bound if a fee-on-transfer token is used).

---

## 3. CLI (`stellar contract invoke`) & TypeScript (`@hook-hasp/sdk`) Recipes

### A. `vesting-schedule`

#### Deploy via `latch-smart-account::deploy_contract`
```bash
stellar contract invoke \
  --id <SMART_ACCOUNT_C_ADDR> \
  --source <SIGNER_KEY> \
  --network testnet \
  -- deploy_contract \
  --wasm_hash <VESTING_WASM_HASH> \
  --salt <32_BYTE_HEX_SALT> \
  --constructor_args '[
    {"address": "<BENEFICIARY_SMART_ACCOUNT>"},
    {"address": "<TOKEN_C_ADDR>"},
    {"i128": "10000000000000"},
    {"u32": 50000000},
    {"u32": 56307200},
    {"u32": 75228800}
  ]'
```

#### Fund, Inspect, and Claim
```bash
# 1. Fund the vesting contract with total_amount
stellar contract invoke --id <TOKEN_C_ADDR> --source <TREASURY_KEY> --network testnet \
  -- transfer --from <TREASURY_ADDR> --to <VESTING_C_ADDR> --amount 10000000000000

# 2. Inspect schedule & claimable amount
stellar contract invoke --id <VESTING_C_ADDR> --network testnet -- get_schedule
stellar contract invoke --id <VESTING_C_ADDR> --network testnet -- claimable_amount

# 3. Claim vested tokens (requires beneficiary smart account auth)
stellar contract invoke --id <VESTING_C_ADDR> --source <BENEFICIARY_SIGNER> --network testnet \
  -- claim --to <RECIPIENT_ADDR>
```

#### TypeScript (`@hook-hasp/sdk`)
```ts
import { SmartAccountClient } from '@hook-hasp/sdk';

// 1. Deploy vesting-schedule from the beneficiary's smart account
const vestingAddress = await smartAccount.deployContract({
  wasmHash: VESTING_WASM_HASH,
  salt: crypto.getRandomValues(new Uint8Array(32)),
  constructorArgs: [
    smartAccount.address,
    tokenAddress,
    10_000_000_000_000n,
    50_000_000,
    56_307_200,
    75_228_800,
  ],
});

// 2. Claim vested tokens to a recipient
await smartAccount.execute(vestingAddress, 'claim', [recipientAddress]);
```

### B. `timelock-vault`

```bash
# 1. Deploy via smart account
stellar contract invoke --id <SMART_ACCOUNT_C_ADDR> --source <SIGNER_KEY> --network testnet \
  -- deploy_contract \
  --wasm_hash <TIMELOCK_WASM_HASH> \
  --salt <32_BYTE_HEX_SALT> \
  --constructor_args '[{"address": "<SMART_ACCOUNT_C_ADDR>"}, {"u32": 53110400}]'

# 2. Deposit (emits Deposited event for indexers)
stellar contract invoke --id <VAULT_C_ADDR> --source <TREASURY_KEY> --network testnet \
  -- deposit --from <TREASURY_ADDR> --token <TOKEN_C_ADDR> --amount 5000000000000

# 3. Permissionless TTL renewal (call at least once every ~120 days)
stellar contract invoke --id <VAULT_C_ADDR> --source <ANY_KEY> --network testnet -- bump_ttl

# 4. Withdraw after unlock_ledger with slippage guard
stellar contract invoke --id <VAULT_C_ADDR> --source <SIGNER_KEY> --network testnet \
  -- withdraw --token <TOKEN_C_ADDR> --to <TREASURY_ADDR> \
  --amount 5000000000000 --min_amount_out 5000000000000
```

---

## 4. Edge Cases & Operational Notes

- **Funding a vesting contract late:** `vesting-schedule` computes `vested_amount` purely from `total_amount` and ledger sequence, independent of current token balance. If the contract is funded after `start_ledger` (or `cliff_ledger`), `claim()` will fail at the token `transfer` step until sufficient tokens are transferred to the contract. Once funded, all accrued vested tokens become immediately claimable.
- **Timestamp vs. ledger-sequence determinism:** Both templates use `e.ledger().sequence()` rather than `e.ledger().timestamp()`. Ledger sequence is strictly monotonic and immune to minor validator timestamp drift, making cliff and unlock boundaries deterministic.
- **TTL renewal before unlock:** `timelock-vault` stores `Owner` and `UnlockLedger` in persistent storage (`EXTEND_AMOUNT` = 120 days). For locks longer than 120 days, schedule a keeper or wallet call to `bump_ttl()` every ~100–115 days so `withdraw()` does not trap on archived state.
