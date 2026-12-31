import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { openDatabase } from "../infra/database.js";
import { account, Browser, isolatedConfig, startApi } from "./client.test.support.js";
import { openSigner, verifyPassword } from "./secrets.js";

// Só observa: as funções continuam as de verdade.
vi.mock("./secrets.js", { spy: true });

type Call = { body?: object; headers?: Record<string, string>; from?: string };

const config = isolatedConfig(8);
let db: Awaited<ReturnType<typeof openDatabase>>;
let app: FastifyInstance;

beforeAll(async () => {
  db = await openDatabase(config);
  app = await startApi(db, config, (server) =>
    server.register(fastifyStatic, { root: resolve("web"), cacheControl: false }),
  );
  await app.listen({ host: config.host, port: config.port });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  rmSync(config.directory, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.pool.query("TRUNCATE login_attempts");
});

// Conexão de verdade: o limite olha o IP dela, e o arquivo da página passa pelas vagas internas do Node.
async function call(path: string, { body, headers, from = "127.0.0.1" }: Call = {}) {
  const started = performance.now();
  const sending = httpRequest(`${config.origin}${path}`, {
    agent: false,
    localAddress: from,
    method: body ? "POST" : "GET",
    headers: {
      ...(body && { "content-type": "application/json", origin: config.origin }),
      ...headers,
    },
  });
  sending.end(body && JSON.stringify(body));
  const [response] = (await once(sending, "response")) as [IncomingMessage];
  const answer = `${response.statusCode} ${await text(response)}`;
  return { answer, status: response.statusCode, elapsed: performance.now() - started };
}

const enter = (identifier: string, password: string, options: Call = {}) =>
  call("/api/session", { ...options, body: { identifier, password } });

async function attempts() {
  const { rows } = await db.pool.query<{ key: Buffer; failures: number }>(
    "SELECT key, failures FROM login_attempts",
  );
  return new Map(rows.map((row) => [row.key.toString("hex"), row.failures]));
}

const attemptKey = (purpose: "login" | "origin", value: string) =>
  openSigner(config.directory)(purpose, value).toString("hex");

test("CA15 • 60 entradas juntas não travam a página, a nota nem a conta legítima", async () => {
  const lia = new Browser(app, config);
  await lia.signIn("lia");
  await db.pool.query("TRUNCATE login_attempts");

  let pending = 60;
  let refused = 0;
  const flood = Promise.all(
    Array.from({ length: 60 }, async (_, index) => {
      const response = await enter(`inventada-${index}`, "errada");
      pending--;
      if (response.status === 503) refused++;
      return response;
    }),
  );
  // Com o banco sem conexão ociosa, a nota precisa autenticar uma nova durante as conferências.
  const control = await db.pool.connect();
  try {
    await vi.waitFor(async () => {
      const { rowCount } = await control.query("SELECT 1 FROM login_attempts");
      // Uma linha é da origem. As outras são de todas as entradas que não foram recusadas.
      expect(rowCount).toBe(61 - refused);
      // Fora do pool ninguém mais usa a conexão. Encerrar pelo banco derrubava a consulta a caminho.
      while (db.pool.idleCount) (await db.pool.connect()).release(true);
      expect(db.pool.totalCount).toBe(1);
    }, 5000);
    const [page, note] = await Promise.all([
      call("/"),
      call("/api/notes", {
        body: { text: "Sal no cocho", occurredAt: "2026-06-08T16:35:00-03:00" },
        headers: {
          cookie: lia.cookieHeader(),
          "x-csrf-token": lia.csrf,
          "idempotency-key": randomUUID(),
        },
      }),
    ]);
    // O excedente já foi respondido e as conferências admitidas ainda correm.
    expect(pending).toBeGreaterThan(0);
    expect(pending).toBeLessThanOrEqual(18);
    expect([page.status, note.status]).toEqual([200, 201]);
    expect(page.elapsed).toBeLessThan(1000);
    expect(note.elapsed).toBeLessThan(1000);
  } finally {
    control.release();
  }

  // Mais recusas por excesso do que as 5 falhas da conta, e mesmo assim ela entra.
  const { password } = account(config, "beto");
  const early = await Promise.all(Array.from({ length: 6 }, () => enter("beto", password)));
  let legitimate = await enter("beto", password);
  while (legitimate.status === 503) {
    await new Promise((done) => setTimeout(done, 100));
    legitimate = await enter("beto", password);
  }
  expect(early.some((response) => response.status === 503)).toBe(true);
  expect(legitimate.status).toBe(200);

  const responses = await flood;
  // Com a máquina lenta, entrada já admitida pode ficar sem conexão. Ela recebe 503 e não conta.
  const checked = responses.filter((response) => response.status === 401).length;
  expect(checked).toBeGreaterThanOrEqual(1);
  expect(checked).toBeLessThanOrEqual(18);
  expect(responses.map((response) => response.answer).sort()).toEqual([
    ...Array<string>(checked).fill('401 {"code":"UNAUTHENTICATED"}'),
    ...Array<string>(60 - checked).fill('503 {"code":"UNAVAILABLE"}'),
  ]);
  const counted = await attempts();
  expect(counted.get(attemptKey("origin", "127.0.0.1"))).toBe(checked);
  expect(counted.size).toBe(checked + 1);
  // São 19 conferências caras, 2 por vez.
}, 60_000);

test("F28-B4 • sem conseguir ler a pessoa, a entrada responde 503 e não gasta tentativa", async () => {
  // A contagem passa, e a leitura da pessoa espera esta trava até o banco cortar, em 3 s.
  const control = await db.pool.connect();
  try {
    await control.query("BEGIN; LOCK TABLE users IN ACCESS EXCLUSIVE MODE");
    const answers = await Promise.all([
      enter("lia", account(config, "lia").password),
      enter("inventada", "errada", { from: "127.0.0.2" }),
    ]);
    expect(answers.map((response) => response.answer)).toEqual(
      Array(2).fill('503 {"code":"UNAVAILABLE"}'),
    );
    expect(await attempts()).toEqual(new Map());
  } finally {
    await control.query("ROLLBACK");
    control.release();
  }
}, 20_000);

test("F28-B4 • conexão que cai ao confirmar a contagem: 503, sem conferir a senha nem gastar tentativa", async () => {
  const checks = vi.mocked(verifyPassword);
  checks.mockClear();
  const query = Client.prototype.query as (...sent: unknown[]) => unknown;
  const falling = vi.spyOn(Client.prototype, "query").mockImplementation(function (
    this: Client,
    ...sent: unknown[]
  ) {
    const lost = "SELECT pg_terminate_backend(pg_backend_pid())";
    return query.apply(this, sent[0] === "COMMIT" ? [lost] : sent);
  } as typeof Client.prototype.query);
  const { password } = account(config, "lia");
  try {
    expect((await enter("lia", password)).answer).toBe('503 {"code":"UNAVAILABLE"}');
  } finally {
    falling.mockRestore();
  }
  expect(checks).not.toHaveBeenCalled();
  expect(await attempts()).toEqual(new Map());
  expect((await enter("lia", password)).status).toBe(200);
  expect(checks).toHaveBeenCalledTimes(1);
});

test("CA15 • a 51ª falha da origem recebe 429 sem gastar a conta, e outra origem entra", async () => {
  const origin = attemptKey("origin", "127.0.0.1");
  const lia = account(config, "lia").password;
  const invented = (index: number) => ({
    headers: { "x-forwarded-for": `203.0.113.${index}`, forwarded: `for=203.0.113.${index}` },
  });
  expect((await enter("inventada-0", "errada", invented(0))).status).toBe(401);
  expect((await attempts()).get(origin)).toBe(1);
  await db.pool.query("UPDATE login_attempts SET failures = 48 WHERE key = $1", [
    Buffer.from(origin, "hex"),
  ]);

  // Entrada certa não conta nem zera.
  expect((await enter("lia", lia)).status).toBe(200);
  expect((await attempts()).get(origin)).toBe(48);

  // Restam 2 falhas, inclusive para tentativas simultâneas que inventam outro endereço.
  const together = await Promise.all(
    Array.from({ length: 6 }, (_, index) => enter(`outra-${index}`, "errada", invented(index + 1))),
  );
  expect(together.map((response) => response.answer).sort()).toEqual([
    ...Array<string>(2).fill('401 {"code":"UNAUTHENTICATED"}'),
    ...Array<string>(4).fill('429 {"code":"RATE_LIMITED"}'),
  ]);
  // Origem barrada não ocupa a fila: nenhuma vira 503, e a mesma conta entra por outro endereço.
  const elsewhere = { from: "127.0.0.2", headers: { "x-forwarded-for": "127.0.0.1" } };
  const [legitimate, ...refused] = await Promise.all([
    enter("lia", lia, elsewhere),
    ...Array.from({ length: 59 }, (_, index) => enter("lia", index ? "errada" : lia, invented(0))),
    enter("lia", "errada", { headers: { "x-forwarded-for": "127.0.0.2" } }),
  ]);
  expect(legitimate.status).toBe(200);
  expect(new Set(refused.map((response) => response.answer))).toEqual(
    new Set(['429 {"code":"RATE_LIMITED"}']),
  );
  const barred = await attempts();
  expect(barred.get(origin)).toBe(50);
  expect(barred.has(attemptKey("login", "lia"))).toBe(false);
  expect(barred.size).toBe(4);
  const stored = await db.pool.query(
    "SELECT string_agg(a::text, ' ') AS row FROM login_attempts a",
  );
  expect(stored.rows[0]?.row).not.toContain(Buffer.from("127.0.0.1").toString("hex"));

  // Vencida a janela, a origem volta.
  await db.pool.query("UPDATE login_attempts SET started_at = started_at - interval '15 minutes'");
  expect((await enter("lia", lia)).status).toBe(200);
});

test("CA15 • conta já limitada não consome a cota da origem", async () => {
  const origin = attemptKey("origin", "127.0.0.1");
  const answers = await Promise.all(Array.from({ length: 12 }, () => enter("ninguem", "errada")));
  expect(answers.map((response) => response.status).sort()).toEqual([
    ...Array<number>(5).fill(401),
    ...Array<number>(7).fill(429),
  ]);
  expect((await attempts()).get(origin)).toBe(5);
});

test.each([
  ["na virada da janela, não desconta a falha da nova", true],
  ["na mesma janela, devolve só a própria reserva", false],
])("CA15 • entrada certa que termina depois de uma falha: %s", async (_name, turned) => {
  const origin = attemptKey("origin", "127.0.0.1");
  const reserved = (failures: number) =>
    vi.waitFor(async () => {
      const { rows } = await db.pool.query(
        "SELECT failures FROM login_attempts WHERE key = $1 AND started_at > now() - interval '15 minutes'",
        [Buffer.from(origin, "hex")],
      );
      expect(rows).toEqual([{ failures }]);
    }, 5000);
  // Trocar a sessão anterior espera esta trava, então a entrada certa sempre termina por último.
  const control = await db.pool.connect();
  try {
    await control.query("BEGIN; LOCK TABLE sessions IN SHARE MODE");
    const correct = enter("lia", account(config, "lia").password, {
      headers: { cookie: "farm_session=anterior" },
    });
    await reserved(1);
    if (turned) {
      await db.pool.query(
        "UPDATE login_attempts SET started_at = started_at - interval '15 minutes'",
      );
    }
    const wrong = enter("inventada", "errada");
    await reserved(turned ? 1 : 2);
    await control.query("COMMIT");
    expect([(await correct).status, (await wrong).status]).toEqual([200, 401]);
  } finally {
    control.release();
  }
  expect((await attempts()).get(origin)).toBe(1);
});
