import {
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { getNetworkDetails, signTransaction } from '@stellar/freighter-api';
import {
  assertTestnet,
  SOROBAN_RPC_URL,
  STELLAR_NETWORK_PASSPHRASE,
} from './stellar';

export const CLOB_CONTRACT_ID =
  import.meta.env.VITE_CLOB_CONTRACT_ID ||
  'CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA';

export const SIDE_BUY = 0;
export const SIDE_SELL = 1;
export const PRICE_SCALE = 10_000_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function usdcToStroops(value: number): bigint {
  return BigInt(Math.floor(Math.max(0, value) * 1e7));
}

export function sharesToStroops(value: number): bigint {
  return BigInt(Math.floor(Math.max(0, value) * 1e7));
}

export function centsToRawPrice(cents: number): bigint {
  return BigInt(Math.round(cents * 100_000));
}

export function rawPriceToCents(raw: bigint | number): number {
  return Number(raw) / 100_000;
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('Market id must be a 32-byte hex string');
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function marketIdToScVal(marketId: string): xdr.ScVal {
  const clean = marketId.replace(/^0x/, '').toLowerCase();
  return xdr.ScVal.scvBytes(hexToBytes(clean));
}

function addressToScVal(address: string): xdr.ScVal {
  return Address.fromString(address).toScVal();
}

function i128(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: 'i128' });
}

function u32(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: 'u32' });
}

function u64(value: bigint | number): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: 'u64' });
}

export interface ContractResult {
  hash: string;
  value: unknown;
}

export async function invokeContract(
  method: string,
  args: xdr.ScVal[],
  address: string,
): Promise<ContractResult> {
  const server = new rpc.Server(SOROBAN_RPC_URL);
  const source = await server.getAccount(address);
  const contract = new Contract(CLOB_CONTRACT_ID);
  const built = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(180)
    .build();

  const prepared = await server.prepareTransaction(built);
  const walletNetwork = await getNetworkDetails();
  if (walletNetwork.error) throw new Error(walletNetwork.error.message);
  assertTestnet(walletNetwork.networkPassphrase, walletNetwork.network);
  const signed = await signTransaction(prepared.toXDR(), {
    address,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  });
  if (signed.error) throw new Error(signed.error.message || 'Freighter rejected the transaction');
  if (!signed.signedTxXdr) throw new Error('Freighter did not return a signed transaction');

  const transaction = TransactionBuilder.fromXDR(
    signed.signedTxXdr,
    STELLAR_NETWORK_PASSPHRASE,
  );
  const sent = await server.sendTransaction(transaction);
  if (sent.status === 'ERROR') {
    throw new Error(
      `Stellar rejected ${method}: ${sent.errorResult?.toXDR('base64') ?? sent.status}`,
    );
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === 'SUCCESS') {
      return {
        hash: sent.hash,
        value: result.returnValue ? scValToNative(result.returnValue) : null,
      };
    }
    if (result.status === 'FAILED') {
      throw new Error(`Contract call ${method} failed on Stellar`);
    }
    await sleep(1_000);
  }
  throw new Error(`Timed out waiting for ${method} (${sent.hash})`);
}

export function splitUsdc(marketId: string, amountStroops: bigint, address: string) {
  return invokeContract(
    'split',
    [addressToScVal(address), marketIdToScVal(marketId), i128(amountStroops)],
    address,
  );
}

export function mergeShares(marketId: string, amountStroops: bigint, address: string) {
  return invokeContract(
    'merge',
    [addressToScVal(address), marketIdToScVal(marketId), i128(amountStroops)],
    address,
  );
}

export function placeOrder(params: {
  marketId: string;
  outcome: number;
  side: number;
  priceRaw: bigint;
  amountStroops: bigint;
  address: string;
}) {
  return invokeContract(
    'place_order',
    [
      addressToScVal(params.address),
      marketIdToScVal(params.marketId),
      u32(params.outcome),
      u32(params.side),
      i128(params.priceRaw),
      i128(params.amountStroops),
    ],
    params.address,
  );
}

export function matchOrders(
  buyOrderId: number,
  sellOrderId: number,
  amountStroops: bigint,
  address: string,
) {
  return invokeContract(
    'match_orders',
    [u64(buyOrderId), u64(sellOrderId), i128(amountStroops)],
    address,
  );
}

function orderIdsToScVal(orderIds: number[]): xdr.ScVal {
  return xdr.ScVal.scvVec(orderIds.map((orderId) => u64(orderId)));
}

export function matchCompleteSetBuy(
  marketId: string,
  orderIds: number[],
  amountStroops: bigint,
  address: string,
) {
  return invokeContract(
    'match_complete_set_buy',
    [marketIdToScVal(marketId), orderIdsToScVal(orderIds), i128(amountStroops)],
    address,
  );
}

export function matchCompleteSetSell(
  marketId: string,
  orderIds: number[],
  amountStroops: bigint,
  address: string,
) {
  return invokeContract(
    'match_complete_set_sell',
    [marketIdToScVal(marketId), orderIdsToScVal(orderIds), i128(amountStroops)],
    address,
  );
}

export function cancelOrder(orderId: number, address: string) {
  return invokeContract('cancel_order', [addressToScVal(address), u64(orderId)], address);
}

export function redeemPosition(marketId: string, address: string) {
  return invokeContract('redeem', [addressToScVal(address), marketIdToScVal(marketId)], address);
}

export function refundPosition(marketId: string, address: string) {
  return invokeContract('refund', [addressToScVal(address), marketIdToScVal(marketId)], address);
}

export function orderIdFromResult(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  throw new Error('place_order did not return an order id');
}
