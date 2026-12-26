const RPC_URL = import.meta.env.VITE_SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const USDC_CONTRACT_ID =
  import.meta.env.VITE_USDC_CONTRACT_ID || "CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY";
const STROOPS_PER_USDC = 10_000_000;

export const STELLAR_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

export class WrongNetworkError extends Error {}

export function assertTestnet(networkPassphrase: string, network: string): void {
  if (networkPassphrase !== STELLAR_NETWORK_PASSPHRASE) {
    throw new WrongNetworkError(
      `Switch Freighter to Testnet. It is currently on ${network || "another network"}.`,
    );
  }
}

export async function fetchUsdcBalance(address: string): Promise<number> {
  const {
    Account,
    Address,
    BASE_FEE,
    Contract,
    TransactionBuilder,
    rpc,
    scValToNative,
  } = await import("@stellar/stellar-sdk");

  const server = new rpc.Server(RPC_URL);
  const contract = new Contract(USDC_CONTRACT_ID);
  const source = new Account(address, "0");
  const transaction = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("balance", new Address(address).toScVal()))
    .setTimeout(0)
    .build();

  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error || "USDC balance simulation failed");
  }
  if (!simulation.result) {
    throw new Error("USDC balance simulation returned no result");
  }

  const raw = scValToNative(simulation.result.retval);
  const stroops = typeof raw === "bigint" ? raw : BigInt(raw);
  return Number(stroops) / STROOPS_PER_USDC;
}
