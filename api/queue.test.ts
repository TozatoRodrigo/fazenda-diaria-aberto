import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { openDatabase } from "../infra/database.js";
import { Browser, isolatedConfig, startApi } from "./client.test.support.js";

type Session = components["schemas"]["Session"];
type Receipt = components["schemas"]["Receipt"];

// O que o servidor garante à fila do aparelho. A fila em si é da tela.
const text = "Consertar a porteira do pasto 3\nOrçamento de R$ 80";
const occurredAt = "2026-06-08T23:58:00-03:00";
const unauthenticated = '{"code":"UNAUTHENTICATED"}';

const config = isolatedConfig(10);
let db: Awaited<ReturnType<typeof openDatabase>>;
let app: FastifyInstance;
let entered: Browser;
let session: Session;

beforeAll(async () => {
  db = await openDatabase(config);
  app = await startApi(db, config);
  entered = new Browser(app, config);
  session = await entered.signIn("lia");
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  rmSync(config.directory, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.pool.query("TRUNCATE commands, notes, login_attempts CASCADE");
  await reopen();
});

async function reopen() {
  await db.pool.query(
    "UPDATE sessions SET revoked_at = NULL, expires_at = now() + interval '15 minutes'",
  );
  await db.pool.query("UPDATE devices SET revoked_at = NULL");
}

// Outra aba do mesmo aparelho, com a sessão da Lia já aberta.
function openTab() {
  const tab = new Browser(app, config);
  for (const [name, value] of entered.cookies) tab.cookies.set(name, value);
  tab.csrf = entered.csrf;
  return tab;
}

async function stored() {
  const { rows } = await db.pool.query<{ notes: number; receipts: number }>(
    "SELECT (SELECT count(*)::int FROM notes) AS notes, (SELECT count(*)::int FROM commands) AS receipts",
  );
  return rows[0];
}

// Uma linha de texto por linha de tabela. O xmin muda até quando ela é regravada com os mesmos valores.
async function everything() {
  const { rows: tables } = await db.pool.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'",
  );
  const found = await Promise.all(
    tables.map(({ name }) =>
      db.pool.query<{ line: string }>(
        `SELECT concat_ws(' ', '${name}', xmin, to_jsonb(t)) AS line FROM ${name} t`,
      ),
    ),
  );
  return found.flatMap(({ rows }) => rows.map(({ line }) => line)).sort();
}

// Sem relógio falso no servidor: a chegada é envelhecida no banco, depois da resposta perdida.
async function arriveAfterMidnight({ id, version }: Receipt): Promise<Receipt> {
  const receivedAt = "2026-06-09T03:03:00.000Z";
  await db.pool.query("UPDATE notes SET received_at = $2 WHERE id = $1", [id, receivedAt]);
  await db.pool.query("UPDATE commands SET received_at = $2 WHERE record_id = $1", [
    id,
    receivedAt,
  ]);
  return { id, version, receivedAt };
}

// Segura a gravação no ponto escolhido, para a ordem não depender da velocidade da máquina.
async function holding(work: (control: PoolClient) => Promise<void>) {
  const control = await db.pool.connect();
  try {
    await work(control);
  } finally {
    control.release(true);
  }
}

const stopped = (control: PoolClient, locks: string[]) =>
  vi.waitFor(async () => {
    const { rows } = await control.query<{ locktype: string }>(
      "SELECT locktype FROM pg_locks WHERE NOT granted ORDER BY locktype",
    );
    expect(rows.map((row) => row.locktype)).toEqual(locks);
  }, 2500);

test("F01-CA8 • queueKey é de uma pessoa em um aparelho e se repete ao entrar de novo", async () => {
  const shared = openTab();
  const again = await shared.signIn("lia");
  expect(again.deviceId).toBe(session.deviceId);
  expect(again.csrf).not.toBe(session.csrf);
  expect(again.queueKey).toBe(session.queueKey);
  expect((await shared.send("GET", "/api/session")).json()).toMatchObject({
    queueKey: session.queueKey,
  });

  const [beto, elsewhere] = await Promise.all([
    shared.signIn("beto"),
    new Browser(app, config).signIn("lia"),
  ]);
  expect(beto.deviceId).toBe(session.deviceId);
  expect(elsewhere.deviceId).not.toBe(session.deviceId);
  // Aparelho revogado volta com outro identificador, e a chave antiga não é entregue de novo.
  await db.pool.query("UPDATE devices SET revoked_at = now() WHERE id = $1", [session.deviceId]);
  const replaced = await openTab().signIn("lia");
  expect(replaced.deviceId).not.toBe(session.deviceId);
  const keys = [session, beto, elsewhere, replaced].map(({ queueKey }) => queueKey);
  expect(new Set(keys).size).toBe(4);
  for (const key of keys) expect(Buffer.from(key, "base64url")).toHaveLength(32);
});

