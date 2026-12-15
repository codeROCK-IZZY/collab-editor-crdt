// Shared types for the sequence CRDTs.

/** Unique, immutable identity of one inserted character: (replica, counter). */
export interface Id {
  readonly r: string;
  readonly c: number;
}

export const idKey = (id: Id): string => `${id.c}@${id.r}`;

/** Total order on ids: counter first, then replica name. Used to order concurrent siblings. */
export function compareIds(a: Id, b: Id): number {
  if (a.c !== b.c) return a.c - b.c;
  return a.r < b.r ? -1 : a.r > b.r ? 1 : 0;
}

/**
 * An insert names the character's neighbours at the moment it was typed: the element to its
 * left and the element to its right in the full sequence, deleted elements included. RGA uses
 * the left one. Fugue also records `side`, the decision the typing replica made: "R" means
 * "right child of `left`", "L" means "left child of `right`". The decision travels with the
 * operation because other replicas may already hold concurrent children and would decide
 * differently.
 */
export interface InsertOp {
  readonly kind: "ins";
  readonly id: Id;
  readonly char: string;
  readonly left: Id | null;
  readonly right: Id | null;
  readonly side?: "L" | "R";
}

export interface DeleteOp {
  readonly kind: "del";
  readonly id: Id; // identity of the delete itself (for deduplication)
  readonly target: Id;
}

export type Op = InsertOp | DeleteOp;

/** A replicated sequence of characters. */
export interface Sequence {
  readonly replica: string;
  /** Insert text at a visible index; returns the operations to broadcast. */
  insert(index: number, text: string): Op[];
  /** Delete `length` visible characters from index; returns the operations to broadcast. */
  delete(index: number, length: number): Op[];
  /**
   * Apply a remote operation. Returns false when it cannot be applied yet because an element
   * it refers to has not arrived; the caller retries later (see Replica).
   */
  apply(op: Op): boolean;
  text(): string;
  /** Ids of the visible characters, in order. */
  visibleIds(): Id[];
  has(id: Id): boolean;
}
