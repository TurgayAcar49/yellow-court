---
name: yellow-court
description: Run the Yellow Court demo. Use when an agent must reproduce the Internet Court partner demo that settles a three-agent Yellow room only after a GenLayer verdict.
---

# Yellow Court

Three agents share one Yellow app session. The client deposits a pool. The researcher delivers a memo, the editor checks it, and the client disputes it. Yellow can keep the funds and count signatures. It cannot decide whether the memo met the brief. A GenLayer Intelligent Contract does that. The three signers refuse every allocation except the one the verdict names, so the room cannot close without it.

## Reproduce the local run

From this repository, on Node 22.18 or newer:

```bash
npm test
npm run demo
npm run serve
```

No packages are required for this local run. Install `genlayer-js` only when calling a deployed contract, and `@yellow-org/sdk` plus `decimal.js` only when settling on a Yellow node.

Open `http://127.0.0.1:4173`. Advance with **Open the room**. Before the jury step, **Try to close** and **Researcher takes the pool** must leave the balances unchanged.

The local jury is a deterministic reading of the payment table in `src/case.ts`. The docket labels it `local-rubric`. Do not describe that result as GenLayer consensus.

## Use the GenLayer contract

1. Deploy `contracts/delivery_court.py` to Studionet or a local Studio.
2. Put the address and a funded private key in `.env` (see `.env.example`).
3. Restart `npm run serve` and file a fresh case. `judge` calls the contract once. A second case needs a new deployment because the contract stores one case.

The UI badge switches to GenLayer only after `POST /api/verdict` reads the stored split from the contract's Studio explorer receipt. Numbers in the browser request are ignored, and a mismatch is rejected.

## Use a Yellow sandbox

Set the Yellow variables in `.env`. Then, from a small script, call `settleVerdictOnYellow` in `src/yellowLive.ts` with the verdict allocation. The function checks the client balance and stops if it is short. It does not fund accounts. Three keys in one process is a local test only.

## What failure looks like

- Close or operate before a verdict: signed weight stays below 3 and the ledger does not change.
- A split other than the verdict: client and editor refuse.
- Close that does not restate the current allocation: rejected before anyone is asked to sign.
- An allocation that does not sum to the pool: the contract refuses to store it.
