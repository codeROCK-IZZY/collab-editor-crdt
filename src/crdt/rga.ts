// RGA, the Replicated Growable Array (Roh et al., 2011), the algorithm behind most early
// collaborative editors. Each character is inserted after its left neighbour. Concurrent
// inserts after the same neighbour are ordered by id, newest first, using a Lamport clock so
// that a character always has a larger id than the one it was inserted after.
//
// It converges, but when two people type backwards (each new character at the start of what
// they just typed, as when correcting the start of a word) their characters interleave.

import { compareIds, idKey, type DeleteOp, type Id, type InsertOp, type Op, type Sequence } from "./types.js";

interface Item {
  id: Id;
  char: string;
  deleted: boolean;
}

export class RGA implements Sequence {
  private items: Item[] = [];
  private readonly index = new Map<string, Item>();
  private clock = 0;

  constructor(readonly replica: string) {}

  has(id: Id): boolean {
    return this.index.has(idKey(id));
  }

  text(): string {
    let s = "";
    for (const it of this.items) if (!it.deleted) s += it.char;
    return s;
  }

  visibleIds(): Id[] {
    return this.items.filter((i) => !i.deleted).map((i) => i.id);
  }

  private positionOfVisible(index: number): number {
    let seen = 0;
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i]!.deleted) continue;
      if (seen === index) return i;
      seen++;
    }
    return this.items.length;
  }

  insert(index: number, text: string): Op[] {
    const ops: Op[] = [];
    let pos = this.positionOfVisible(index);
    for (const char of text) {
      const left = pos > 0 ? this.items[pos - 1]!.id : null;
      const right = pos < this.items.length ? this.items[pos]!.id : null;
      const op: InsertOp = { kind: "ins", id: { r: this.replica, c: ++this.clock }, char, left, right };
      this.integrate(op);
      ops.push(op);
      pos++;
    }
    return ops;
  }

  delete(index: number, length: number): Op[] {
    return this.visibleIds()
      .slice(index, index + length)
      .map((target) => {
        const op: DeleteOp = { kind: "del", id: { r: this.replica, c: ++this.clock }, target };
        this.apply(op);
        return op;
      });
  }

  apply(op: Op): boolean {
    this.clock = Math.max(this.clock, op.id.c);
    if (op.kind === "del") {
      const it = this.index.get(idKey(op.target));
      if (!it) return false;
      it.deleted = true;
      return true;
    }
    if (this.has(op.id)) return true;
    if (op.left && !this.has(op.left)) return false;
    this.integrate(op);
    return true;
  }

  private integrate(op: InsertOp): void {
    let pos = op.left ? this.items.indexOf(this.index.get(idKey(op.left))!) + 1 : 0;
    // Skip concurrent inserts after the same neighbour that win (larger id), together with
    // everything inserted after them: those all carry larger ids too.
    while (pos < this.items.length && compareIds(this.items[pos]!.id, op.id) > 0) pos++;
    const item: Item = { id: op.id, char: op.char, deleted: false };
    this.items.splice(pos, 0, item);
    this.index.set(idKey(op.id), item);
  }
}
