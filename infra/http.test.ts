import { once } from "node:events";
import { connect } from "node:net";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import { afterAll, expect, onTestFinished, test, vi } from "vitest";
import { createServer } from "./http.js";
import { settings } from "./settings.js";

const { origin, port, host: address } = settings("test");
const host = new URL(origin).host;
const app = createServer(origin);
app.post("/", async () => ({ ok: true }));
app.get("/", async () => {
  throw new Error("detalhe privado");
});
afterAll(() => app.close());

test("T5 • fora da demo, a marca do Funnel não muda a resposta", async () => {
  const headers = { host, "content-type": "application/json", "tailscale-funnel-request": "?1" };
  const answer = await app.inject({ method: "POST", url: "/", headers, payload: "{}" });
  expect([answer.statusCode, answer.json()]).toEqual([200, { ok: true }]);
});

test("limita os bytes antes do JSON e exige o tipo correto", async () => {
  const payload = `${" ".repeat(65534)}{}`;
  const headers = { host, "content-type": "application/json" };
  const request = { method: "POST", url: "/", headers, payload } as const;
  expect((await app.inject(request)).statusCode).toBe(200);
  const large = await app.inject({ ...request, payload: ` ${payload}` });
  expect(large.statusCode).toBe(413);
  expect(large.json()).toEqual({ code: "PAYLOAD_TOO_LARGE" });
  const text = await app.inject({ ...request, headers: { host, "content-type": "text/plain" } });
  expect(text.statusCode).toBe(415);
  expect(text.json()).toEqual({ code: "UNSUPPORTED_MEDIA_TYPE" });
});

test("bloqueia origem externa ou null inclusive na consulta prévia", async () => {
  for (const source of ["null", "http://127.0.0.1:4119"]) {
    for (const method of ["OPTIONS", "GET", "POST"] as const) {
      const response = await app.inject({ method, url: "/", headers: { host, origin: source } });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: "FORBIDDEN" });
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    }
  }
});

test("não divulga detalhes de uma exceção no corpo de erro", async () => {
  const response = await app.inject({
    url: "/",
    headers: { host, origin, "request-id": "privado" },
  });
  expect(response.statusCode).toBe(500);
  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(response.headers["content-type"]).toMatch(/^application\/json/);
  expect(response.json()).toEqual({ code: "INTERNAL_ERROR" });
});

test("JSON malformado e bytes inválidos não chegam ao manipulador", async () => {
  for (const payload of ["{", Buffer.from([34, 255, 34])]) {
    const response = await app.inject({
      method: "POST",
      url: "/",
      headers: { host, "content-type": "application/json" },
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: "INVALID_INPUT" });
  }
});

test("confere o host, proíbe cache e não reproduz a consulta em erro", async () => {
  const bad = await app.inject({ url: "/", headers: { host: "invalid.example" } });
  expect(bad.statusCode).toBe(403);
  const missing = await app.inject({ url: "/missing?example=semente", headers: { host } });
  expect(missing.statusCode).toBe(404);
  expect(missing.headers["cache-control"]).toBe("no-store");
  expect(missing.headers["referrer-policy"]).toBe("no-referrer");
  expect(missing.json()).toEqual({ code: "NOT_FOUND" });
});

/** Fala direto com a conexão, porque nenhum cliente HTTP monta estes pedidos. */
async function sendRaw(text: string, afterFirstBytes?: string) {
  const socket = connect(port, address);
  let answer = "";
  socket.on("data", (data) => {
    answer += data;
  });
  // O servidor corta a conexão com o resto do pedido por ler. A resposta já chegou.
  socket.on("error", () => undefined);
  if (afterFirstBytes) socket.once("data", () => socket.write(afterFirstBytes));
  const closed = once(socket, "close");
  socket.write(text);
  await closed;
  const [head = "", body = ""] = answer.split("\r\n\r\n");
  return { status: Number(head.split(" ")[1]), head: head.toLowerCase(), body };
}

