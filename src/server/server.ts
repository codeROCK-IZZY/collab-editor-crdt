// Relay server: keeps the operation log of one document and forwards operations to every
// connected browser over Server-Sent Events. It does not understand the document; merging is
// done by the CRDT in each browser, so the server could be any dumb pipe or none at all.
//
//   GET  /events?since=N   the log from position N, then new operations as they arrive
//   POST /ops              { ops: Op[] }: append (duplicates are ignored) and broadcast
//
// The log is appended to data/<doc>.jsonl so a restart keeps the document.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { idKey, type Op } from "../crdt/types.js";

const PORT = Number(process.env.PORT ?? 8787);
const DATA = process.env.DATA_DIR ?? "data";
const PUBLIC = "public";
const MAX_BODY = 1 << 20;

const log: Op[] = [];
const seen = new Set<string>();
const clients = new Set<ServerResponse>();
const file = join(DATA, "doc.jsonl");

mkdirSync(DATA, { recursive: true });
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    const op = JSON.parse(line) as Op;
    seen.add(idKey(op.id));
    log.push(op);
  }
}

function isOp(x: unknown): x is Op {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  const id = o.id as Record<string, unknown> | undefined;
  if (!id || typeof id.r !== "string" || typeof id.c !== "number") return false;
  if (o.kind === "del") return typeof o.target === "object" && o.target !== null;
  return o.kind === "ins" && typeof o.char === "string" && [...(o.char as string)].length === 1;
}

function send(res: ServerResponse, from: number, ops: Op[]): void {
  if (ops.length) res.write(`id: ${from + ops.length}\ndata: ${JSON.stringify(ops)}\n\n`);
}

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const path = req.url === "/" ? "/index.html" : (req.url ?? "/").split("?")[0]!;
  if (!/^\/[\w.-]+$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  const full = join(PUBLIC, path);
  if (!existsSync(full)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "content-type": types[extname(full)] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  res.end(readFileSync(full));
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/events") {
    const since = Number(req.headers["last-event-id"] ?? url.searchParams.get("since") ?? 0) || 0;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(": connected\n\n");
    send(res, since, log.slice(since));
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.method === "POST" && url.pathname === "/ops") {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk;
      if (body.length > MAX_BODY) req.destroy();
    });
    req.on("end", () => {
      let ops: unknown;
      try {
        ops = (JSON.parse(body) as { ops?: unknown }).ops;
      } catch {
        res.writeHead(400).end("bad json");
        return;
      }
      if (!Array.isArray(ops) || !ops.every(isOp)) {
        res.writeHead(400).end("bad ops");
        return;
      }
      const fresh = ops.filter((op) => !seen.has(idKey(op.id)));
      const from = log.length;
      for (const op of fresh) {
        seen.add(idKey(op.id));
        log.push(op);
      }
      if (fresh.length) appendFileSync(file, fresh.map((op) => JSON.stringify(op)).join("\n") + "\n");
      for (const c of clients) send(c, from, fresh);
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ accepted: fresh.length, length: log.length }));
    });
    return;
  }
  if (req.method === "GET") return serveStatic(req, res);
  res.writeHead(405).end();
});

server.listen(PORT, () => console.log(`collab editor on http://localhost:${PORT} (${log.length} operations loaded)`));
