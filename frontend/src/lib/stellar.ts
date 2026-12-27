export const SOROBAN_RPC_URL =
  import.meta.env.VITE_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
export const USDC_CONTRACT_ID =
  import.meta.env.VITE_USDC_CONTRACT_ID || 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const STELLAR_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const TESTNET_USDC_FAUCET_URL = 'https://faucet.circle.com/';
export const TESTNET_XLM_FAUCET_URL = 'https://friendbot.stellar.org/';
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const STROOPS_PER_USDC = 10_000_000;

export interface TestnetAccountState {
  exists: boolean;
  xlm: number;
  usdc: number | null;
  trustline: boolean;
}

export class WrongNetworkError extends Error {}

export function assertTestnet(networkPassphrase: string, network: string): void {
  if (networkPassphrase !== STELLAR_NETWORK_PASSPHRASE) {
    throw new WrongNetworkError(
      `Switch Freighter to Stellar Testnet. It is currently on ${network || 'another network'}.`,
    );
  }
}

export async function fetchUsdcBalance(address: string): Promise<number> {
  const { Account, Address, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative } =
    await import('@stellar/stellar-sdk');

  const server = new rpc.Server(SOROBAN_RPC_URL);
  const contract = new Contract(USDC_CONTRACT_ID);
  const source = new Account(address, '0');
  const transaction = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call('balance', new Address(address).toScVal()))
    .setTimeout(0)
    .build();

  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error || 'USDC balance simulation failed');
  }
  if (!simulation.result) {
    throw new Error('USDC balance simulation returned no result');
  }

  const raw = scValToNative(simulation.result.retval);
  const stroops = typeof raw === 'bigint' ? raw : BigInt(raw);
  return Number(stroops) / STROOPS_PER_USDC;
}

export async function fetchTestnetAccount(address: string): Promise<TestnetAccountState> {
  const { Horizon } = await import('@stellar/stellar-sdk');
  try {
    const account = await new Horizon.Server(HORIZON_URL).loadAccount(address);
    const native = account.balances.find((balance) => balance.asset_type === 'native');
    const usdc = account.balances.find(
      (balance) =>
        'asset_code' in balance &&
        balance.asset_code === 'USDC' &&
        'asset_issuer' in balance &&
        balance.asset_issuer === USDC_ISSUER,
    );
    return {
      exists: true,
      xlm: native ? Number(native.balance) : 0,
      usdc: usdc ? Number(usdc.balance) : null,
      trustline: Boolean(usdc),
    };
  } catch {
    return { exists: false, xlm: 0, usdc: null, trustline: false };
  }
}

export async function hasUsdcTrustline(address: string): Promise<boolean> {
  const { Horizon } = await import('@stellar/stellar-sdk');
  try {
    const account = await new Horizon.Server(HORIZON_URL).loadAccount(address);
    return account.balances.some(
      (balance) =>
        'asset_code' in balance &&
        balance.asset_code === 'USDC' &&
        'asset_issuer' in balance &&
        balance.asset_issuer === USDC_ISSUER,
    );
  } catch {
    return false;
  }
}

export async function addUsdcTrustline(address: string): Promise<string> {
  const { Asset, BASE_FEE, Horizon, Operation, TransactionBuilder } = await import(
    '@stellar/stellar-sdk'
  );
  const { signTransaction } = await import('@stellar/freighter-api');
  const server = new Horizon.Server(HORIZON_URL);
  const account = await server.loadAccount(address);
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: new Asset('USDC', USDC_ISSUER) }))
    .setTimeout(180)
    .build();

  const signed = await signTransaction(transaction.toXDR(), {
    address,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  });
  if (signed.error) throw new Error(signed.error.message || 'Freighter rejected the trustline transaction');
  if (!signed.signedTxXdr) throw new Error('Freighter did not return a signed trustline transaction');

  const result = await server.submitTransaction(
    TransactionBuilder.fromXDR(signed.signedTxXdr, STELLAR_NETWORK_PASSPHRASE),
  );
  return result.hash;
}
