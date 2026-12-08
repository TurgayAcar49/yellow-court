import assert from "node:assert/strict";
import test from "node:test";
import { localVerdict, verdictId } from "../src/rubric.ts";
import {
  parseStoredVerdict,
  refuseMismatchedPost,
  verdictFromExplorerTxs,
} from "../src/onchain.ts";
import { CourtSession } from "../src/session.ts";

const STORED = {
  reasoning: "The memo hits one of two points.",
  client_units: 4000,
  researcher_units: 4000,
  editor_units: 2000,
};

function disputedRoom(): CourtSession {
  const session = new CourtSession();
  session.open();
  session.deposit();
  session.fileDelivery();
  session.fileNote();
  session.fileDispute();
  return session;
}

test("an empty stored payload is not a verdict", () => {
  assert.throws(() => parseStoredVerdict(""), /stored no verdict/);
  assert.throws(() => parseStoredVerdict({}), /stored no verdict/);
});

test("a browser table is discarded unless it matches the stored GenLayer verdict", () => {
  const stored = parseStoredVerdict(STORED);
  assert.equal(stored.source, "genlayer");
  assert.equal(stored.verdictId, verdictId(stored.allocation));
  assert.deepEqual(refuseMismatchedPost({}, stored).allocation, stored.allocation);
  assert.deepEqual(
    refuseMismatchedPost({ client: 4000, researcher: 4000, editor: 2000 }, stored).allocation,
    stored.allocation,
  );
  assert.throws(
    () => refuseMismatchedPost({ client: 0, researcher: 10000, editor: 0 }, stored),
    /does not match the stored GenLayer verdict/,
  );
});

test("explorer receipts that failed or are not judge are ignored", () => {
  const json = JSON.stringify(STORED);
  const result = Buffer.from(`\0${json}`).toString("base64");
  const fail = Buffer.from("exit_code 1").toString("base64");
  const judgeCall = Buffer.from("judge").toString("base64");
  const openCall = Buffer.from("open_case").toString("base64");
  const stored = verdictFromExplorerTxs({
    transactions: [
      {
        data: { calldata: openCall },
        consensus_data: {
          leader_receipt: [{ execution_result: "SUCCESS", result: result, calldata: openCall }],
        },
      },
      {
        data: { calldata: judgeCall },
        consensus_data: {
          leader_receipt: [{ execution_result: "ERROR", result: fail, calldata: judgeCall }],
        },
      },
      {
        data: { calldata: judgeCall },
        consensus_data: {
          leader_receipt: [{ execution_result: "SUCCESS", result, calldata: judgeCall }],
        },
      },
    ],
  });
  assert.deepEqual(stored.allocation, { client: 4000, researcher: 4000, editor: 2000 });
});

test("missing explorer judge leaves the room unsigned", () => {
  assert.throws(() => verdictFromExplorerTxs({ transactions: [] }), /stored no verdict/);
  const session = disputedRoom();
  assert.throws(() => session.adoptVerdict(localVerdict()), /already stored/);
  assert.equal(session.snapshot().verdict, null);
  assert.equal(session.selfDeal().ok, false);
  assert.equal(session.tryClose().ok, false);
  assert.equal(session.snapshot().allocation.client, 10000);
});

test("Yellow operate and close use the stored table, not a fabricated one", () => {
  const session = disputedRoom();
  const stored = parseStoredVerdict(STORED);
  session.adoptVerdict(stored);
  assert.equal(session.snapshot().phase, "judged");
  assert.equal(session.selfDeal().ok, false);
  assert.equal(session.tryClose().ok, false);
  assert.equal(session.settle().ok, true);
  assert.deepEqual(session.snapshot().allocation, stored.allocation);
  assert.equal(session.close().ok, true);
  assert.equal(session.snapshot().closed, true);
});
