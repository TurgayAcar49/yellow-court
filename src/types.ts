import type { Role } from "./case.ts";

export interface Allocation {
  client: number;
  researcher: number;
  editor: number;
}

export type RoomKind = "open" | "deposit" | "operate" | "close";

export interface Proposal {
  kind: RoomKind;
  version: number;
  allocation: Allocation;
  sessionData: string;
}

export interface Verdict {
  source: "genlayer" | "local-rubric";
  reasoning: string;
  allocation: Allocation;
  verdictId: string;
}

export interface Refusal {
  role: Role;
  reason: string;
}

export interface ApplyResult {
  ok: boolean;
  signatures: Role[];
  refusals: Refusal[];
  protocol?: string;
}

export type Phase =
  | "empty"
  | "open"
  | "funded"
  | "delivered"
  | "checked"
  | "disputed"
  | "judged"
  | "settled"
  | "closed";

export interface LogEntry {
  text: string;
}

export interface PublicState {
  phase: Phase;
  version: number;
  closed: boolean;
  allocation: Allocation;
  pool: number;
  verdict: Verdict | null;
  delivery: string;
  editorNote: string;
  dispute: string;
  agreement: string;
  log: LogEntry[];
  lastResult: ApplyResult | null;
  nextLabel: string;
  roomMode: "local";
  juryMode: "local-rubric" | "genlayer" | null;
  parties: {
    client: string;
    researcher: string;
    editor: string;
  };
}
