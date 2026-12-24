export type NetworkId = 'mainnet' | 'testnet' | 'futurenet' | 'local';

export type RpcHealthStatus = 'healthy' | 'degraded' | 'offline';

export interface NetworkFraming {
  id: NetworkId;
  label: string;
  pillText: string;
  /** CSS top micro-stripe color, or null for Mainnet's clean neutral frame. */
  stripeColor: string | null;
  /** Strictly false on Mainnet so test/faucet tools are never surfaced. */
  showFaucet: boolean;
  /** True on Mainnet to require a first-transaction real-value acknowledgment. */
  requireRealValueReminder: boolean;
  defaultRpcUrl: string;
}

export const NETWORK_FRAMING: Record<NetworkId, NetworkFraming> = {
  mainnet: {
    id: 'mainnet',
    label: 'Mainnet',
    pillText: 'MAINNET',
    stripeColor: null,
    showFaucet: false,
    requireRealValueReminder: true,
    defaultRpcUrl: 'https://soroban-rpc.mainnet.stellar.org',
  },
  testnet: {
    id: 'testnet',
    label: 'Testnet',
    pillText: 'TESTNET • No Real Value',
    stripeColor: '#F59E0B',
    showFaucet: true,
    requireRealValueReminder: false,
    defaultRpcUrl: 'https://soroban-testnet.stellar.org',
  },
  futurenet: {
    id: 'futurenet',
    label: 'Futurenet',
    pillText: 'FUTURENET • No Real Value',
    stripeColor: '#8B5CF6',
    showFaucet: true,
    requireRealValueReminder: false,
    defaultRpcUrl: 'https://rpc-futurenet.stellar.org',
  },
  local: {
    id: 'local',
    label: 'Local Standalone',
    pillText: 'LOCAL • No Real Value',
    stripeColor: '#8B5CF6',
    showFaucet: true,
    requireRealValueReminder: false,
    defaultRpcUrl: 'http://localhost:8000/soroban/rpc',
  },
};

export interface NetworkSwitchGuardInput {
  from: NetworkId;
  to: NetworkId;
  hasUnsavedMultisigDraft: boolean;
  batchCartCount: number;
}

/**
 * Returns true when switching networks must prompt the user to confirm
 * discarding an unsaved multisig draft or non-empty batch cart.
 */
export function requiresSwitchConfirmation(input: NetworkSwitchGuardInput): boolean {
  if (input.from === input.to) {
    return false;
  }
  return input.hasUnsavedMultisigDraft || input.batchCartCount > 0;
}
