// Runs the evaluation and writes eval/reports/results.json and summary.md.
//   npm run eval            full run (500 seeds per cell)
//   npm run eval -- --quick --gate   CI: fewer seeds, exit 1 if a CRDT guarantee breaks

import { mkdirSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { Replica, type Algorithm } from "../crdt/replica.js";
import type { Op } from "../crdt/types.js";
import { concurrentWords, DESIGNS, randomSession, type Design, type NetworkMode } from "./simulate.js";

const quick = process.argv.includes("--quick");
const gate = process.argv.includes("--gate");
const SEEDS = quick ? 100 : 500;
const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((1000 * n) / d) / 10);

const NAMES: Record<Design, string> = {
  fugue: "Fugue (this project)",
  rga: "RGA",
  positional: "Positional ops, no transformation",
  lww: "Last writer wins (whole document)",
};

interface SessionRow {
  design: Design;
  network: NetworkMode;
  sessions: number;
  converged_pct: number;
  survived_pct: number;
}

function sessions(): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const network of ["fifo", "reorder"] as const) {
    for (const design of DESIGNS) {
      let converged = 0;
      let survived = 0;
      let expected = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const r = randomSession(design, seed, { network });
        if (r.converged) converged++;
        survived += Math.min(r.survivedEverywhere, r.expectedSurvivors);
        expected += r.expectedSurvivors;
      }
      rows.push({
        design,
        network,
        sessions: SEEDS,
        converged_pct: pct(converged, SEEDS),
        survived_pct: pct(survived, expected),
      });
    }
  }
  return rows;
}

interface WordsRow {
  design: Design;
  mode: "forward" | "backward";
  peers: number;
  trials: number;
  converged_pct: number;
  words_intact_pct: number;
  nothing_lost_pct: number;
}

function words(): WordsRow[] {
  const rows: WordsRow[] = [];
  for (const mode of ["forward", "backward"] as const) {
    for (const peers of [2, 3]) {
      for (const design of DESIGNS) {
        let c = 0;
        let w = 0;
        let n = 0;
        for (let seed = 1; seed <= SEEDS; seed++) {
          const r = concurrentWords(design, seed, mode, peers);
          if (r.converged) c++;
          if (r.converged && r.wordsIntact) w++;
          if (r.nothingLost) n++;
        }
        rows.push({
          design,
          mode,
          peers,
          trials: SEEDS,
          converged_pct: pct(c, SEEDS),
          words_intact_pct: pct(w, SEEDS),
          nothing_lost_pct: pct(n, SEEDS),
        });
      }
    }
  }
  return rows;
}

interface PerfRow {
  algorithm: Algorithm;
  chars: number;
  local_ops_per_sec: number;
  remote_ops_per_sec: number;
  bytes_per_insert_op: number;
}

function perf(): PerfRow[] {
  const rows: PerfRow[] = [];
  for (const chars of quick ? [5_000] : [5_000, 20_000]) {
    for (const algorithm of ["fugue", "rga"] as Algorithm[]) {
      // Typing with occasional cursor jumps: 90% of keys go right after the previous one.
      const a = new Replica(algorithm, "a");
      const ops: Op[] = [];
      let cursor = 0;
      let x = 12345;
      const rand = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
      const t0 = performance.now();
      for (let i = 0; i < chars; i++) {
        if (rand() < 0.1) cursor = Math.floor(rand() * (i + 1));
        ops.push(...a.insert(cursor, "x"));
        cursor++;
      }
      const t1 = performance.now();
      const b = new Replica(algorithm, "b");
      for (const op of ops) b.receive(op);
      const t2 = performance.now();
      if (b.text() !== a.text()) throw new Error("perf replicas diverged");
      rows.push({
        algorithm,
        chars,
        local_ops_per_sec: Math.round(chars / ((t1 - t0) / 1000)),
        remote_ops_per_sec: Math.round(chars / ((t2 - t1) / 1000)),
        bytes_per_insert_op: Math.round(JSON.stringify(ops).length / ops.length),
      });
    }
  }
  return rows;
}

const results = { seeds: SEEDS, node: process.version, sessions: sessions(), words: words(), perf: perf() };
mkdirSync("eval/reports", { recursive: true });
writeFileSync("eval/reports/results.json", JSON.stringify(results, null, 2) + "\n");

const md: string[] = ["# Evaluation results", "", `${SEEDS} seeds per cell. Node ${process.version}.`, ""];
md.push("## Random editing sessions (3 replicas, 40 rounds, inserts and deletes)", "");
md.push("| Design | Network | Converged | Keystrokes nobody deleted that are on every replica |", "|---|---|---|---|");
for (const r of results.sessions)
  md.push(`| ${NAMES[r.design]} | ${r.network} | ${r.converged_pct}% | ${r.survived_pct}% |`);
md.push("", "## Concurrent words typed into the same place", "");
md.push(
  "| Design | Typing | Replicas | Converged | Every word intact | No keystroke lost |",
  "|---|---|---|---|---|---|",
);
for (const r of results.words)
  md.push(
    `| ${NAMES[r.design]} | ${r.mode} | ${r.peers} | ${r.converged_pct}% | ${r.words_intact_pct}% | ${r.nothing_lost_pct}% |`,
  );
md.push("", "## Throughput (single thread, O(n) per operation)", "");
md.push(
  "| Algorithm | Document size | Local inserts/s | Remote inserts/s | JSON bytes per insert |",
  "|---|---|---|---|---|",
);
for (const r of results.perf)
  md.push(
    `| ${r.algorithm} | ${r.chars} | ${r.local_ops_per_sec} | ${r.remote_ops_per_sec} | ${r.bytes_per_insert_op} |`,
  );
writeFileSync("eval/reports/summary.md", md.join("\n") + "\n");
console.log(md.join("\n"));

if (gate) {
  const problems: string[] = [];
  for (const r of results.sessions)
    if ((r.design === "fugue" || r.design === "rga") && (r.converged_pct < 100 || r.survived_pct < 100))
      problems.push(`${r.design} ${r.network}: converged ${r.converged_pct}%, survived ${r.survived_pct}%`);
  for (const r of results.words)
    if (r.design === "fugue" && r.words_intact_pct < 100)
      problems.push(`fugue ${r.mode} ${r.peers}: words intact ${r.words_intact_pct}%`);
  if (problems.length) {
    console.error("GATE FAILED\n" + problems.join("\n"));
    process.exit(1);
  }
  console.log("gate: passed");
}
