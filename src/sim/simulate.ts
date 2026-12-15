// Simulated editing sessions: replicas edit concurrently and exchange operations over a network
// that delays, reorders and duplicates messages. Every inserted character is a distinct code
// point, so the final text says exactly which keystrokes survived and where they ended up.

import { LastWriterWins, Positional, type PositionalOp, type Snapshot } from "../crdt/baselines.js";
import { Replica, type Algorithm } from "../crdt/replica.js";
import type { Op } from "../crdt/types.js";

export type Design = Algorithm | "positional" | "lww";
export const DESIGNS: Design[] = ["fugue", "rga", "positional", "lww"];

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Unique characters: one code point per keystroke, from the CJK block (20,000 of them). */
export class Keys {
  private next = 0x4e00;
  take(n: number): string {
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCodePoint(this.next++);
    return s;
  }
}

/** A replica of any design behind one interface, so the simulator treats them alike. */
interface Peer {
  text(): string;
  insert(index: number, text: string): unknown[];
  delete(index: number, length: number): unknown[];
  receive(msg: unknown): void;
}

function makePeer(design: Design, name: string): Peer {
  if (design === "fugue" || design === "rga") {
    const r = new Replica(design, name);
    return {
      text: () => r.text(),
      insert: (i, t) => r.insert(i, t),
      delete: (i, n) => r.delete(i, n),
      receive: (m) => void r.receive(m as Op),
    };
  }
  if (design === "positional") {
    const p = new Positional(name);
    return {
      text: () => p.text(),
      insert: (i, t) => p.insert(i, t),
      delete: (i, n) => p.delete(i, n),
      receive: (m) => p.apply(m as PositionalOp),
    };
  }
  const l = new LastWriterWins(name);
  return {
    text: () => l.text(),
    insert: (i, t) => [l.edit(i, t)],
    delete: (i, n) => [l.edit(i, "", n)],
    receive: (m) => l.apply(m as Snapshot),
  };
}

interface Message {
  to: number;
  msg: unknown;
  at: number;
  seq: number;
}

/**
 * Network with a random delay per message. "fifo" keeps each sender's messages in order and
 * delivers each once, as a relay server over TCP does. "reorder" lets messages overtake each
 * other and delivers 10% of them twice, as peer-to-peer gossip can.
 */
export type NetworkMode = "fifo" | "reorder";

class Network {
  private queue: Message[] = [];
  private seq = 0;
  private readonly last = new Map<string, number>();
  constructor(
    private readonly random: () => number,
    private readonly maxDelay: number,
    private readonly mode: NetworkMode,
  ) {}
  send(from: number, peers: number, msgs: unknown[], now: number): void {
    for (const msg of msgs) {
      for (let to = 0; to < peers; to++) {
        if (to === from) continue;
        let at = now + 1 + Math.floor(this.random() * this.maxDelay);
        if (this.mode === "fifo") {
          const ch = `${from}>${to}`;
          at = Math.max(at, this.last.get(ch) ?? 0);
          this.last.set(ch, at);
        }
        this.queue.push({ to, msg, at, seq: this.seq++ });
        if (this.mode === "reorder" && this.random() < 0.1) {
          this.queue.push({ to, msg, at: now + 1 + Math.floor(this.random() * this.maxDelay), seq: this.seq++ });
        }
      }
    }
  }
  private order(ms: Message[]): Message[] {
    if (this.mode === "fifo") return ms.sort((a, b) => a.at - b.at || a.seq - b.seq);
    return ms.sort(() => this.random() - 0.5);
  }
  due(now: number): Message[] {
    const ready = this.queue.filter((m) => m.at <= now);
    this.queue = this.queue.filter((m) => m.at > now);
    return this.order(ready);
  }
  drain(): Message[] {
    const all = this.order(this.queue);
    this.queue = [];
    return all;
  }
}

export interface SessionResult {
  converged: boolean;
  typed: number; // characters inserted
  survivedEverywhere: number; // inserted, never deleted, and present on every replica
  expectedSurvivors: number; // inserted characters nobody deleted (insert-only sessions: all)
}

