import {
  AGREEMENT,
  CASE_ID,
  DISPUTE,
  EDITOR_NOTE,
  MEMO,
  PARTIES,
  POOL,
  TERM,
} from "./case.ts";
import { collectSignatures, protocolError } from "./policy.ts";
import { localVerdict, sameAllocation } from "./rubric.ts";
import type {
  Allocation,
  ApplyResult,
  LogEntry,
  Phase,
  Proposal,
  PublicState,
  Verdict,
} from "./types.ts";
import type { Role } from "./case.ts";

const ZERO: Allocation = { client: 0, researcher: 0, editor: 0 };

function nextLabel(phase: Phase): string {
  switch (phase) {
    case "empty":
      return "Open the room";
    case "open":
      return "Deposit 10,000";
    case "funded":
      return "File the memo";
    case "delivered":
      return "File the editor's check";
    case "checked":
      return "File the dispute";
    case "disputed":
      return "Ask the jury";
    case "judged":
      return "Sign the verdict split";
    case "settled":
      return "Close the room";
    case "closed":
      return "Room closed";
  }
}

export class CourtSession {
  version = 0;
  closed = false;
  allocation: Allocation = { ...ZERO };
  funded = false;
  opened = false;
  delivery = "";
  editorNote = "";
  dispute = "";
  verdict: Verdict | null = null;
  log: LogEntry[] = [];
  lastResult: ApplyResult | null = null;

  phase(): Phase {
    if (this.closed) return "closed";
    if (this.verdict && sameAllocation(this.allocation, this.verdict.allocation)) {
      return "settled";
    }
    if (this.verdict) return "judged";
    if (this.dispute) return "disputed";
    if (this.editorNote) return "checked";
    if (this.delivery) return "delivered";
    if (this.funded) return "funded";
    if (this.opened) return "open";
    return "empty";
  }

  snapshot(): PublicState {
    const phase = this.phase();
    return {
      phase,
      version: this.version,
      closed: this.closed,
      allocation: { ...this.allocation },
      pool: POOL,
      verdict: this.verdict
        ? { ...this.verdict, allocation: { ...this.verdict.allocation } }
        : null,
      delivery: this.delivery,
      editorNote: this.editorNote,
      dispute: this.dispute,
      agreement: AGREEMENT,
      log: this.log.map((entry) => ({ ...entry })),
      lastResult: this.lastResult,
      nextLabel: nextLabel(phase),
      roomMode: "local",
      juryMode: this.verdict?.source ?? null,
      parties: { ...PARTIES },
    };
  }

  private note(text: string): void {
    this.log.push({ text });
  }

  private room() {
    return {
      version: this.version,
      closed: this.closed,
      allocation: this.allocation,
      funded: this.funded,
    };
  }

  propose(proposal: Proposal, opts?: { defecting?: Role }): ApplyResult {
    const protocol = protocolError(proposal, this.room());
    if (protocol) {
      const result: ApplyResult = {
        ok: false,
        signatures: [],
        refusals: [],
        protocol,
      };
      this.lastResult = result;
      this.note(protocol);
      return result;
    }

    const { signatures, refusals } = collectSignatures(
      proposal,
      this.verdict,
      this.room(),
      opts?.defecting,
    );
    if (signatures.length < 3) {
      const result: ApplyResult = { ok: false, signatures, refusals };
      this.lastResult = result;
      const who = refusals.map((refusal) => refusal.role).join(", ");
      this.note(
        `${proposal.kind} refused. Signed weight ${signatures.length} of 3. Refused: ${who}.`,
      );
      return result;
    }

    this.version = proposal.version;
    this.allocation = { ...proposal.allocation };
    if (proposal.kind === "open") this.opened = true;
    if (proposal.kind === "deposit") this.funded = true;
    if (proposal.kind === "close") this.closed = true;
    const result: ApplyResult = { ok: true, signatures, refusals: [] };
    this.lastResult = result;
    return result;
  }

  open(): ApplyResult {
    if (this.opened) throw new Error("Room is already open.");
    const result = this.propose({
      kind: "open",
      version: this.version + 1,
      allocation: { ...ZERO },
      sessionData: JSON.stringify({ caseId: CASE_ID, term: TERM }),
    });
    if (result.ok) {
      this.note(
        "Room open. Client, researcher, and editor each have weight 1. Quorum is 3. The term is locked: no split is signed unless GenLayer names it.",
      );
    }
    return result;
  }

  deposit(): ApplyResult {
    const result = this.propose({
      kind: "deposit",
      version: this.version + 1,
      allocation: { client: POOL, researcher: 0, editor: 0 },
      sessionData: JSON.stringify({ intent: "fund", caseId: CASE_ID }),
    });
    if (result.ok) {
      this.note(
        `Client deposited ${POOL} units. That deposit is the most the client can lose. Researcher and editor deposited nothing.`,
      );
    }
    return result;
  }

