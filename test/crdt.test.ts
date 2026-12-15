import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Replica, type Algorithm } from "../src/crdt/replica.js";
import type { Op } from "../src/crdt/types.js";
import { concurrentWords, randomSession } from "../src/sim/simulate.js";

const algorithms: Algorithm[] = ["fugue", "rga"];

type Edit = { replica: number; insert: boolean; pos: number; text: string; len: number };

const edit = fc.record({
  replica: fc.integer({ min: 0, max: 2 }),
  insert: fc.boolean(),
  pos: fc.nat(),
  text: fc.string({ minLength: 1, maxLength: 4 }),
  len: fc.integer({ min: 1, max: 3 }),
});

function run(alg: Algorithm, edits: Edit[], order: number[]): string[] {
  const reps = [0, 1, 2].map((i) => new Replica(alg, `r${i}`));
  const outbox: Op[][] = [[], [], []];
  for (const e of edits) {
    const r = reps[e.replica]!;
    const len = r.text().length;
    const ops = e.insert ? r.insert(e.pos % (len + 1), e.text) : len > 0 ? r.delete(e.pos % len, e.len) : [];
    outbox[e.replica]!.push(...ops);
  }
  // Every replica receives everyone's operations in an arbitrary order (a permutation drawn by
  // fast-check), some of them twice.
  const all = outbox.flat();
  reps.forEach((r, i) => {
    const shuffled = all
      .map((op, k) => ({ op, key: order[(k + i * 7) % order.length] ?? k }))
      .sort((a, b) => a.key - b.key);
    for (const { op } of shuffled) r.receive(op);
    for (const { op } of shuffled.slice(0, 5)) r.receive(op);
  });
  return reps.map((r) => r.text());
}

describe.each(algorithms)("%s", (alg) => {
  it("matches a plain string when one person edits", () => {
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 60 }), (edits) => {
        const r = new Replica(alg, "solo");
        let model = "";
        for (const e of edits) {
          const len = [...model].length;
          const chars = [...model];
          if (e.insert) {
            const at = e.pos % (len + 1);
            r.insert(at, e.text);
            chars.splice(at, 0, ...e.text);
          } else if (len > 0) {
            const at = e.pos % len;
            r.delete(at, e.len);
            chars.splice(at, e.len);
          }
          model = chars.join("");
        }
        expect(r.text()).toBe(model);
      }),
      { numRuns: 300 },
    );
  });

  it("converges whatever order operations arrive in, with duplicates", () => {
    fc.assert(
      fc.property(
        fc.array(edit, { maxLength: 40 }),
        fc.array(fc.nat(1000), { minLength: 1, maxLength: 200 }),
        (edits, order) => {
          const texts = run(alg, edits, order);
          expect(texts[1]).toBe(texts[0]);
          expect(texts[2]).toBe(texts[0]);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("buffers an operation until the character it refers to arrives", () => {
    const a = new Replica(alg, "a");
    const b = new Replica(alg, "b");
    const ops = [...a.insert(0, "hi"), ...a.delete(0, 1)];
    expect(b.receive(ops[2]!)).toEqual([]); // the delete of 'h' before 'h' exists
    expect(b.buffered).toBe(1);
    b.receive(ops[1]!);
    b.receive(ops[0]!);
    expect(b.text()).toBe("i");
    expect(b.buffered).toBe(0);
  });
});

describe("interleaving of concurrent words", () => {
  it("Fugue keeps words typed forwards or backwards intact", () => {
    for (let seed = 1; seed <= 200; seed++) {
      for (const mode of ["forward", "backward"] as const) {
        const r = concurrentWords("fugue", seed, mode, 3);
        expect(r.converged && r.wordsIntact && r.nothingLost, `seed ${seed} ${mode}`).toBe(true);
      }
    }
  });

  it("RGA interleaves words typed backwards (the known anomaly)", () => {
    const results = Array.from({ length: 50 }, (_, s) => concurrentWords("rga", s + 1, "backward", 2));
    expect(results.every((r) => r.converged)).toBe(true);
    expect(results.some((r) => !r.wordsIntact)).toBe(true);
  });
});

describe("random sessions", () => {
  it("CRDTs converge on a reordering, duplicating network", () => {
    for (const alg of algorithms) {
      for (let seed = 1; seed <= 100; seed++) {
        const r = randomSession(alg, seed, { network: "reorder" });
        expect(r.converged, `${alg} seed ${seed}`).toBe(true);
        expect(r.survivedEverywhere, `${alg} seed ${seed}`).toBe(r.expectedSurvivors);
      }
    }
  });
});
