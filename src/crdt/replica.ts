// A Replica wraps a sequence CRDT with what a real network needs: operations can arrive out of
// order, twice, or before the character they refer to. Duplicates are ignored, and an
// operation whose dependencies are missing waits in a buffer until they arrive.

import { Fugue } from "./fugue.js";
import { RGA } from "./rga.js";
import { idKey, type Op, type Sequence } from "./types.js";

export type Algorithm = "fugue" | "rga";

export function createSequence(algorithm: Algorithm, replica: string): Sequence {
  return algorithm === "fugue" ? new Fugue(replica) : new RGA(replica);
}

export class Replica {
  readonly seq: Sequence;
  private readonly seen = new Set<string>();
  private pending: Op[] = [];
  /** Every operation this replica has, local or remote, in the order it applied them. */
  readonly log: Op[] = [];

  constructor(
    algorithm: Algorithm,
    readonly name: string,
  ) {
    this.seq = createSequence(algorithm, name);
  }

  insert(index: number, text: string): Op[] {
    return this.record(this.seq.insert(index, text));
  }

  delete(index: number, length: number): Op[] {
    return this.record(this.seq.delete(index, length));
  }

  private record(ops: Op[]): Op[] {
    for (const op of ops) {
      this.seen.add(idKey(op.id));
      this.log.push(op);
    }
    return ops;
  }

  /** Deliver a remote operation. Returns the operations that were applied as a result. */
  receive(op: Op): Op[] {
    if (this.seen.has(idKey(op.id))) return [];
    this.pending.push(op);
    const applied: Op[] = [];
    let progress = true;
    while (progress) {
      progress = false;
      const waiting: Op[] = [];
      for (const p of this.pending) {
        if (this.seen.has(idKey(p.id))) continue;
        if (this.seq.apply(p)) {
          this.seen.add(idKey(p.id));
          this.log.push(p);
          applied.push(p);
          progress = true;
        } else {
          waiting.push(p);
        }
      }
      this.pending = waiting;
    }
    return applied;
  }

  get buffered(): number {
    return this.pending.length;
  }

  text(): string {
    return this.seq.text();
  }
}