  fileDelivery(): void {
    if (this.phase() !== "funded") throw new Error("Deposit before filing the memo.");
    this.delivery = MEMO;
    this.lastResult = null;
    this.note("Researcher filed the memo.");
  }

  fileNote(): void {
    if (this.phase() !== "delivered") throw new Error("File the memo first.");
    this.editorNote = EDITOR_NOTE;
    this.lastResult = null;
    this.note("Editor filed the check. One required point is missing.");
  }

  fileDispute(): void {
    if (this.phase() !== "checked") throw new Error("File the editor's check first.");
    this.dispute = DISPUTE;
    this.lastResult = null;
    this.note("Client disputed the delivery. The room still holds the full pool on the client.");
  }

  judgeLocal(): Verdict {
    if (this.phase() !== "disputed") throw new Error("File the dispute before asking the jury.");
    this.verdict = localVerdict();
    this.lastResult = null;
    this.note(
      `Local rubric stand-in returned verdict ${this.verdict.verdictId}: client ${this.verdict.allocation.client}, researcher ${this.verdict.allocation.researcher}, editor ${this.verdict.allocation.editor}. This is not a GenLayer consensus result.`,
    );
    return this.verdict;
  }

  adoptVerdict(verdict: Verdict): Verdict {
    if (this.phase() !== "disputed") throw new Error("File the dispute before asking the jury.");
    if (verdict.source !== "genlayer") {
      throw new Error("The room only adopts a split that GenLayer already stored.");
    }
    this.verdict = verdict;
    this.lastResult = null;
    this.note(
      `GenLayer stored verdict ${verdict.verdictId}: client ${verdict.allocation.client}, researcher ${verdict.allocation.researcher}, editor ${verdict.allocation.editor}. Sign and close use this table only.`,
    );
    return verdict;
  }

  tryClose(): ApplyResult {
    return this.propose({
      kind: "close",
      version: this.version + 1,
      allocation: { ...this.allocation },
      sessionData: JSON.stringify({ intent: "close" }),
    });
  }

  selfDeal(): ApplyResult {
    const result = this.propose(
      {
        kind: "operate",
        version: this.version + 1,
        allocation: { client: 0, researcher: POOL, editor: 0 },
        sessionData: JSON.stringify({ intent: "self-deal" }),
      },
      { defecting: "researcher" },
    );
    if (!result.ok) {
      this.note(
        "Researcher signed a split that pays the researcher the whole pool. Client and editor refused. The room did not move.",
      );
    }
    return result;
  }

  settle(): ApplyResult {
    if (!this.verdict) throw new Error("There is no verdict to sign.");
    const result = this.propose({
      kind: "operate",
      version: this.version + 1,
      allocation: { ...this.verdict.allocation },
      sessionData: JSON.stringify({
        intent: "apply-verdict",
        verdictId: this.verdict.verdictId,
      }),
    });
    if (result.ok) {
      this.note(
        `All three signed verdict ${this.verdict.verdictId}. The room ledger now matches the jury.`,
      );
    }
    return result;
  }

  close(): ApplyResult {
    if (!this.verdict) throw new Error("There is no verdict to close on.");
    const result = this.propose({
      kind: "close",
      version: this.version + 1,
      allocation: { ...this.allocation },
      sessionData: JSON.stringify({
        intent: "close",
        verdictId: this.verdict.verdictId,
      }),
    });
    if (result.ok) {
      this.note(
        "Close restated the verdict allocation and released it. On Yellow this returns the units to each participant's channel.",
      );
    }
    return result;
  }
}

export async function advance(session: CourtSession): Promise<PublicState> {
  const phase = session.phase();
  if (phase === "empty") session.open();
  else if (phase === "open") session.deposit();
  else if (phase === "funded") session.fileDelivery();
  else if (phase === "delivered") session.fileNote();
  else if (phase === "checked") session.fileDispute();
  else if (phase === "disputed") await judge(session);
  else if (phase === "judged") session.settle();
  else if (phase === "settled") session.close();
  return session.snapshot();
}

export async function judge(session: CourtSession): Promise<Verdict> {
  const contract = process.env.GENLAYER_CONTRACT?.trim();
  const key = process.env.GENLAYER_PRIVATE_KEY?.trim();
  if (contract && key) {
    const { judgeOnChain } = await import("./genlayer.ts");
    return session.adoptVerdict(await judgeOnChain());
  }
  if (contract) {
    throw new Error("Confirm the jury in your wallet. The key stays there.");
  }
  return session.judgeLocal();
}
