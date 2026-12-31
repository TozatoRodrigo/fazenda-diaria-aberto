import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { account, Browser, isolatedConfig, startApi } from "../api/client.test.support.js";
import { openDatabase } from "./database.js";

// Como atrás do Tailscale: o pedido chega de 127.0.0.1 e traz o endereço público, aqui inventado.
const { host, origin } = new URL("https://aparelho.rede-ficticia.ts.net:4210");
const config = { ...isolatedConfig(10), origin };
const forbidden = '{"code":"FORBIDDEN"}';

let db: Awaited<ReturnType<typeof openDatabase>>;
let app: FastifyInstance;
let lia: Browser;
let noteId: string;

beforeAll(async () => {
  db = await openDatabase(config);
  app = await startApi(db, config, (server) =>
    server.register(fastifyStatic, { root: resolve("web"), cacheControl: false }),
  );
  lia = new Browser(app, config);
  await lia.signIn("lia");
  noteId = (await lia.addNote("Sal no cocho")).json().id;
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  rmSync(config.directory, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.pool.query("TRUNCATE login_attempts");
});

type Headers = Record<string, string>;
type Answer = Awaited<ReturnType<Browser["send"]>>;

const enter = (identifier: string, password: string, headers: Headers = {}) =>
  new Browser(app, config).send("POST", "/api/session", {
    body: { identifier, password },
    headers,
  });

// Página, arquivo, saúde, leitura e gravação, estas com sessão válida.
const requests: [name: string, status: number, send: (headers: Headers) => Promise<Answer>][] = [
  ["página", 200, (headers) => lia.send("GET", "/", { headers })],
  ["arquivo", 200, (headers) => lia.send("GET", "/public/icon.svg", { headers })],
  ["saúde", 200, (headers) => lia.send("GET", "/health", { headers })],
  ["leitura", 200, (headers) => lia.send("GET", `/api/notes/${noteId}`, { headers })],
  [
    "gravação",
    201,
    (headers) =>
      lia.send("POST", "/api/notes", {
        body: { text: "Porteira fechada", occurredAt: "2026-06-08T16:35:00-03:00" },
        headers: { "idempotency-key": randomUUID(), ...headers },
      }),
  ],
];

/** Tudo o que o banco guarda, em texto. */
async function stored() {
  const { rows } = await db.pool.query<{ name: string }>(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
  );
  const lines: string[] = [];
  for (const { name } of rows) {
    const table = await db.pool.query<{ row: string }>(`SELECT t::text AS row FROM ${name} t`);
    lines.push(name, ...table.rows.map(({ row }) => row).sort());
  }
  return lines.join("\n");
}

async function expectForbidden(headers: Headers, name: string) {
  const before = await stored();
  for (const [what, , send] of requests) {
    const answer = await send(headers);
    expect.soft([answer.statusCode, answer.body], `${what}, ${name}`).toEqual([403, forbidden]);
    expect.soft(answer.headers["set-cookie"], `${what}, ${name}`).toBeUndefined();
  }
  expect.soft(await stored(), name).toBe(before);
}

const forwarded = (address: string): Headers => ({
  "x-forwarded-host": address,
  "x-forwarded-proto": "https",
  forwarded: `host="${address}";proto=https`,
});

test("T2 • Host ou Origin diferente recebe 403, mesmo com o endereço certo no repasse", async () => {
  for (const wrong of [
    { host: "outro.exemplo:4210" },
    { host: host.replace("4210", "4211") },
    { host: "127.0.0.1:4210" },
    { origin: "https://outro.exemplo:4210" },
    { origin: origin.replace("https", "http") },
    { origin: "null" },
    { host: "outro.exemplo:4210", origin: "https://outro.exemplo:4210" },
  ] as Headers[]) {
    await expectForbidden(wrong, JSON.stringify(wrong));
    await expectForbidden({ ...forwarded(host), ...wrong }, `${JSON.stringify(wrong)} e repasse`);
  }
});

test("T2 • pedido com o endereço certo passa mesmo com outro no repasse", async () => {
  for (const [name, status, send] of requests) {
    const answer = await send({ origin, ...forwarded("outro.exemplo:4210") });
    expect.soft(answer.statusCode, name).toBe(status);
  }
});

test.each(["?1", "outro", ""])(
  "T5 • pedido marcado como vindo da internet (%j) recebe 403 sem conteúdo",
  async (value) => {
    const mark = { "tailscale-funnel-request": value };
    await expectForbidden(mark, "marcado");
    const before = await stored();
    const answer = await enter("lia", account(config, "lia").password, mark);
    expect([answer.statusCode, answer.body]).toEqual([403, forbidden]);
    expect(answer.headers["set-cookie"]).toBeUndefined();
    expect(await stored()).toBe(before);
  },
);

test("T4 • conta barrada não impede as outras, com todos vindo do mesmo endereço", async () => {
  const { password } = account(config, "lia");
  const from = (index: number) => ({ "x-forwarded-for": `100.64.1.${index}` });
  for (let index = 0; index < 5; index++) {
    expect((await enter("lia", "errada", from(index))).statusCode).toBe(401);
  }
  const more = await Promise.all(
    Array.from({ length: 60 }, (_, index) =>
      enter("lia", index % 3 ? "errada" : password, from(index + 5)),
    ),
  );
  expect(new Set(more.map((answer) => `${answer.statusCode} ${answer.body}`))).toEqual(
    new Set(['429 {"code":"RATE_LIMITED"}']),
  );
  // Só as 5 falhas entram na conta comum, que barra todos em 50.
  const { rows } = await db.pool.query("SELECT failures FROM login_attempts");
  expect(rows).toEqual([{ failures: 5 }, { failures: 5 }]);
  for (const other of ["beto", "gestao"] as const) await new Browser(app, config).signIn(other);
});

// O que o Tailscale acrescenta a cada pedido, com valores inventados.
const identity: Headers = {
  "tailscale-user-login": "marcador@exemplo.test",
  "tailscale-user-name": "=?utf-8?q?Marcador_Jo=C3=A3o?=",
  "tailscale-user-profile-pic": "https://exemplo.test/marcador.png",
  "tailscale-headers-info": "https://exemplo.test/marcador",
  "tailscale-app-capabilities": '{"exemplo.test/marcador":[{}]}',
  "x-forwarded-for": "100.64.0.77",
};
const trace = /marcador|100\.64\.0\.77|6d61726361646f72/i;

test("T3 • a identificação do Tailscale não vale como login nem troca a pessoa", async () => {
  const login = (identifier: string) => ({ headers: { "tailscale-user-login": identifier } });
  const stranger = await new Browser(app, config).send("GET", "/api/session", login("lia"));
  expect(stranger.statusCode).toBe(401);
  const session = await lia.send("GET", "/api/session", login("gestao"));
  expect(session.json()).toMatchObject({ person: { alias: "Lia" }, role: "field" });
});

// Fica por último: a comparação do 503 para o banco.
test("T3 • a resposta é igual com e sem os campos do Tailscale, e nenhum valor fica guardado", async () => {
  const written = (["info", "log", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
  const answers: string[] = [];
  /** Sem o que muda a cada pedido: data, identificadores, horários e segredos sorteados. */
  const comparable = (answer: Answer) => {
    const { date: _date, ...headers } = answer.headers;
    const text = JSON.stringify([answer.statusCode, headers, answer.body]);
    answers.push(text);
    return text
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "id")
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "hora")
      .replace(/[\w-]{43}/g, "segredo");
  };
  const compare = async (
    name: string,
    status: number,
    send: (headers: Headers) => Promise<Answer>,
  ) => {
    const plain = await send({});
    const marked = await send(identity);
    expect.soft(plain.statusCode, name).toBe(status);
    expect.soft(comparable(marked), name).toBe(comparable(plain));
  };
  try {
    for (const [name, status, send] of requests) await compare(name, status, send);
    const { password } = account(config, "lia");
    await compare("entrada certa", 200, (headers) => enter("lia", password, headers));
    await compare("senha errada", 401, (headers) => enter("lia", "errada", headers));
    await compare("sem segundo fator", 401, (headers) =>
      enter("gestao", account(config, "gestao").password, headers),
    );
    await compare("corpo inválido", 400, (headers) => enter("", "", headers));
    await compare("nota ausente", 404, (headers) =>
      lia.send("GET", `/api/notes/${randomUUID()}`, { headers }),
    );
    await compare("corpo grande", 413, (headers) => enter("lia", "a".repeat(65_536), headers));
    await db.pool.query("UPDATE login_attempts SET failures = 5");
    await compare("conta barrada", 429, (headers) => enter("lia", password, headers));

    expect(await stored()).not.toMatch(trace);
    await lia.addNote("Marcador plantado para provar que a busca acha");
    expect(await stored()).toMatch(trace);

    await db.stop();
    await compare("banco parado", 503, (headers) => enter("lia", password, headers));
    const lines = written.flatMap((spy) => spy.mock.calls.map((call) => call.join(" ")));
    expect(lines.length).toBeGreaterThanOrEqual(answers.length);
    expect([...answers, ...lines].filter((line) => trace.test(line))).toEqual([]);
  } finally {
    for (const spy of written) spy.mockRestore();
  }
});
