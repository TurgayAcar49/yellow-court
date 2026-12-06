import { AGREEMENT, DISPUTE, EDITOR_NOTE, MEMO, POOL } from "./case.ts";
import { assertConserves, verdictId } from "./rubric.ts";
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

function units(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  throw new Error(`Expected integer units, received ${JSON.stringify(value)}.`);
}

function parseVerdictPayload(payload: unknown): {
  reasoning: string;
  client_units: number;
  researcher_units: number;
  editor_units: number;
} {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  const data = JSON.parse(text) as Record<string, unknown>;
  return {
    reasoning: String(data.reasoning ?? ""),
    client_units: units(data.client_units),
    researcher_units: units(data.researcher_units),
    editor_units: units(data.editor_units),
  };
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
  const parsed = parseVerdictPayload(payload);
  const allocation = {
    client: parsed.client_units,
    researcher: parsed.researcher_units,
    editor: parsed.editor_units,
  };
  assertConserves(allocation);
  return {
    source: "genlayer",
    reasoning: parsed.reasoning,
    allocation,
    verdictId: verdictId(allocation),
  };
}
