import { assertConserves, sameAllocation, verdictId } from "./rubric.ts";
import type { Allocation, Verdict } from "./types.ts";

const STUDIO_EXPLORER = "https://explorer-studio.genlayer.com/api/address";

export function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return text.slice(start, end + 1);
}

export function decodeExplorerB64(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return "";
  try {
    return Buffer.from(value, "base64").toString("utf8");
  } catch {
    return "";
  }
}

export function parseStoredVerdict(payload: unknown): Verdict {
  let data: Record<string, unknown>;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    data = payload as Record<string, unknown>;
  } else {
    const raw = typeof payload === "string" ? payload : payload == null ? "" : JSON.stringify(payload);
    const json = extractJsonObject(raw) ?? raw.trim();
    if (!json) throw new Error("GenLayer stored no verdict.");
    data = JSON.parse(json) as Record<string, unknown>;
  }
  if (data.client_units === undefined) {
    throw new Error("GenLayer stored no verdict.");
  }
  const allocation: Allocation = {
    client: Number(data.client_units),
    researcher: Number(data.researcher_units),
    editor: Number(data.editor_units),
  };
  assertConserves(allocation);
  return {
    source: "genlayer",
    reasoning: String(data.reasoning ?? ""),
    allocation,
    verdictId: verdictId(allocation),
  };
}

function leaderReceipt(tx: Record<string, unknown>): Record<string, unknown> | null {
  const consensus = tx.consensus_data as { leader_receipt?: unknown } | undefined;
  const receipt = consensus?.leader_receipt;
  if (Array.isArray(receipt)) {
    return (receipt[0] as Record<string, unknown>) ?? null;
  }
  if (receipt && typeof receipt === "object") return receipt as Record<string, unknown>;
  return null;
}

export function verdictFromExplorerTxs(body: { transactions?: unknown[] }): Verdict {
  for (const item of body.transactions || []) {
    if (!item || typeof item !== "object") continue;
    const tx = item as Record<string, unknown>;
    const first = leaderReceipt(tx);
    if (!first) continue;
    const resultText = decodeExplorerB64(first.result);
    const eq = first.eq_outputs;
    const eqText =
      eq && typeof eq === "object" ? decodeExplorerB64((eq as Record<string, unknown>)["0"]) : "";
    if (String(first.execution_result) === "ERROR") continue;
    if (resultText.includes("exit_code") || eqText.includes("exit_code")) continue;
    const data = tx.data as { calldata?: unknown } | undefined;
    const call = `${decodeExplorerB64(data?.calldata)}${decodeExplorerB64(first.calldata)}`;
    if (!call.includes("judge")) continue;
    const json = extractJsonObject(resultText) || extractJsonObject(eqText);
    if (!json) continue;
    return parseStoredVerdict(json);
  }
  throw new Error("GenLayer stored no verdict.");
}

export function refuseMismatchedPost(
  posted: { client?: unknown; researcher?: unknown; editor?: unknown },
  stored: Verdict,
): Verdict {
  const touched =
    posted.client !== undefined || posted.researcher !== undefined || posted.editor !== undefined;
  if (!touched) return stored;
  const postedAllocation: Allocation = {
    client: Number(posted.client),
    researcher: Number(posted.researcher),
    editor: Number(posted.editor),
  };
  if (!sameAllocation(postedAllocation, stored.allocation)) {
    throw new Error("Browser allocation does not match the stored GenLayer verdict.");
  }
  return stored;
}

export async function fetchStoredVerdict(contract: string): Promise<Verdict> {
  const address = contract.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error("GENLAYER_CONTRACT is not a Studionet address.");
  }
  const response = await fetch(`${STUDIO_EXPLORER}/${address}`);
  if (!response.ok) {
    throw new Error(`Studio explorer returned ${response.status}.`);
  }
  const body = (await response.json()) as { transactions?: unknown[] };
  return verdictFromExplorerTxs(body);
}