test("F01-CA8 • queueKey não sai em recusa, cookie, registro nem banco", async () => {
  const written = (["log", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
  onTestFinished(() => void vi.restoreAllMocks());
  const lia = openTab();
  const accepted = await lia.send("GET", "/api/session");
  expect(accepted.json()).toMatchObject({ queueKey: session.queueKey });
  expect(JSON.stringify(accepted.headers)).not.toContain(session.queueKey);
  const forged = await lia.send("POST", "/api/notes", { headers: { "x-csrf-token": "x" } });
  expect([forged.statusCode, forged.body]).toEqual([403, '{"code":"FORBIDDEN"}']);
  await db.pool.query("UPDATE sessions SET revoked_at = now()");
  for (const refused of [
    await lia.send("GET", "/api/session"),
    await lia.addNote(text, randomUUID(), occurredAt),
    await lia.send("POST", "/api/session", { body: { identifier: "lia", password: "errada" } }),
    await new Browser(app, config).send("GET", "/api/session"),
  ]) {
    expect([refused.statusCode, refused.body]).toEqual([401, unauthenticated]);
    expect(refused.headers["set-cookie"]).toBeUndefined();
  }
  const lines = () => written.flatMap(({ mock }) => mock.calls);
  await vi.waitFor(() => expect(lines()).toHaveLength(6));
  for (const [line] of lines()) {
    expect(JSON.parse(line)).toEqual({ requestId: expect.any(String), status: expect.any(Number) });
  }
  const database = (await everything()).join();
  expect(database).toContain(session.deviceId);
  expect(database).not.toContain(session.queueKey);
  expect(database).not.toContain(Buffer.from(session.queueKey, "base64url").toString("hex"));
});

test("F01-CA6 • a consulta de acesso só renova o prazo, e recusada não grava nada", async () => {
  const lia = openTab();
  await lia.addNote(text, randomUUID(), occurredAt);
  await db.pool.query("UPDATE sessions SET expires_at = now() + interval '1 minute'");
  const before = await everything();
  const current = await lia.send("GET", "/api/session");
  expect(current.statusCode).toBe(200);
  expect(current.json()).toEqual({ ...session, expiresAt: expect.any(String) });
  const after = await everything();
  const [replaced, ...othersReplaced] = before.filter((line) => !after.includes(line));
  const [renewed, ...othersWritten] = after.filter((line) => !before.includes(line));
  expect([othersReplaced, othersWritten]).toEqual([[], []]);
  const deadline = /^(sessions) \d+ |(?<="expires_at": ")[^"]+/g;
  expect(renewed?.replace(deadline, "$1")).toBe(replaced?.replace(deadline, "$1"));
  expect(renewed).toMatch(/^sessions /);
  const minutes = (Date.parse(current.json<Session>().expiresAt) - Date.now()) / 60_000;
  expect(minutes).toBeGreaterThan(14);

  const endings = {
    "sessão vencida": "UPDATE sessions SET expires_at = now()",
    "sessão revogada": "UPDATE sessions SET revoked_at = now()",
    "aparelho revogado": "UPDATE devices SET revoked_at = now()",
  };
  for (const [name, sql] of Object.entries(endings)) {
    await reopen();
    await db.pool.query(sql);
    const closed = await everything();
    const refused = await lia.send("GET", "/api/session");
    expect([name, refused.statusCode, refused.body]).toEqual([name, 401, unauthenticated]);
    expect(await everything()).toEqual(closed);
  }
});

test("F01-CA3 • repetir depois da resposta perdida devolve o primeiro recibo, em 1 nota", async () => {
  const lia = openTab();
  const key = randomUUID();
  const lost = await lia.addNote(text, key, occurredAt);
  expect(lost.statusCode).toBe(201);
  const receipt = await arriveAfterMidnight(lost.json<Receipt>());
  const repeat = async () => {
    const repeated = await lia.addNote(text, key, occurredAt);
    expect([repeated.statusCode, repeated.json()]).toEqual([200, receipt]);
  };
  await repeat();
  await repeat();
  // Reabrir e entrar de novo abre outra sessão. O recibo é da pessoa, não da sessão.
  await lia.signIn("lia");
  await repeat();
  expect((await lia.send("GET", `/api/notes/${receipt.id}`)).json()).toEqual({
    ...receipt,
    author: session.person,
    occurredAt: "2026-06-09T02:58:00.000Z",
    text,
  });
  expect(await stored()).toEqual({ notes: 1, receipts: 1 });
});

test("F01-CA11 • só a nota sem recibo se repete, e as 2 chaves continuam com 2 notas", async () => {
  const lia = openTab();
  const second = randomUUID();
  const received = (await lia.addNote(text, randomUUID(), occurredAt)).json<Receipt>();
  const unconfirmed = (await lia.addNote(text, second, occurredAt)).json<Receipt>();
  const receipt = await arriveAfterMidnight(unconfirmed);
  const repeated = await lia.addNote(text, second, occurredAt);
  expect([repeated.statusCode, repeated.json()]).toEqual([200, receipt]);
  expect(receipt.id).not.toBe(received.id);
  expect((await lia.send("GET", `/api/notes/${received.id}`)).json()).toMatchObject(received);
  expect(await stored()).toEqual({ notes: 2, receipts: 2 });
});

test("F01-CA10 • acesso revogado entre a consulta e a gravação não grava nem devolve recibo", async () => {
  const lia = openTab();
  const recorded = randomUUID();
  expect((await lia.addNote(text, recorded, occurredAt)).statusCode).toBe(201);
  expect((await lia.send("GET", "/api/session")).statusCode).toBe(200);
  await holding(async (control) => {
    // A chegada do pedido lê o aparelho sem esperar. A gravação espera esta revogação terminar.
    await control.query("BEGIN; UPDATE devices SET revoked_at = now()");
    const sending = Promise.all([
      lia.addNote("Sal no cocho", randomUUID(), occurredAt),
      lia.addNote(text, recorded, occurredAt),
    ]);
    await stopped(control, ["transactionid", "transactionid"]);
    await control.query("COMMIT");
    for (const refused of await sending) {
      expect([refused.statusCode, refused.body]).toEqual([401, unauthenticated]);
    }
  });
  expect(await stored()).toEqual({ notes: 1, receipts: 1 });
});

test.each([
  { name: "chaves distintas", same: false, waits: ["relation", "relation"], statuses: [201, 201] },
  { name: "mesma chave", same: true, waits: ["relation", "transactionid"], statuses: [200, 201] },
])("F01-CA3 e CA11 • 2 envios juntos com $name", async ({ same, waits, statuses }) => {
  // Uma entrada para cada aba, no mesmo aparelho. Na mesma entrada, a gravação de uma pode segurar a outra
  // ainda na conferência de acesso, e as duas não chegariam juntas.
  const [first, second] = [openTab(), openTab()];
  second.cookies.delete("farm_session");
  expect((await second.signIn("lia")).deviceId).toBe(session.deviceId);
  const key = randomUUID();
  await holding(async (control) => {
    // Os dois passam juntos pela conferência de acesso e só então disputam a gravação.
    await control.query(
      "BEGIN; LOCK TABLE notes IN SHARE MODE; SAVEPOINT checked; SELECT 1 FROM devices FOR UPDATE",
    );
    const sending = Promise.all([
      first.addNote(text, key, occurredAt),
      second.addNote(text, same ? key : randomUUID(), occurredAt),
    ]);
    await stopped(control, ["transactionid", "transactionid"]);
    await control.query("ROLLBACK TO checked");
    await stopped(control, waits);
    await control.query("COMMIT");
    const answers = await sending;
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual(statuses);
    const ids = new Set(answers.map((answer) => answer.json<Receipt>().id));
    expect(await stored()).toEqual({ notes: ids.size, receipts: ids.size });
    expect(ids.size).toBe(same ? 1 : 2);
    if (same) expect(answers[0]?.json()).toEqual(answers[1]?.json());
  });
});
