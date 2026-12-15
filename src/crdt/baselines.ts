// Two ways collaborative editing is often first attempted, used as baselines.

import type { Id } from "./types.js";

/**
 * Positional operations applied as they arrive: "insert 'x' at 5", "delete at 3". Without
 * transformation, the same operations applied in different orders give different documents.
 */
export type PositionalOp =
  { kind: "ins"; id: Id; index: number; char: string } | { kind: "del"; id: Id; index: number };

export class Positional {
  private chars: string[] = [];
  private seen = new Set<string>();
  private counter = 0;

  constructor(readonly replica: string) {}

  insert(index: number, text: string): PositionalOp[] {
    return [...text].map((char, i) => {
      const op: PositionalOp = { kind: "ins", id: { r: this.replica, c: ++this.counter }, index: index + i, char };
      this.apply(op);
      return op;
    });
  }

  delete(index: number, length: number): PositionalOp[] {
    const ops: PositionalOp[] = [];
    for (let i = 0; i < length && index < this.chars.length; i++) {
      const op: PositionalOp = { kind: "del", id: { r: this.replica, c: ++this.counter }, index };
      this.apply(op);
      ops.push(op);
    }
    return ops;
  }

  apply(op: PositionalOp): void {
    const key = `${op.id.c}@${op.id.r}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (op.kind === "ins") this.chars.splice(Math.min(op.index, this.chars.length), 0, op.char);
    else if (op.index < this.chars.length) this.chars.splice(op.index, 1);
  }

  text(): string {
    return this.chars.join("");
  }
}

/**
 * Last writer wins on the whole document: every edit sends the full text with a Lamport
 * timestamp, and a replica keeps the text with the highest one. It always converges, by
 * throwing away whatever the losing side typed.
 */
export interface Snapshot {
  text: string;
  ts: number;
  replica: string;
}

export class LastWriterWins {
  private state: Snapshot;

  constructor(readonly replica: string) {
    this.state = { text: "", ts: 0, replica: "" };
  }

  edit(index: number, insert: string, deleteCount = 0): Snapshot {
    const t = this.state.text;
    this.state = {
      text: t.slice(0, index) + insert + t.slice(index + deleteCount),
      ts: this.state.ts + 1,
      replica: this.replica,
    };
    return this.state;
  }

  apply(s: Snapshot): void {
    if (s.ts > this.state.ts || (s.ts === this.state.ts && s.replica > this.state.replica)) this.state = s;
  }

  text(): string {
    return this.state.text;
  }
}
