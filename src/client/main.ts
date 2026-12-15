// Browser client: a textarea bound to a Fugue replica. Local edits become CRDT operations,
// posted to the relay; remote operations arrive over Server-Sent Events and are merged.
// "Go offline" stops both directions so you can make conflicting edits in two windows and
// watch them merge on reconnect.

import { Replica } from "../crdt/replica.js";
import type { Id, Op } from "../crdt/types.js";

const name = Math.random().toString(36).slice(2, 8);
const replica = new Replica("fugue", name);

const editor = document.querySelector<HTMLTextAreaElement>("#editor")!;
const status = document.querySelector<HTMLElement>("#status")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;
document.querySelector<HTMLElement>("#replica")!.textContent = name;

let shown = ""; // what the textarea showed after the last sync with the replica
let outbox: Op[] = [];
let online = true;
let since = 0;
let events: EventSource | null = null;
let connected = false;

const cp = (s: string) => [...s];
/** Code-point offset for a UTF-16 offset in the textarea's value, and back. */
const toCp = (s: string, utf16: number) => cp(s.slice(0, utf16)).length;
const toUtf16 = (s: string, cps: number) => cp(s).slice(0, cps).join("").length;

function render(): void {
  if (!online) {
    status.textContent = outbox.length ? `Offline: ${outbox.length} edits waiting` : "Offline";
    status.dataset.state = "offline";
  } else {
    status.textContent = connected ? "Connected" : "Connecting";
    status.dataset.state = connected ? "online" : "connecting";
  }
  toggle.textContent = online ? "Go offline" : "Reconnect";
}

function flush(): void {
  if (!online || outbox.length === 0) return;
  const batch = outbox;
  outbox = [];
  fetch("/ops", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ops: batch }),
  })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
    })
    .catch(() => {
      outbox = batch.concat(outbox); // kept and resent on the next edit or reconnect
      render();
    });
}

editor.addEventListener("input", () => {
  const a = cp(shown);
  const b = cp(editor.value);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const removed = a.length - p - s;
  const added = b.slice(p, b.length - s).join("");
  if (removed > 0) outbox.push(...replica.delete(p, removed));
  if (added) outbox.push(...replica.insert(p, added));
  shown = replica.text();
  flush();
  render();
});

const same = (x: Id, y: Id) => x.r === y.r && x.c === y.c;

function applyRemote(ops: Op[]): void {
  // Remember the cursor as "after character X" so it stays put when text arrives before it.
  const ids = replica.seq.visibleIds();
  const start = toCp(editor.value, editor.selectionStart);
  const end = toCp(editor.value, editor.selectionEnd);
  const anchor = (i: number) => (i > 0 ? ids[i - 1]! : null);
  const [a, b] = [anchor(start), anchor(end)];
  let changed = false;
  for (const op of ops) if (replica.receive(op).length > 0) changed = true;
  if (!changed) return;
  const text = replica.text();
  const next = replica.seq.visibleIds();
  const place = (id: Id | null, fallback: number) => {
    if (id === null) return 0;
    const k = next.findIndex((x) => same(x, id));
    return k >= 0 ? k + 1 : Math.min(fallback, next.length);
  };
  const focused = document.activeElement === editor;
  editor.value = text;
  shown = text;
  if (focused) editor.setSelectionRange(toUtf16(text, place(a, start)), toUtf16(text, place(b, end)));
}

function connect(): void {
  events = new EventSource(`/events?since=${since}`);
  events.onopen = () => {
    connected = true;
    render();
    flush();
  };
  events.onerror = () => {
    connected = false;
    render();
  };
  events.onmessage = (e) => {
    since = Number(e.lastEventId) || since;
    applyRemote(JSON.parse(e.data) as Op[]);
  };
}

toggle.addEventListener("click", () => {
  online = !online;
  if (online) connect();
  else {
    events?.close();
    events = null;
    connected = false;
  }
  render();
});

connect();
render();
