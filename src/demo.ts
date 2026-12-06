import { loadEnv } from "./env.ts";
import { CourtSession } from "./session.ts";
import type { ApplyResult } from "./types.ts";

loadEnv();

const session = new CourtSession();

function line(label: string, result?: ApplyResult): void {
  const snap = session.snapshot();
  console.log(`\n${label}`);
  console.log(
    `  phase ${snap.phase} · version ${snap.version} · client ${snap.allocation.client} · researcher ${snap.allocation.researcher} · editor ${snap.allocation.editor}`,
  );
  if (result && !result.ok) {
    if (result.protocol) console.log(`  protocol: ${result.protocol}`);
    for (const refusal of result.refusals) {
      console.log(`  ${refusal.role} refused`);
    }
    console.log(`  signed weight ${result.signatures.length} of 3`);
  }
}

session.open();
line("1  Room open. Quorum is 3.");

session.deposit();
line("2  Client deposited the pool.");

const early = session.tryClose();
line("3  Close before a verdict", early);
if (early.ok) {
  console.error("Close succeeded without a verdict.");
  process.exit(1);
}

session.fileDelivery();
session.fileNote();
session.fileDispute();
line("4  Memo filed, check filed, client disputed.");

const steal = session.selfDeal();
line("5  Researcher tries to take the whole pool", steal);
if (steal.ok || session.snapshot().allocation.researcher !== 0) {
  console.error("Self-deal moved the room.");
  process.exit(1);
}

session.judgeLocal();
const verdict = session.snapshot().verdict;
if (!verdict) {
  console.error("Jury returned nothing.");
  process.exit(1);
}
line(`6  Jury ${verdict.verdictId} (${verdict.source})`);
console.log(`  ${verdict.reasoning}`);

const stillEarly = session.tryClose();
line("7  Close still refused: the ledger is not the verdict yet", stillEarly);
if (stillEarly.ok) {
  console.error("Close succeeded before the verdict was applied.");
  process.exit(1);
}

const settled = session.settle();
line("8  All three signed the verdict split", settled);
if (!settled.ok) {
  console.error("Honest settlement was refused.");
  process.exit(1);
}

const closed = session.close();
line("9  Close released the verdict split", closed);
if (!closed.ok || !session.snapshot().closed) {
  console.error("Close did not release the room.");
  process.exit(1);
}

console.log("\nThe room cannot move without the verdict, and it closes on that verdict.");
