export const CASE_ID = "yellow-court-brief";

export const POOL = 10_000;

export const EDITOR_FEE = 2_000;

export const PARTIES = {
  client: "0x1111111111111111111111111111111111111111",
  researcher: "0x2222222222222222222222222222222222222222",
  editor: "0x3333333333333333333333333333333333333333",
} as const;

export type Role = keyof typeof PARTIES;

export interface ChecklistPoint {
  id: string;
  requirement: string;
  memoPhrase: string;
  weight: number;
}

export const CHECKLIST: readonly ChecklistPoint[] = [
  {
    id: "no-dispute",
    requirement:
      "The memo must state that a Yellow app session has no dispute mechanism, challenge, or timeout of its own.",
    memoPhrase: "no dispute mechanism",
    weight: 4_000,
  },
  {
    id: "node-liveness",
    requirement:
      "The memo must state that the Yellow node is trusted for liveness and honest relay.",
    memoPhrase: "trusted for liveness",
    weight: 4_000,
  },
];

const table = CHECKLIST.map(
  (point) =>
    `- ${point.id} (${point.weight} units to the researcher): ${point.requirement} Presence is decided by whether the memo contains the phrase "${point.memoPhrase}".`,
).join("\n");

export const AGREEMENT = `Three agents share one Yellow app session.
The client deposits ${POOL} units. The researcher writes a memo. The editor checks it.
The session has no dispute mechanism. Before anyone deposits, the three agree to sign only the allocation a GenLayer verdict names. They will not sign any other split, including a full refund.

Payment table. Apply it exactly. Do not invent a different formula.
${table}
- Editor fee (${EDITOR_FEE} units): pay the editor only if the editor note correctly says, for every point, whether it is present or absent. The note must contain a line "point <id>: present" or "point <id>: absent" for each id above. If either line is missing, contradictory, or wrong, the editor is paid 0 and those ${EDITOR_FEE} units stay with the client.
- Client units = ${POOL} minus researcher units minus editor units.
- The three integers must be zero or greater and must sum to ${POOL}.`;

export const MEMO = `Yellow app sessions let several agents pool a balance and co-sign every reallocation. A Yellow app session has no dispute mechanism, challenge, or timeout of its own. If the parties disagree, the funds stay in the room until they co-sign something. This memo stops there.`;

export const EDITOR_NOTE = `point no-dispute: present
point node-liveness: absent
The memo states that the session cannot adjudicate a dispute. It never states that the Yellow node is trusted for liveness.`;

export const DISPUTE = `The brief required both points. The memo covers only the missing dispute mechanism. Do not pay the full pool for a half delivery.`;

export const TERM =
  "Sign only the allocation named by the GenLayer verdict for this case. Do not sign a close or a reallocation before that verdict exists.";
