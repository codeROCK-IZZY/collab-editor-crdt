# Evaluation results

500 seeds per cell. Node v22.8.0.

## Random editing sessions (3 replicas, 40 rounds, inserts and deletes)

| Design | Network | Converged | Keystrokes nobody deleted that are on every replica |
|---|---|---|---|
| Fugue (this project) | fifo | 100% | 100% |
| RGA | fifo | 100% | 100% |
| Positional ops, no transformation | fifo | 0% | 72.1% |
| Last writer wins (whole document) | fifo | 100% | 39.2% |
| Fugue (this project) | reorder | 100% | 100% |
| RGA | reorder | 100% | 100% |
| Positional ops, no transformation | reorder | 0% | 71.8% |
| Last writer wins (whole document) | reorder | 100% | 42.5% |

## Concurrent words typed into the same place

| Design | Typing | Replicas | Converged | Every word intact | No keystroke lost |
|---|---|---|---|---|---|
| Fugue (this project) | forward | 2 | 100% | 100% | 100% |
| RGA | forward | 2 | 100% | 100% | 100% |
| Positional ops, no transformation | forward | 2 | 0% | 0% | 100% |
| Last writer wins (whole document) | forward | 2 | 100% | 0% | 0% |
| Fugue (this project) | forward | 3 | 100% | 100% | 100% |
| RGA | forward | 3 | 100% | 100% | 100% |
| Positional ops, no transformation | forward | 3 | 0% | 0% | 100% |
| Last writer wins (whole document) | forward | 3 | 100% | 0% | 0% |
| Fugue (this project) | backward | 2 | 100% | 100% | 100% |
| RGA | backward | 2 | 100% | 0% | 100% |
| Positional ops, no transformation | backward | 2 | 0% | 0% | 100% |
| Last writer wins (whole document) | backward | 2 | 100% | 0% | 0% |
| Fugue (this project) | backward | 3 | 100% | 100% | 100% |
| RGA | backward | 3 | 100% | 0% | 100% |
| Positional ops, no transformation | backward | 3 | 0% | 0% | 100% |
| Last writer wins (whole document) | backward | 3 | 100% | 0% | 0% |

## Throughput (single thread, O(n) per operation)

| Algorithm | Document size | Local inserts/s | Remote inserts/s | JSON bytes per insert |
|---|---|---|---|---|
| fugue | 5000 | 202967 | 387904 | 113 |
| rga | 5000 | 211003 | 525735 | 102 |
| fugue | 20000 | 25648 | 125214 | 115 |
| rga | 20000 | 41069 | 165662 | 104 |
