// Fugue (Weidner, Gentle and Kleppmann, "The Art of the Fugue", 2023): a tree of characters
// whose in-order traversal is the document. Each character is a left or right child of
// another, and siblings on the same side are ordered by id.
//
// To insert between neighbours a and b: if a has no right children, the new character becomes
// a's right child; otherwise it becomes b's left child. (When a has right children, b is the
// leftmost node of a's right subtree, so b has no left children yet.) This rule keeps runs of
// text typed concurrently by different people from interleaving, whether they type forwards
// or backwards, which is the property RGA lacks.
//
// The traversal is kept as an array, so local edits and remote inserts cost O(n). Production
// implementations use balanced trees and run-length encoding; this one is written to be read.

import { compareIds, idKey, type DeleteOp, type Id, type InsertOp, type Op, type Sequence } from "./types.js";

interface Node {
  id: Id;
  char: string;
  deleted: boolean;
  parent: Node | null;
  side: "L" | "R";
  left: Node[]; // sorted by id
  right: Node[]; // sorted by id
}

const ROOT_ID: Id = { r: "", c: 0 };

export class Fugue implements Sequence {
  private readonly root: Node = { id: ROOT_ID, char: "", deleted: true, parent: null, side: "R", left: [], right: [] };
  private readonly nodes = new Map<string, Node>();
  /** In-order traversal, root excluded. */
  private order: Node[] = [];
  private counter = 0;

  constructor(readonly replica: string) {}

  has(id: Id): boolean {
    return this.nodes.has(idKey(id));
  }

  text(): string {
    let s = "";
    for (const n of this.order) if (!n.deleted) s += n.char;
    return s;
  }

  visibleIds(): Id[] {
    return this.order.filter((n) => !n.deleted).map((n) => n.id);
  }

  /** Position in `order` of the visible character at `index` (order.length if past the end). */
  private positionOfVisible(index: number): number {
    let seen = 0;
    for (let i = 0; i < this.order.length; i++) {
      if (this.order[i]!.deleted) continue;
      if (seen === index) return i;
      seen++;
    }
    return this.order.length;
  }

  insert(index: number, text: string): Op[] {
    const ops: Op[] = [];
    let pos = this.positionOfVisible(index); // insert before order[pos]
    for (const char of text) {
      const leftNode = pos > 0 ? this.order[pos - 1]! : this.root;
      const left = pos > 0 ? leftNode.id : null;
      const right = pos < this.order.length ? this.order[pos]!.id : null;
      // The Fugue rule, decided here, once: right child of the left neighbour if it has no
      // right children yet, otherwise left child of the right neighbour.
      const side = leftNode.right.length === 0 ? "R" : "L";
      const op: InsertOp = { kind: "ins", id: { r: this.replica, c: ++this.counter }, char, left, right, side };
      this.integrate(op);
      ops.push(op);
      pos++;
    }
    return ops;
  }

  delete(index: number, length: number): Op[] {
    const targets = this.visibleIds().slice(index, index + length);
    return targets.map((target) => {
      const op: DeleteOp = { kind: "del", id: { r: this.replica, c: ++this.counter }, target };
      this.apply(op);
      return op;
    });
  }

  apply(op: Op): boolean {
    this.counter = Math.max(this.counter, op.id.c);
    if (op.kind === "del") {
      const n = this.nodes.get(idKey(op.target));
      if (!n) return false;
      n.deleted = true;
      return true;
    }
    if (this.has(op.id)) return true;
    const parent = op.side === "L" ? op.right : op.left;
    if (parent && !this.has(parent)) return false;
    this.integrate(op);
    return true;
  }

  private integrate(op: InsertOp): void {
    const node: Node = { id: op.id, char: op.char, deleted: false, parent: null, side: "R", left: [], right: [] };
    if (op.side !== "L") {
      const a = op.left ? this.nodes.get(idKey(op.left))! : this.root;
      node.parent = a;
      node.side = "R";
      const k = insertSorted(a.right, node);
      const after = k > 0 ? lastInSubtree(a.right[k - 1]!) : a;
      this.order.splice(after === this.root ? 0 : this.order.indexOf(after) + 1, 0, node);
    } else {
      const b = this.nodes.get(idKey(op.right!))!;
      node.parent = b;
      node.side = "L";
      const k = insertSorted(b.left, node);
      const before = k + 1 < b.left.length ? firstInSubtree(b.left[k + 1]!) : b;
      this.order.splice(this.order.indexOf(before), 0, node);
    }
    this.nodes.set(idKey(op.id), node);
  }
}

function insertSorted(list: Node[], node: Node): number {
  let k = list.length;
  while (k > 0 && compareIds(list[k - 1]!.id, node.id) > 0) k--;
  list.splice(k, 0, node);
  return k;
}

function lastInSubtree(n: Node): Node {
  while (n.right.length > 0) n = n.right[n.right.length - 1]!;
  return n;
}

function firstInSubtree(n: Node): Node {
  while (n.left.length > 0) n = n.left[0]!;
  return n;
}
