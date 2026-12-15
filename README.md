# Collaborative text editing with a CRDT, measured

[![CI](https://github.com/codeROCK-IZZY/collab-editor-crdt/actions/workflows/ci.yml/badge.svg)](https://github.com/codeROCK-IZZY/collab-editor-crdt/actions/workflows/ci.yml)

Two people edit the same sentence while offline. When they reconnect, both documents must end up identical, nobody's typing may disappear, and a word one of them typed must not come out shuffled together with the other person's word. This repository implements **Fugue** (Weidner, Gentle and Kleppmann, 2023), a sequence CRDT built for exactly that. It compares Fugue with **RGA**, the algorithm most early collaborative editors used, and with the two approaches people usually try first. It also includes a small live editor: a relay server plus a browser client with an offline switch.

![Two windows edit offline, then merge](docs/images/demo.png)

_From the end-to-end test (`e2e/two-windows.mjs`), which drives two real browser windows: A adds "corner", B adds "new" and "morning", both offline. After reconnecting, both show the same sentence with all three edits._

## Results

500 simulated sessions per cell. Every keystroke is a distinct character, so the final text shows exactly which keystrokes survived and where they ended up.

**Random editing.** 3 replicas, 40 rounds of typing and deleting, messages delayed up to 6 rounds:

| Design                                              | Network                                  | Replicas converge | Keystrokes nobody deleted that are on every replica |
| --------------------------------------------------- | ---------------------------------------- | ----------------- | --------------------------------------------------- |
| **Fugue**                                           | in order (relay server)                  | **100%**          | **100%**                                            |
| **Fugue**                                           | reordered, 10% duplicated (peer to peer) | **100%**          | **100%**                                            |
| RGA                                                 | either                                   | 100%              | 100%                                                |
| Positional ops ("insert x at 5"), no transformation | in order                                 | 0%                | 72%                                                 |
| Last writer wins on the whole document              | in order                                 | 100%              | 39%                                                 |

**Concurrent words.** Each replica types a 6-letter word into the same spot in a shared sentence while offline, then they sync:

| Design           | Typed forwards               | Typed backwards (each key before the last, as when fixing the start of a word) |
| ---------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| **Fugue**        | **100%** of words intact     | **100%** of words intact                                                       |
| RGA              | 100%                         | **0%**: the letters of the two words alternate                                 |
| Positional ops   | 0% (replicas disagree)       | 0%                                                                             |
| Last writer wins | 0% (one word is thrown away) | 0%                                                                             |

Same result with 3 replicas. RGA's backward-typing failure is the interleaving anomaly described in the Fugue paper, and this reproduces it. If both people type their word backwards into "Meet at the cafe", RGA produces `Meet at the cornneewr  cafe`, and Fugue produces `Meet at the corner new cafe`. Fugue avoids it because each character records whether it hangs to the left or right of its neighbour, so a run of text typed in either direction stays one subtree.

## What it took to get right

- **The Fugue decision must travel with the operation.** My first version sent only an insert's left and right neighbours, and each replica decided "right child of the left neighbour, or left child of the right one" for itself. But a remote replica may already hold concurrent children the author never saw, so it can decide differently, and the replicas diverge. The side is now decided once, by the replica that typed the character, and sent with it (`InsertOp.side`).
- **Operations arrive before what they refer to.** On a reordering network, a delete can arrive before the insert it deletes, and an insert before its parent. `Replica` buffers such operations until their dependencies arrive, and drops duplicates by id. The property tests deliver operations in arbitrary permutations, with duplicates.
- **A metric bug.** The first check reported more surviving characters than there should have been (94 of an expected 90). The error was in my bookkeeping: two replicas deleting the same character at once were counted as two deletions. Deletions are now counted as a set.
- **Comparing fairly.** Positional operations need in-order delivery, so every design is measured on an in-order network as well as a reordering one. Positional ops still never converge, because each replica applies its own edits first.

## How it works

```
src/crdt/fugue.ts      Fugue: a tree of characters; the document is its in-order traversal
src/crdt/rga.ts        RGA: each character goes after its left neighbour; ties broken by Lamport id
src/crdt/replica.ts    duplicate suppression and causal buffering around either algorithm
src/crdt/baselines.ts  positional ops and whole-document last-writer-wins
src/sim/               the network simulator and the evaluation
src/server/server.ts   relay: appends operations to a log, fans them out over Server-Sent Events
src/client/main.ts     textarea binding: diff each input event into CRDT operations; keep the cursor
                       anchored to a character id when remote text arrives
```

The server doesn't understand the document: it stores and forwards operations, and the browsers merge them. It could be swapped for any message pipe, or for direct peer-to-peer links, since the CRDT tolerates reordering and duplicates. Details: [docs/DESIGN.md](docs/DESIGN.md).

```
npm install
npm start                  # http://localhost:8787, open it in two windows and press "Go offline" in both
npm test                   # property tests: convergence under any delivery order, single-user editing equals a plain string
npm run eval               # writes eval/reports/summary.md
node e2e/two-windows.mjs   # needs playwright-core
```

## Limitations

- Every operation costs O(n) in the document length. Inserts run at tens of thousands per second at 20,000 characters, which is fine for notes and far too slow for a book. Yjs, Automerge and Diamond Types use balanced trees and run-length encoding to make this O(log n).
- Deleted characters stay in memory as tombstones forever. There is no garbage collection.
- The operation log grows without bound, and a new browser replays all of it. There are no snapshots.
- One document, no authentication, no presence cursors, no rich text.
- The interleaving guarantee holds for runs typed by one person. Fugue doesn't promise anything about two people both moving their cursors around within the same word.

## License

MIT
