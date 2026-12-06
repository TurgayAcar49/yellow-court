import { createHash } from "node:crypto";
import {
  CASE_ID,
  CHECKLIST,
  EDITOR_FEE,
  EDITOR_NOTE,
  MEMO,
  POOL,
} from "./case.ts";
import type { Allocation, Verdict } from "./types.ts";

export function pointPresent(memo: string, phrase: string): boolean {
  return memo.toLowerCase().includes(phrase.toLowerCase());
}

export function noteAgrees(
  note: string,
  pointId: string,
  actuallyPresent: boolean,
): boolean {
  const lines = note
    .toLowerCase()
    .split(/\r?\n/)
    .map((line) => line.trim());
  const prefix = `point ${pointId.toLowerCase()}:`;
  const line = lines.find((entry) => entry.startsWith(prefix));
  if (!line) return false;
  const claim = line.slice(prefix.length).trim();
  const saysPresent = claim.startsWith("present");
  const saysAbsent = claim.startsWith("absent");
  if (saysPresent === saysAbsent) return false;
  return saysPresent === actuallyPresent;
}

export function scoreCase(memo: string, note: string): Allocation {
  const hits = CHECKLIST.map((point) => pointPresent(memo, point.memoPhrase));
  const researcher = CHECKLIST.reduce(
    (sum, point, index) => sum + (hits[index] ? point.weight : 0),
    0,
  );
  const editor = CHECKLIST.every((point, index) =>
    noteAgrees(note, point.id, hits[index] ?? false),
  )
    ? EDITOR_FEE
    : 0;
  const client = POOL - researcher - editor;
  return { client, researcher, editor };
}

export function assertConserves(allocation: Allocation, pool = POOL): void {
  const values = [allocation.client, allocation.researcher, allocation.editor];
  if (values.some((value) => !Number.isInteger(value) || value < 0)) {
    throw new Error("Allocation units must be non-negative integers.");
  }
  const sum = allocation.client + allocation.researcher + allocation.editor;
  if (sum !== pool) {
    throw new Error(`Allocation sums to ${sum}, not the pool of ${pool}.`);
  }
}

export function canonicalAllocation(allocation: Allocation): string {
  return JSON.stringify({
    client: allocation.client,
    researcher: allocation.researcher,
    editor: allocation.editor,
  });
}

export function verdictId(allocation: Allocation): string {
  return createHash("sha256")
    .update(`${CASE_ID}:${canonicalAllocation(allocation)}`)
    .digest("hex")
    .slice(0, 16);
}

export function sameAllocation(left: Allocation, right: Allocation): boolean {
  return (
    left.client === right.client &&
    left.researcher === right.researcher &&
    left.editor === right.editor
  );
}

export function localVerdict(): Verdict {
  const allocation = scoreCase(MEMO, EDITOR_NOTE);
  assertConserves(allocation);
  const missed = CHECKLIST.filter(
    (point) => !pointPresent(MEMO, point.memoPhrase),
  ).map((point) => point.id);
  return {
    source: "local-rubric",
    reasoning: `The memo hits ${CHECKLIST.length - missed.length} of ${CHECKLIST.length} required points. Missing: ${missed.join(", ") || "none"}. The editor note matches that reading, so the editor fee is paid and the missing points are refunded to the client.`,
    allocation,
    verdictId: verdictId(allocation),
  };
}
