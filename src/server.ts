import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { AGREEMENT, DISPUTE, EDITOR_NOTE, MEMO, POOL } from "./case.ts";
import { loadEnv } from "./env.ts";
import { assertConserves, verdictId } from "./rubric.ts";
import { advance, CourtSession } from "./session.ts";

loadEnv();

const port = Number(process.env.PORT || 4173);
const root = join(process.cwd(), "public");
let session = new CourtSession();

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function send(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(payload);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 20_000) {
        reject(new Error("Body too large."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/state" && request.method === "GET") {
    send(response, 200, session.snapshot());
    return;
  }
  if (url.pathname === "/api/config" && request.method === "GET") {
    send(response, 200, {
      contract: process.env.GENLAYER_CONTRACT?.trim() || "",
      chainId: "0xF22F",
      agreement: AGREEMENT,
      memo: MEMO,
      editorNote: EDITOR_NOTE,
      dispute: DISPUTE,
      pool: POOL,
      deployerPrefix: "0xf3d4ce",
    });
    return;
  }
  if (url.pathname === "/api/verdict" && request.method === "POST") {
    const payload = JSON.parse(await readBody(request)) as {
      reasoning?: unknown;
      client?: unknown;
      researcher?: unknown;
      editor?: unknown;
    };
    const allocation = {
      client: Number(payload.client),
      researcher: Number(payload.researcher),
      editor: Number(payload.editor),
    };
    assertConserves(allocation);
    session.adoptVerdict({
      source: "genlayer",
      reasoning: String(payload.reasoning || ""),
      allocation,
      verdictId: verdictId(allocation),
    });
    send(response, 200, session.snapshot());
    return;
  }
  if (url.pathname === "/api/next" && request.method === "POST") {
    send(response, 200, await advance(session));
    return;
  }
  if (url.pathname === "/api/close" && request.method === "POST") {
    session.tryClose();
    send(response, 200, session.snapshot());
    return;
  }
  if (url.pathname === "/api/self-deal" && request.method === "POST") {
    session.selfDeal();
    send(response, 200, session.snapshot());
    return;
  }
  if (url.pathname === "/api/reset" && request.method === "POST") {
    session = new CourtSession();
    send(response, 200, session.snapshot());
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    send(response, 404, { error: "Not found." });
    return;
  }

  const requested = url.pathname === "/" ? "index.html" : url.pathname.replace(/^[/\\]+/, "");
  const file = resolve(root, requested);
  const base = resolve(root) + sep;
  if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found.");
    return;
  }
  response.writeHead(200, {
    "content-type": types[extname(file)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(file).pipe(response);
}

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Request failed.";
    send(response, 500, { error: message });
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Yellow Court demo at http://127.0.0.1:${port}`);
});
