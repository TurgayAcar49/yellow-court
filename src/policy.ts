import { POOL, TERM } from "./case.ts";
import type { Role } from "./case.ts";
import { sameAllocation } from "./rubric.ts";
import type { Allocation, Proposal, Refusal, Verdict } from "./types.ts";

export interface RoomView {
  version: number;
  closed: boolean;
  allocation: Allocation;
  funded: boolean;
}

function sum(allocation: Allocation): number {
  return allocation.client + allocation.researcher + allocation.editor;
}

export function protocolError(
  proposal: Proposal,
  room: RoomView,
): string | undefined {
  if (room.closed) return "The session is already closed.";
  if (proposal.version !== room.version + 1) {
    return `Version must be ${room.version + 1}. This update says ${proposal.version}.`;
  }
  if (proposal.kind === "operate" && sum(proposal.allocation) !== sum(room.allocation)) {
    return "Operate must keep the per-asset total constant.";
  }
  if (proposal.kind === "close" && !sameAllocation(proposal.allocation, room.allocation)) {
    return "Close must restate the current allocation exactly.";
  }
  if (proposal.kind === "deposit") {
    if (room.funded) return "The client has already deposited.";
    if (
      proposal.allocation.client !== POOL ||
      proposal.allocation.researcher !== 0 ||
      proposal.allocation.editor !== 0
    ) {
      return "The only accepted deposit is the client's full pool.";
    }
  }
  return undefined;
}

export function refusalReason(
  role: Role,
  proposal: Proposal,
  verdict: Verdict | null,
  room: RoomView,
): string | null {
  if (proposal.kind === "open" || proposal.kind === "deposit") return null;

  if (!verdict) {
    return `${role} will not sign. ${TERM}`;
  }

  if (!sameAllocation(proposal.allocation, verdict.allocation)) {
    return `${role} will not sign a split other than verdict ${verdict.verdictId}.`;
  }

  if (proposal.kind === "close" && !sameAllocation(room.allocation, verdict.allocation)) {
    return `${role} will not close until an operate has applied verdict ${verdict.verdictId}.`;
  }

  let data: { verdictId?: string } = {};
  try {
    data = JSON.parse(proposal.sessionData) as { verdictId?: string };
  } catch {
    return `${role} will not sign an update whose session data is not the verdict.`;
  }
  if (data.verdictId !== verdict.verdictId) {
    return `${role} will not sign an update that does not cite verdict ${verdict.verdictId}.`;
  }
  return null;
}

export function collectSignatures(
  proposal: Proposal,
  verdict: Verdict | null,
  room: RoomView,
  defecting?: Role,
): { signatures: Role[]; refusals: Refusal[] } {
  const roles: Role[] = ["client", "researcher", "editor"];
  const signatures: Role[] = [];
  const refusals: Refusal[] = [];
  for (const role of roles) {
    if (defecting === role && (proposal.kind === "operate" || proposal.kind === "close")) {
      signatures.push(role);
      continue;
    }
    const reason = refusalReason(role, proposal, verdict, room);
    if (reason) refusals.push({ role, reason });
    else signatures.push(role);
  }
  return { signatures, refusals };
}
