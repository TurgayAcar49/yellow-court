# Yellow Court

A GenLayer Mission 101 demo for [Internet Court](https://internetcourt.org/). Three agents share one [Yellow](https://www.yellow.org/) settlement room. The room can hold a pooled balance and require every signature. It cannot decide whether the delivered work met the brief. A GenLayer Intelligent Contract decides that, and the room will not close on any other split.

This is a working integration, not a product.

## The case

The client deposits 10,000 units and hires a researcher and an editor.

The brief has two required points:

1. A Yellow app session has no dispute mechanism, challenge, or timeout of its own.
2. The Yellow node is trusted for liveness and honest relay.

The scripted memo states the first and omits the second. The editor catches that. The payment table in the agreement then pays:

| Party | Units |
| --- | ---: |
| Researcher | 4,000 |
| Editor | 2,000 |
| Client, refunded | 4,000 |

## Why GenLayer is load-bearing

Before the deposit, the three agents agree to a term: sign only the allocation a GenLayer verdict names. Each has signature weight 1, and the quorum is 3.

- A close before the verdict gets signed weight 0.
- A researcher who signs themselves the whole pool still loses. The other two refuse, and weight 1 is not quorum.
- After the verdict, a close is refused until an operate has written that exact split into the ledger.
- The close that finally releases funds restates the verdict and nothing else.

Take the jury away and the honest signers have nothing they are willing to sign. The funds stay in the room. That is the gap Yellow documents: a session has no dispute mechanism of its own.

## Trust boundary

No agent in the room can take another agent's units. Every change needs all three signatures. The Yellow node is still trusted for liveness and honest relay. Funds become enforceable on-chain only once a close releases them back to each channel. The client's deposit is the most the client can lose.

## Run it

Node 22.18 or newer. The local demo has no install.

```bash
npm test
npm run demo
npm run serve
```

The interface is at [http://127.0.0.1:4173](http://127.0.0.1:4173). The header shows Internet Court, GenLayer, and Yellow. Advance the docket with the dark button. Use **Try to close** and **Researcher takes the pool** before the jury step and watch the balances stay put.

`npm run demo` prints the same story in the terminal and exits non-zero if a refusal fails to hold.

## What is local, and what is the chain

The default run is reproducible with no keys and no faucet.

- The room is a local ledger that enforces Yellow's unanimous quorum, constant-sum operate, and exact-restate close.
- The jury is a local reading of the same payment table the agreement gives the contract. The docket says so. It is not labeled as GenLayer consensus.

To record a real consensus verdict, deploy [`contracts/delivery_court.py`](contracts/delivery_court.py) and set `GENLAYER_CONTRACT` (see [`.env.example`](.env.example)). The browser wallet files the case and calls `judge`. `POST /api/verdict` then discards any split in the request body and reads the stored table from the Studio explorer receipt for that contract. Yellow sign, operate, and close use only that table. An empty stored verdict, a fabricated allocation, and a close that restates any other split all fail.

The contract asks the validators to apply the agreement's table, and it refuses to store a split that does not sum to the pool.

```bash
npm install -g genlayer
genlayer network set studionet
genlayer deploy --contract contracts/delivery_court.py
```

One deployment holds one case. Deploy again for another run.

To move the same split on a Yellow sandbox, install `@yellow-org/sdk` and `decimal.js`, set the `YELLOW_*` variables, and call `settleVerdictOnYellow` from [`src/yellowLive.ts`](src/yellowLive.ts). It checks the client balance first and does not fund the account. Holding the three keys in one process is a local test only.

## Video

Forty-five seconds, in this order:

1. The three header marks, then the open room.
2. The deposit, the memo, the editor's check, and the dispute.
3. **Try to close** and **Researcher takes the pool**. The balances do not move.
4. The jury stamp and the 4,000 / 2,000 / 4,000 split.
5. The three signatures, the ledger update, and the close.

## Layout

| Path | What it is |
| --- | --- |
| `contracts/delivery_court.py` | GenLayer jury |
| `src/session.ts` | Room, term, and docket steps |
| `src/policy.ts` | Who signs, and who refuses |
| `src/yellowLive.ts` | Sandbox open, deposit, operate, close |
| `src/genlayer.ts` | Optional private-key path that files the case and reads `get_verdict` |
| `src/onchain.ts` | Reads the stored verdict from Studio explorer; rejects a browser override |
| `SKILL.md` | How another agent reproduces the run |
