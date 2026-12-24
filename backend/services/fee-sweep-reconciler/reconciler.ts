// Fee-Forwarder revenue reconciliation + sweep proposal scheduler (#259).
// All amounts are bigint (stroops / token base units): no floating point anywhere.
// Event feed, Horizon fee lookups, balance reads and persistence are ports.

export interface SponsoredCallEvent { txHash: string; sponsor: string; relayer: string; feeToken: string; feeAmount: bigint; ts: number }
export interface HorizonFee { txHash: string; feeChargedStroops: bigint; successful: boolean; feeBump?: { feeSourceCharged: bigint } }
/** Port: Horizon /transactions/:hash. */
export interface FeeSource { getFee(txHash: string): Promise<HorizonFee | null> }
/** Port: fee-forwarder SEP-41 balance reads. */
export interface BalanceSource { balanceOf(feeToken: string): Promise<bigint> }
/** Port: append-only relay_accounting_ledger table (UNIQUE tx_hash). */
export interface AccountingStore { append(r: AccountingRow): Promise<boolean>; all(): Promise<AccountingRow[]> }

export interface AccountingRow {
  txHash: string; ts: number; feeToken: string; feeTokenCollected: bigint;
  xlmSpentStroops: bigint; // actual network fee charged (fee-bump aware)
  success: boolean; // false => cost only, no revenue (failed tx cost attribution)
}
export class MemoryAccountingStore implements AccountingStore {
  rows = new Map<string, AccountingRow>();
  async append(r: AccountingRow) { if (this.rows.has(r.txHash)) return false; this.rows.set(r.txHash, Object.freeze({ ...r })); return true; }
  async all() { return [...this.rows.values()]; }
}

/** Fee-bump txs: the fee source's charged amount is the true cost; otherwise fee_charged. */
export function actualFeeStroops(f: HorizonFee): bigint { return f.feeBump ? f.feeBump.feeSourceCharged : f.feeChargedStroops; }

export async function reconcileEvent(ev: SponsoredCallEvent, fees: FeeSource, store: AccountingStore): Promise<AccountingRow | null> {
  const fee = await fees.getFee(ev.txHash);
  if (!fee) return null; // not yet in Horizon: retry later
  const row: AccountingRow = {
    txHash: ev.txHash, ts: ev.ts, feeToken: ev.feeToken,
    feeTokenCollected: fee.successful ? ev.feeAmount : 0n, xlmSpentStroops: actualFeeStroops(fee), success: fee.successful,
  };
  return (await store.append(row)) ? row : null; // idempotent on tx_hash
}
/** Cost of failed txs with no matching event (no revenue) must still be attributed. */
export async function recordFailedCost(txHash: string, ts: number, fees: FeeSource, store: AccountingStore) {
  const fee = await fees.getFee(txHash);
  if (!fee || fee.successful) return null;
  const row: AccountingRow = { txHash, ts, feeToken: "", feeTokenCollected: 0n, xlmSpentStroops: actualFeeStroops(fee), success: false };
  return (await store.append(row)) ? row : null;
}

export interface Summary { calls: number; totalXlmSpentStroops: bigint; totalFeeTokensCollected: Record<string, bigint>; avgGasPerCallStroops: bigint; netMarginUsdMicro: bigint }
/** USD price per whole unit scaled 1e6 per stroop / base unit supplied by caller as integer ratios. */
export interface Pricing { xlmUsdMicroPerStroop: bigint; tokenUsdMicroPerUnit: Record<string, bigint> } // micro-USD per base unit (integer; supply pre-scaled)

export function summarize(rows: AccountingRow[], from: number, to: number, p: Pricing): Summary {
  const sel = rows.filter((r) => r.ts >= from && r.ts < to);
  const tokens: Record<string, bigint> = {}; let xlm = 0n; let rev = 0n;
  for (const r of sel) {
    xlm += r.xlmSpentStroops;
    if (r.feeToken) { tokens[r.feeToken] = (tokens[r.feeToken] ?? 0n) + r.feeTokenCollected; rev += r.feeTokenCollected * (p.tokenUsdMicroPerUnit[r.feeToken] ?? 0n); }
  }
  const n = BigInt(sel.length);
  return { calls: sel.length, totalXlmSpentStroops: xlm, totalFeeTokensCollected: tokens, avgGasPerCallStroops: n ? xlm / n : 0n, netMarginUsdMicro: rev - xlm * p.xlmUsdMicroPerStroop };
}
export const dayRange = (ts: number) => { const d = Math.floor(ts / 86_400_000) * 86_400_000; return [d, d + 86_400_000] as const; };

/** CSV with integer columns only, so totals reconcile to the stroop. */
export function toCsv(rows: AccountingRow[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = ["tx_hash,ts,fee_token,fee_token_collected,xlm_spent_stroops,success"];
  for (const r of rows) lines.push([r.txHash, r.ts, r.feeToken, r.feeTokenCollected, r.xlmSpentStroops, r.success].map((v) => esc(String(v))).join(","));
  return lines.join("\n") + "\n";
}

export interface SweepProposal { method: "sweep_tokens"; args: { token: string; recipient: string; operator: string }; balance: bigint; unsigned: true }
/** Builds an unsigned proposal (manager signs/authorizes out of band) for each token above threshold. */
export async function sweepProposals(tokens: string[], thresholds: Record<string, bigint>, bal: BalanceSource, recipient: string, operator: string): Promise<SweepProposal[]> {
  const out: SweepProposal[] = [];
  for (const token of tokens) {
    const b = await bal.balanceOf(token); const th = thresholds[token];
    if (th !== undefined && b >= th && b > 0n) out.push({ method: "sweep_tokens", args: { token, recipient, operator }, balance: b, unsigned: true });
  }
  return out;
}
// Matches fee-forwarder `sweep_tokens(token, recipient, operator)`; XDR assembly/simulation and HTTP P&L endpoints are not included.
