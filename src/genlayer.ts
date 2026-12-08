import { AGREEMENT, DISPUTE, EDITOR_NOTE, MEMO, POOL } from "./case.ts";
import { parseStoredVerdict } from "./onchain.ts";
import type { Verdict } from "./types.ts";

type Address = `0x${string}`;

interface WriteCall {
  address: Address;
  functionName: string;
  args: unknown[];
}

interface FeeEstimate {
  distribution: unknown;
  feeValue: bigint;
}

interface GenClient {
  writeContract(tx: WriteCall & { fees?: { distribution: unknown; feeValue: bigint } }): Promise<Address>;
  estimateTransactionFeesForWrite?(tx: WriteCall): Promise<FeeEstimate>;
  waitForFinalization(args: { hash: Address }): Promise<{ statusName?: string; txExecutionResultName?: string }>;
  readContract(args: { address: Address; functionName: string; args: unknown[] }): Promise<unknown>;
}

async function write(client: GenClient, tx: WriteCall): Promise<void> {
  let hash: Address;
  if (client.estimateTransactionFeesForWrite) {
    try {
      const estimate = await client.estimateTransactionFeesForWrite(tx);
      hash = await client.writeContract({
        ...tx,
        fees: { distribution: estimate.distribution, feeValue: estimate.feeValue },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/fee|estimate/i.test(message)) throw error;
      hash = await client.writeContract(tx);
    }
  } else {
    hash = await client.writeContract(tx);
  }

  const { isSuccessful } = await import("genlayer-js");
  const transaction = await client.waitForFinalization({ hash });
  if (!isSuccessful(transaction)) {
    throw new Error(
      `${tx.functionName} failed: ${transaction.statusName ?? "unknown"} / ${transaction.txExecutionResultName ?? "unknown"}`,
    );
  }
}

export async function judgeOnChain(): Promise<Verdict> {
  const contract = process.env.GENLAYER_CONTRACT?.trim();
  const privateKey = process.env.GENLAYER_PRIVATE_KEY?.trim();
  if (!contract || !privateKey) {
    throw new Error("Set GENLAYER_CONTRACT and GENLAYER_PRIVATE_KEY.");
  }

  let createAccount: (key: Address) => unknown;
  let createClient: (options: { chain: unknown; account: unknown }) => GenClient;
  let chains: Record<string, unknown>;
  try {
    ({ createAccount, createClient } = await import("genlayer-js"));
    chains = await import("genlayer-js/chains");
  } catch {
    throw new Error("Install genlayer-js to call a deployed contract: npm install genlayer-js");
  }
  const chainName = process.env.GENLAYER_CHAIN?.trim() || "studionet";
  const chain = chains[chainName];
  if (!chain) {
    throw new Error(`Unknown GENLAYER_CHAIN "${chainName}".`);
  }

  const account = createAccount(privateKey as Address);
  const client = createClient({ chain, account }) as GenClient;
  const address = contract as Address;

  await write(client, { address, functionName: "open_case", args: [AGREEMENT, POOL] });
  await write(client, { address, functionName: "submit_delivery", args: [MEMO] });
  await write(client, { address, functionName: "submit_editor_note", args: [EDITOR_NOTE] });
  await write(client, { address, functionName: "submit_dispute", args: [DISPUTE] });
  await write(client, { address, functionName: "judge", args: [] });

  const payload = await client.readContract({
    address,
    functionName: "get_verdict",
    args: [],
  });
  return parseStoredVerdict(payload);
}
