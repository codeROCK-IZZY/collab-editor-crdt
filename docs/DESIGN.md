# Design

## Identity

Every character has an id `(replica, counter)`. Counters work like a Lamport clock: a replica
sets its counter past every id it receives. Ids are ordered by counter, then by replica name,
and this order breaks ties between concurrent siblings. Deleting a character marks it as a
tombstone; it keeps its place so later operations can still refer to it.

## Fugue

The document is the in-order traversal of a tree. A node's left children come before it and
its right children after it, siblings in id order.

To type a character between neighbours `a` and `b` (tombstones included):

- if `a` has no right children, the new character becomes `a`'s **right child**;
- otherwise it becomes `b`'s **left child**. In that case `b` is the leftmost node of `a`'s
  right subtree, so it has no left children yet.

The replica that types the character makes this decision and sends it as `side` in the
operation. Receivers don't re-evaluate it: they may already hold concurrent children of `a`
that the author never saw.

Why runs don't interleave: when one person types forwards, each new character becomes the
right child of the previous one. Typing backwards makes each one the left child of the
previous one. Either way the run is a chain inside one subtree, and a traversal visits a
whole subtree before moving on. Two people's runs are two subtrees, which end up side by side
in id order, never mixed.

The traversal is cached as an array. Inserting finds the new node's position from its
siblings: after the last node of the previous right sibling's subtree, or before the first
node of the next left sibling's subtree.

## RGA

Each character is inserted after its left neighbour. Concurrent inserts after the same
neighbour are ordered with the larger id first, and the scan skips over every element with
a larger id. That's correct because everything inserted after a skipped element has an even
larger id. Typing backwards, each new character is inserted after the same neighbour (the one
before the word). Two people doing that at once produce characters with alternating ids, so
their letters alternate.

## Delivery

`Replica.receive` drops operations it has seen (by id). It holds an operation whose parent
or target is missing until that arrives, then applies everything that has become ready. This
is enough for any order of delivery, duplicates included. The property tests check it with
arbitrary permutations.

## Editor binding

On each `input` event, the client diffs the textarea against the last text it knew. The diff
is the common prefix and suffix, compared code point by code point. It turns the change into
deletes and inserts on the replica. Before applying remote operations, it records the cursor
as "after character id X". Afterwards it puts the cursor back after X, so text arriving
before the cursor doesn't make it jump.

## Server

The server is an append-only log of operations, kept in memory and in `data/doc.jsonl`. It
drops duplicates by id. Browsers subscribe over Server-Sent Events from a log position.
`EventSource` resends the last event id when it reconnects, so a browser that was offline
receives exactly what it missed. Its own queued edits are posted when it reconnects. The
server validates the shape of operations but not their meaning. Merging is entirely the
CRDT's job.