/**
 * A random session: `peers` replicas, `steps` rounds; in each round each replica may type a
 * word, delete a few characters or do nothing. Messages take up to `maxDelay` rounds.
 */
export function randomSession(
  design: Design,
  seed: number,
  opts: { peers?: number; steps?: number; maxDelay?: number; deletes?: boolean; network?: NetworkMode } = {},
): SessionResult {
  const { peers = 3, steps = 40, maxDelay = 6, deletes = true, network = "fifo" } = opts;
  const random = rng(seed);
  const keys = new Keys();
  const reps = Array.from({ length: peers }, (_, i) => makePeer(design, `r${i}`));
  const net = new Network(random, maxDelay, network);
  let typed = 0;
  const deleted = new Set<string>(); // characters someone deleted (concurrent deletes count once)
  for (let t = 0; t < steps; t++) {
    for (const m of net.due(t)) reps[m.to]!.receive(m.msg);
    reps.forEach((rep, i) => {
      const r = random();
      const len = rep.text().length;
      if (r < 0.45) {
        const word = keys.take(1 + Math.floor(random() * 5));
        typed += [...word].length;
        net.send(i, peers, rep.insert(Math.floor(random() * (len + 1)), word), t);
      } else if (deletes && r < 0.6 && len > 0) {
        const n = 1 + Math.floor(random() * Math.min(3, len));
        const at = Math.floor(random() * (len - n + 1));
        for (const ch of [...rep.text()].slice(at, at + n)) deleted.add(ch);
        net.send(i, peers, rep.delete(at, n), t);
      }
    });
  }
  for (const m of net.drain()) reps[m.to]!.receive(m.msg);
  const texts = reps.map((r) => r.text());
  const converged = texts.every((x) => x === texts[0]);
  const present = texts.map((x) => new Set([...x]));
  let everywhere = 0;
  for (const ch of present[0]!) if (present.every((s) => s.has(ch))) everywhere++;
  return { converged, typed, survivedEverywhere: everywhere, expectedSurvivors: typed - deleted.size };
}

export interface InterleaveResult {
  converged: boolean;
  /** Every replica's word is one contiguous run in the final text. */
  wordsIntact: boolean;
  /** Every typed character survived. */
  nothingLost: boolean;
}

/**
 * Concurrent words: each replica, offline, types a word into the same place in a shared
 * sentence, forwards (cursor moves right after each key) or backwards (each key typed before
 * the previous one). Then everyone syncs.
 */
export function concurrentWords(
  design: Design,
  seed: number,
  mode: "forward" | "backward",
  peers = 2,
  wordLength = 6,
): InterleaveResult {
  const random = rng(seed);
  const keys = new Keys();
  const reps = Array.from({ length: peers }, (_, i) => makePeer(design, `r${i}`));
  // Shared starting text, typed by r0 and delivered to everyone.
  const base = keys.take(8);
  for (const m of reps[0]!.insert(0, base)) for (let j = 1; j < peers; j++) reps[j]!.receive(m);
  const at = 1 + Math.floor(random() * (base.length - 1));
  const words: string[] = [];
  const outbox: unknown[][] = reps.map(() => []);
  reps.forEach((rep, i) => {
    const word = keys.take(wordLength);
    words.push(word);
    const chars = [...word];
    if (mode === "forward") chars.forEach((c, k) => outbox[i]!.push(...rep.insert(at + k, c)));
    else [...chars].reverse().forEach((c) => outbox[i]!.push(...rep.insert(at, c)));
  });
  // Sync: each replica receives the others' operations, each sender's in order, senders
  // interleaved at random.
  reps.forEach((rep, to) => {
    const queues = outbox.map((ops, from) => (from === to ? [] : [...ops]));
    while (queues.some((q) => q.length > 0)) {
      const live = queues.filter((q) => q.length > 0);
      rep.receive(live[Math.floor(random() * live.length)]!.shift());
    }
  });
  const texts = reps.map((r) => r.text());
  const final = texts[0]!;
  const wordsIntact = words.every((w) => final.includes(w));
  const nothingLost = [...words.join("")].every((c) => final.includes(c));
  return { converged: texts.every((x) => x === final), wordsIntact, nothingLost };
}