test("pedido que para antes das rotas recebe só o código e deixa uma linha de registro", async () => {
  const server = createServer(origin);
  server.get("/", async () => ({ ok: true }));
  server.get("/notes/:id", async () => ({ ok: true }));
  await server.listen({ host: address, port });
  const written = vi.spyOn(console, "info").mockImplementation(() => undefined);
  onTestFinished(async () => {
    written.mockRestore();
    await server.close();
  });
  const common = `Host: ${host}\r\nConnection: close\r\n`;
  const cases: [name: string, status: number, code: string, request: string][] = [
    ["endereço malformado", 400, "INVALID_INPUT", `GET /notes/%zz HTTP/1.1\r\n${common}\r\n`],
    [
      "endereço malformado com Host estranho",
      400,
      "INVALID_INPUT",
      "GET /notes/%zz HTTP/1.1\r\nHost: outro.exemplo\r\nConnection: close\r\n\r\n",
    ],
    [
      "endereço malformado com dado do pedido",
      400,
      "INVALID_INPUT",
      `GET /notes/%zz?texto=INVENTADO HTTP/1.1\r\n${common}\r\n`,
    ],
    ["cabeçalho malformado", 400, "INVALID_INPUT", `GET / HTTP/1.1\r\n${common}INVENTADO\r\n\r\n`],
    ["método inventado", 400, "INVALID_INPUT", `INVENTADO / HTTP/1.1\r\n${common}\r\n`],
    [
      "cabeçalho acima do limite",
      431,
      "PAYLOAD_TOO_LARGE",
      `GET / HTTP/1.1\r\n${common}X-Grande: ${"a".repeat(20_000)}\r\n\r\n`,
    ],
    [
      "tamanho e pedaços juntos",
      400,
      "INVALID_INPUT",
      `POST / HTTP/1.1\r\n${common}Content-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
    ],
    ["CONNECT", 400, "INVALID_INPUT", `CONNECT ${host} HTTP/1.1\r\n${common}\r\n`],
    ["sem Host", 400, "INVALID_INPUT", "GET / HTTP/1.1\r\nConnection: close\r\n\r\n"],
    [
      "trecho do endereço longo demais",
      414,
      "INVALID_INPUT",
      `GET /notes/${"a".repeat(101)} HTTP/1.1\r\n${common}\r\n`,
    ],
  ];
  for (const [name, status, code, request] of cases) {
    written.mockClear();
    const answer = await sendRaw(request);
    expect.soft(answer.status, name).toBe(status);
    expect.soft(answer.body, name).toBe(JSON.stringify({ code }));
    expect.soft(answer.head, name).toMatch(/^cache-control: no-store$/m);
    expect.soft(answer.head, name).toMatch(/^x-content-type-options: nosniff$/m);
    const lines = written.mock.calls.map(([line]) => JSON.parse(line));
    expect.soft(lines, name).toEqual([{ requestId: expect.any(String), status }]);
  }
  const waiting = await sendRaw(`GET / HTTP/1.1\r\n${common}Expect: INVENTADO\r\n\r\n`);
  expect(waiting).toMatchObject({ status: 200, body: JSON.stringify({ ok: true }) });
  expect(waiting.head).toMatch(/^cache-control: no-store$/m);
  expect((await fetch(origin)).status).toBe(200);
});

test.each([
  ["lixo atrás de outro pedido", "", "INVENTADO\r\n\r\n", ""],
  ["CONNECT atrás de outro pedido", "", `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`, ""],
  // Aqui o estragado é o próprio pedido: sem resposta começada, a recusa é dele.
  [
    "lixo no corpo do pedido",
    "Transfer-Encoding: chunked\r\n",
    "INVENTADO\r\n\r\n",
    '{"code":"INVALID_INPUT"}',
  ],
])(
  "%s não entra em resposta em curso e deixa uma linha de registro",
  async (_name, headers, next, refused) => {
    const server = createServer(origin);
    server.get("/comecou", (_request, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, { "Content-Length": 10 });
      reply.raw.write("12345");
    });
    server.get("/pendente", () => new Promise(() => undefined));
    await server.listen({ host: address, port });
    const written = vi.spyOn(console, "info").mockImplementation(() => undefined);
    onTestFinished(async () => {
      written.mockRestore();
      await server.close();
    });
    const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: ${host}\r\n${headers}\r\n`;
    const line = [expect.stringMatching(/^\{"requestId":"[^"]+","status":400\}$/)];
    expect(await sendRaw(get("/comecou"), next)).toMatchObject({ status: 200, body: "12345" });
    expect(written.mock.calls).toEqual([line]);
    expect((await sendRaw(get("/pendente") + next)).body).toBe(refused);
    expect(written.mock.calls).toEqual([line, line]);
  },
);

test("pedido em fila atrás de outro na mesma conexão é recusado sem chegar à rota", async () => {
  const server = createServer(origin);
  let reached = 0;
  server.get("/", async () => ({ reached: ++reached }));
  await server.listen({ host: address, port });
  onTestFinished(() => server.close());
  const get = (extra = "") => `GET / HTTP/1.1\r\nHost: ${host}\r\n${extra}\r\n`;
  const socket = connect(port, address);
  onTestFinished(() => void socket.destroy());
  let answer = "";
  socket.on("data", (data) => {
    answer += data;
  });
  socket.write(get() + get() + get());
  await vi.waitFor(() => expect(answer.match(/RATE_LIMITED/g)).toHaveLength(2));
  // Respondida a fila, a mesma conexão volta a atender um pedido por vez.
  const closed = once(socket, "close");
  socket.write(get("Connection: close\r\n"));
  await closed;
  expect(answer.match(/(?<=HTTP\/1\.1 )\d+/g)).toEqual(["200", "429", "429", "200"]);
  expect(reached).toBe(2);
});

test("pedaço impossível ou condição não atendida de um arquivo não vira erro interno", async () => {
  const server = createServer(origin);
  onTestFinished(() => server.close());
  server.register(fastifyStatic, { root: resolve("web"), cacheControl: false });
  const file = (headers: Record<string, string>) =>
    server.inject({ url: "/index.html", headers: { host, ...headers } });
  expect((await file({ range: "bytes=0-4" })).statusCode).toBe(206);
  for (const [status, headers] of [
    [416, { range: "bytes=9999999-" }],
    [416, { range: "bytes=INVENTADO" }],
    [412, { "if-match": '"INVENTADO"' }],
  ] as const) {
    const response = await file(headers);
    expect([response.statusCode, response.json()]).toEqual([status, { code: "INVALID_INPUT" }]);
    expect(response.headers["cache-control"]).toBe("no-store");
  }
});

async function stalledSend(limit?: number) {
  const server = createServer(origin, limit);
  server.post("/", async () => ({ ok: true }));
  const arrived = new Promise<void>((done) => server.addHook("preParsing", async () => done()));
  await server.listen({ host: address, port });
  const socket = connect(port, address);
  onTestFinished(async () => {
    socket.destroy();
    await server.close();
  });
  let answer = "";
  socket.on("data", (data) => {
    answer += data;
  });
  const closed = once(socket, "close").then(() => answer);
  socket.write(
    `POST / HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{"a":`,
  );
  await arrived;
  return { server, closed };
}

test("encerra o envio parado no meio do corpo e segue atendendo", { timeout: 3000 }, async () => {
  expect(app.server.requestTimeout).toBe(30_000);
  const { closed } = await stalledSend(200);
  expect(await closed).toMatch(/^HTTP\/1\.1 408 /);
  const next = await fetch(origin, {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
  });
  expect(next.status).toBe(200);
});

test("um envio parado não segura o desligamento", { timeout: 3000 }, async () => {
  const { server, closed } = await stalledSend();
  await server.close();
  await closed;
});
