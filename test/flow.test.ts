import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHECKLIST, EDITOR_NOTE, MEMO, POOL } from "../src/case.ts";
import { localVerdict, scoreCase } from "../src/rubric.ts";
import { CourtSession } from "../src/session.ts";

test("the scripted memo is a partial delivery and the editor is right", () => {
  const split = scoreCase(MEMO, EDITOR_NOTE);
  assert.deepEqual(split, { client: 4000, researcher: 4000, editor: 2000 });
  assert.equal(split.client + split.researcher + split.editor, POOL);
});

test("a wrong editor note refunds the editor fee", () => {
  const note = CHECKLIST.map((point) => `point ${point.id}: present`).join("\n");
  assert.deepEqual(scoreCase(MEMO, note), { client: 6000, researcher: 4000, editor: 0 });
});

test("a complete memo pays both points and the editor", () => {
  const memo = `${MEMO} The Yellow node is trusted for liveness and honest relay.`;
  const note = CHECKLIST.map((point) => `point ${point.id}: present`).join("\n");
  assert.deepEqual(scoreCase(memo, note), { client: 0, researcher: 8000, editor: 2000 });
});

test("the room cannot close or be robbed before the verdict", () => {
  const session = new CourtSession();
  session.open();
  session.deposit();
  const early = session.tryClose();
  assert.equal(early.ok, false);
  assert.equal(early.signatures.length, 0);
  assert.equal(session.snapshot().allocation.client, POOL);

  session.fileDelivery();
  session.fileNote();
  session.fileDispute();
  const steal = session.selfDeal();
  assert.equal(steal.ok, false);
  assert.deepEqual(steal.signatures, ["researcher"]);
  assert.equal(session.snapshot().allocation.researcher, 0);
});

test("after the verdict, only that split can be signed and closed", () => {
  const session = new CourtSession();
  session.open();
  session.deposit();
  session.fileDelivery();
  session.fileNote();
  session.fileDispute();
  const verdict = session.judgeLocal();
  assert.equal(verdict.source, "local-rubric");
  assert.equal(verdict.verdictId, localVerdict().verdictId);

  const premature = session.tryClose();
  assert.equal(premature.ok, false);
  assert.equal(session.snapshot().phase, "judged");

  const steal = session.selfDeal();
  assert.equal(steal.ok, false);
  assert.equal(session.snapshot().allocation.client, POOL);

  const stale = session.propose({
    kind: "operate",
    version: 1,
    allocation: { ...verdict.allocation },
    sessionData: JSON.stringify({ intent: "apply-verdict", verdictId: verdict.verdictId }),
  });
  assert.equal(stale.ok, false);
  assert.match(stale.protocol ?? "", /Version must be/);

  assert.equal(session.settle().ok, true);
  assert.equal(session.snapshot().phase, "settled");
  assert.equal(session.close().ok, true);
  assert.equal(session.snapshot().closed, true);
  assert.deepEqual(session.snapshot().allocation, verdict.allocation);
});

test("the contract is a jury, not a decorative read", () => {
  const source = readFileSync(new URL("../contracts/delivery_court.py", import.meta.url), "utf8");
  assert.match(source, /gl\.nondet\.exec_prompt/);
  assert.match(source, /gl\.eq_principle\.prompt_comparative/);
  assert.match(source, /does not conserve the pool/);
  assert.match(source, /apply its payment table exactly/);
});
