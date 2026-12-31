import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];

const blue = "Pintar a porteira azul";
const green = "Pintar a porteira verde";
const notFound = [404, { code: "NOT_FOUND" }];
const conflict = [409, { code: "VERSION_CONFLICT" }];
const otherIntent = [409, { code: "KEY_CONFLICT" }];
const withdrawn = [410, { code: "RECORD_WITHDRAWN" }];
const invalid = [400, { code: "INVALID_INPUT" }];

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let lia: Browser;
let beto: Browser;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset();
  lia = farm.signedIn("lia").browser;
  beto = farm.signedIn("beto").browser;
  manager = farm.signedIn("gestao").browser;
});

type Response = Awaited<ReturnType<Browser["send"]>>;
const answer = (response: Response) => [response.statusCode, response.json()];

async function add(text = blue, key?: string, author = lia) {
  const created = await author.addNote(text, key);
  expect(created.statusCode).toBe(201);
  return created.json<Schemas["Receipt"]>().id;
}
const correct = (id: string, body: object = {}, key?: string, who = manager) =>
  who.command(
    `/api/notes/${id}/corrections`,
    { expectedVersion: 1, text: green, reason: "wrong_text", ...body },
    key,
  );
const restrict = (id: string, body: object = {}, key?: string, who = manager) =>
  who.command(`/api/notes/${id}/restrict`, { expectedVersion: 1, reason: "privacy", ...body }, key);
const history = (id: string, body: object = {}, who = manager) =>
  who.send("POST", `/api/notes/${id}/history`, { body });
async function read(id: string, who = manager) {
  const response = await history(id, {}, who);
  expect(response.statusCode).toBe(200);
  return response.json<Schemas["NoteDetail"]>();
}
async function total(word: string, who = manager) {
  const response = await who.search({ word });
  expect(response.statusCode).toBe(200);
  return response.json<Schemas["NotePage"]>().total;
}

async function tables() {
  const { rows } = await pool.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
  );
  return rows.map((row) => row.name);
}
// Tudo o que foi gravado, em qualquer tabela que não seja de conta ou acesso.
async function census() {
  const access = ["users", "devices", "sessions", "login_attempts", "schema_migrations"];
  const found: Record<string, number> = {};
  for (const name of await tables()) {
    if (access.includes(name)) continue;
    const { rowCount } = await pool.query(`SELECT FROM ${name}`);
    if (rowCount) found[name] = rowCount;
  }
  return found;
}

// Prende a nota até todos os pedidos, na ordem dada, estarem à espera uns dos outros.
async function crossing(id: string, ...requests: (() => Promise<Response>)[]) {
  const holder = await pool.connect();
  const sent: Promise<Response>[] = [];
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT FROM notes WHERE id = $1 FOR UPDATE", [id]);
    for (const request of requests) {
      sent.push(request());
      await vi.waitFor(async () => {
        const waiting = await holder.query("SELECT FROM pg_locks WHERE NOT granted");
        expect(waiting.rowCount).toBe(sent.length);
      }, 2000);
    }
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
  return Promise.all(sent);
}

test("F03 CA1 • a correção troca o texto, guarda as 2 versões e mantém a autoria", async () => {
  const id = await add();
  const original = (await manager.send("GET", `/api/notes/${id}`)).json<Schemas["Note"]>();
  const corrected = await correct(id);
  expect(answer(corrected)).toEqual([200, { id, version: 2, receivedAt: expect.any(String) }]);

  const author = farm.signedIn("lia").session.person;
  const note = { ...original, version: 2, text: green };
  expect(note.author).toEqual(author);
  for (const reader of [manager, lia]) {
    expect(answer(await reader.send("GET", `/api/notes/${id}`))).toEqual([200, note]);
    const detail = await read(id, reader);
    expect(detail).toEqual({
      note,
      history: [
        {
          version: 2,
          actor: farm.signedIn("gestao").session.person,
          changedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
          reason: "wrong_text",
          text: green,
        },
        { version: 1, actor: author, changedAt: original.receivedAt, reason: null, text: blue },
      ],
      nextCursor: null,
    });
    const changedAt = Date.parse(detail.history[0]?.changedAt ?? "");
    expect(changedAt).toBeGreaterThanOrEqual(Date.parse(original.receivedAt));
    expect(Math.abs(changedAt - Date.now())).toBeLessThan(5000);
    expect([await total("azul", reader), await total("verde", reader)]).toEqual([0, 1]);
  }
});

test("F03 CA1 • histórico longo em páginas, com cursor preso à pessoa, à nota e à consulta", async () => {
  const id = await add();
  const other = await add();
  for (let version = 1; version <= 22; version++) {
    const response = await correct(id, { expectedVersion: version, text: `Texto ${version + 1}` });
    expect(response.statusCode).toBe(200);
  }
  const versions = (detail: Schemas["NoteDetail"]) => detail.history.map((item) => item.version);
  const first = await read(id);
  expect(versions(first)).toEqual(Array.from({ length: 20 }, (_, index) => 23 - index));
  const cursor = first.nextCursor;
  // Uma correção entre as páginas não repete nem pula versão.
  expect((await correct(id, { expectedVersion: 23 })).statusCode).toBe(200);
  const last = (await history(id, { cursor })).json<Schemas["NoteDetail"]>();
  expect([versions(last), last.nextCursor, last.note.version]).toEqual([[3, 2, 1], null, 24]);
  const exact = (await history(id, { limit: 24 })).json<Schemas["NoteDetail"]>();
  expect([exact.history.length, exact.nextCursor]).toEqual([24, null]);

  const listing = (await manager.search({ limit: 1 })).json<Schemas["NotePage"]>().nextCursor;
  expect(listing).not.toBeNull();
  for (const refused of [
    await history(other, { cursor }),
    await history(id, { cursor }, lia),
    await history(id, { cursor: listing }),
    await history(id, { cursor: "x" }),
    await history(id, { limit: 0 }),
    await history(id, { limit: 51 }),
    await history(id, { extra: 1 }),
  ]) {
    expect(answer(refused)).toEqual(invalid);
  }
});

test("F03 CA2 • clique duplo cruzado com outra correção deixa uma só versão 2", async () => {
  const id = await add();
  const key = randomUUID();
  const [first, twin, other] = await crossing(
    id,
    () => correct(id, {}, key),
    () => correct(id, {}, key),
    () => correct(id, { text: "Porteira amarela" }),
  );
  expect(first?.statusCode).toBe(200);
  expect(twin && answer(twin)).toEqual(first && answer(first));
  expect(other && answer(other)).toEqual(conflict);
  expect((await read(id)).history.map((item) => item.text)).toEqual([green, blue]);
  expect(await census()).toEqual({ commands: 2, note_revisions: 1, notes: 1 });
});

test("F03 CA2 • versão que não é a atual dá conflito, não gasta a chave e permite reler e tentar", async () => {
  const id = await add();
  expect((await correct(id)).statusCode).toBe(200);
  const before = await census();
  const key = randomUUID();
  for (const expectedVersion of [1, 3, 2 ** 31 - 1, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    for (const change of [correct, restrict]) {
      const refused = await change(id, { expectedVersion }, key);
      expect([expectedVersion, answer(refused)]).toEqual([expectedVersion, conflict]);
    }
  }
  expect(await census()).toEqual(before);
  const { note } = await read(id);
  const retried = await correct(id, { expectedVersion: note.version, text: "Amarela" }, key);
  expect(retried.json()).toMatchObject({ version: 3 });
  expect((await read(id)).history.map((item) => item.version)).toEqual([3, 2, 1]);
});

test("F03 CA2 • sem motivo, com texto vazio ou por privacidade, a correção cria 0 versões", async () => {
  const id = await add();
  const key = randomUUID();
  const bodies = [
    { reason: undefined },
    { reason: null },
    { reason: "" },
    { reason: "privacy" },
    { reason: "outro" },
    { text: undefined },
    { text: "" },
    { text: " \n\t " },
    { text: "a".repeat(8001) },
    { text: "a\u0000b" },
    { text: 5 },
    { expectedVersion: undefined },
    { expectedVersion: 0 },
    { expectedVersion: "1" },
    { expectedVersion: 1.5 },
    { occurredAt: "2026-06-08T16:35:00-03:00" },
  ];
  for (const body of bodies) {
    expect([body, answer(await correct(id, body, key))]).toEqual([body, invalid]);
  }
  for (const body of [{ reason: undefined }, { reason: "wrong_text" }, { text: green }]) {
    expect([body, answer(await restrict(id, body, key))]).toEqual([body, invalid]);
  }
  expect(answer(await correct(id, {}, "torta"))).toEqual([400, { code: "INVALID_KEY" }]);
  expect(await census()).toEqual({ commands: 1, notes: 1 });
  expect((await correct(id, {}, key)).statusCode).toBe(200);
});

test("F03 CA2 • a chave repete o mesmo recibo e recusa outro corpo, nota ou operação", async () => {
  const id = await add();
  const other = await add();
  const key = randomUUID();
  const receipt = answer(await correct(id, {}, key));
  expect((await correct(id, { expectedVersion: 2, text: "Amarela" })).statusCode).toBe(200);
  const before = await census();
  expect(answer(await correct(id, {}, key))).toEqual(receipt);
  for (const refused of [
    await correct(id, { text: "Outra" }, key),
    await correct(id, { reason: "other" }, key),
    await correct(id, { expectedVersion: 3 }, key),
    await correct(other, {}, key),
    await restrict(id, { expectedVersion: 3 }, key),
    await manager.addNote(green, key),
  ]) {
    expect(answer(refused)).toEqual(otherIntent);
  }
  expect(await census()).toEqual(before);
});

test("F03 CA3 • sem correção, o histórico traz só o original", async () => {
  const id = await add();
  const { note, history, nextCursor } = await read(id, lia);
  expect(history).toEqual([
    { version: 1, actor: note.author, changedAt: note.receivedAt, reason: null, text: blue },
  ]);
  expect(nextCursor).toBeNull();
});

test("F03 CA3 • falha no meio da gravação mantém o original, e a mesma chave funciona depois", async () => {
  const id = await add();
  const before = await census();
  const keys = { correct: randomUUID(), restrict: randomUUID() };
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  // Aqui o recibo e a versão anterior já foram gravados.
  await pool.query(
    "CREATE TRIGGER fail AFTER UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION fail()",
  );
  try {
    for (const failed of [
      await correct(id, {}, keys.correct),
      await restrict(id, {}, keys.restrict),
    ]) {
      expect(answer(failed)).toEqual([503, { code: "UNAVAILABLE" }]);
    }
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
  expect(await census()).toEqual(before);
  expect((await read(id)).history.map((item) => item.text)).toEqual([blue]);
  expect((await correct(id, {}, keys.correct)).json()).toMatchObject({ version: 2 });
  const removed = await restrict(id, { expectedVersion: 2 }, keys.restrict);
  expect(removed.json()).toMatchObject({ version: 3 });
});

test("F03 CA4 • nota com R$ 80 que chega tarde, muda e sai não cria lançamento nem pendência", async () => {
  const id = await add("Paguei R$ 80 na porteira");
  expect((await correct(id, { text: "Paguei R$ 90", reason: "wrong_value" })).statusCode).toBe(200);
  expect((await restrict(id, { expectedVersion: 2 })).statusCode).toBe(200);
  expect(await census()).toEqual({ commands: 3, note_revisions: 1, notes: 1 });
});

test("F03 CA5 • a nota retirada some de detalhe, histórico, busca, totais e cursores já dados", async () => {
  await add("Porteira nova");
  const id = await add();
  await add("Porteira velha");
  expect((await correct(id)).statusCode).toBe(200);
  const cursors = new Map<Browser, { notes: string | null; versions: string | null }>();
  for (const reader of [lia, manager]) {
    expect(await total("porteira", reader)).toBe(3);
    const notes = (await reader.search({ word: "porteira", limit: 1 })).json();
    const versions = (await history(id, { limit: 1 }, reader)).json();
    cursors.set(reader, { notes: notes.nextCursor, versions: versions.nextCursor });
  }
  const key = randomUUID();
  const removed = await restrict(id, { expectedVersion: 2 }, key);
  expect(answer(removed)).toEqual([200, { id, version: 3, receivedAt: expect.any(String) }]);
  for (const [reader, { notes, versions }] of cursors) {
    expect(answer(await reader.send("GET", `/api/notes/${id}`))).toEqual(notFound);
    expect(answer(await history(id, {}, reader))).toEqual(notFound);
    expect(answer(await history(id, { cursor: versions }, reader))).toEqual(notFound);
    expect([
      await total("porteira", reader),
      await total("azul", reader),
      await total("verde", reader),
    ]).toEqual([2, 0, 0]);
    const all = await reader.search();
    expect(all.json()).toMatchObject({ total: 2 });
    const next = await reader.search({ word: "porteira", limit: 1, cursor: notes });
    expect(next.statusCode).toBe(200);
    for (const page of [all, next]) expect(page.body).not.toContain(id);
  }
  // Repetir a mesma retirada confirma. Outra intenção sobre a nota não a encontra.
  const before = await census();
  expect(answer(await restrict(id, { expectedVersion: 2 }, key))).toEqual(answer(removed));
  expect(answer(await restrict(id, { expectedVersion: 3 }))).toEqual(notFound);
  expect(answer(await correct(id, { expectedVersion: 3 }))).toEqual(notFound);
  expect(await census()).toEqual(before);
});

test("F03 CA5 • correção e retirada ao mesmo tempo: vale a primeira, e nada volta a aparecer", async () => {
  const kept = await add();
  const [corrected, late] = await crossing(
    kept,
    () => correct(kept),
    () => restrict(kept),
  );
  expect(corrected?.statusCode).toBe(200);
  expect(late && answer(late)).toEqual(conflict);
  expect((await read(kept)).note).toMatchObject({ version: 2, text: green });

  const gone = await add();
  const [removed, lost] = await crossing(
    gone,
    () => restrict(gone),
    () => correct(gone),
  );
  expect(removed?.statusCode).toBe(200);
  expect(lost && answer(lost)).toEqual(notFound);
  expect(answer(await history(gone))).toEqual(notFound);
  expect(await census()).toEqual({ commands: 4, note_revisions: 1, notes: 2 });
});

test("F03 CA5 • o texto retirado não sobra em resposta, registro, índice nem outra tabela", async () => {
  const written = (["info", "error", "warn", "log"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  try {
    const secret = "segredoinventado";
    const key = randomUUID();
    const id = await add(`Porteira ${secret} um`, key);
    expect((await correct(id, { text: `Porteira ${secret} dois` })).statusCode).toBe(200);
    const responses = [
      await restrict(id, { expectedVersion: 2 }),
      await lia.addNote(`Porteira ${secret} um`, key),
      await correct(id, { expectedVersion: 3, text: `Porteira ${secret} três` }),
    ];
    for (const reader of [lia, manager]) {
      responses.push(
        await reader.send("GET", `/api/notes/${id}`),
        await history(id, {}, reader),
        await reader.search({ word: secret }),
        await reader.search(),
      );
    }
    for (const { body, headers } of responses) {
      expect(body + JSON.stringify(headers)).not.toContain(secret);
    }
    const lines = written.flatMap((spy) => spy.mock.calls);
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain(secret);

    // O apagamento definitivo está fora da fatia. O texto fica só nas duas tabelas do Diário.
    const holders: string[] = [];
    for (const name of await tables()) {
      const { rowCount } = await pool.query(
        `SELECT FROM ${name} t WHERE strpos(t::text, $1) > 0 LIMIT 1`,
        [secret],
      );
      if (rowCount) holders.push(name);
    }
    expect(holders).toEqual(["note_revisions", "notes"]);
    const { rows } = await pool.query(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'notes_words'",
    );
    expect(rows).toEqual([{ indexdef: expect.stringContaining("WHERE (withdrawn_at IS NULL)") }]);
  } finally {
    for (const spy of written) spy.mockRestore();
  }
});

test("F03 CA7 • colega recebe o 404 de nota inexistente, e a equipe não corrige nem retira", async () => {
  const id = await add();
  expect((await correct(id)).statusCode).toBe(200);
  const before = await census();
  for (const target of [id, randomUUID(), "torto"]) {
    expect([target, answer(await history(target, {}, beto))]).toEqual([target, notFound]);
  }
  for (const target of [randomUUID(), "torto"]) {
    for (const response of [
      await history(target),
      await correct(target, { expectedVersion: 2 }),
      await restrict(target, { expectedVersion: 2 }),
    ]) {
      expect([target, answer(response)]).toEqual([target, notFound]);
    }
  }
  for (const change of [correct, restrict]) {
    // O perfil é conferido antes do corpo e da nota.
    for (const refused of [
      await change(id, { expectedVersion: 2 }, undefined, lia),
      await change(id, { expectedVersion: 2 }, undefined, beto),
      await change(id, { reason: "torto" }, undefined, lia),
      await change(randomUUID(), {}, undefined, lia),
    ]) {
      expect(answer(refused)).toEqual([403, { code: "FORBIDDEN" }]);
    }
    expect((await change(id, {}, undefined, farm.browser())).statusCode).toBe(401);
  }
  const forged = farm.signedIn("gestao").browser;
  forged.csrf = "outro";
  expect((await correct(id, { expectedVersion: 2 }, undefined, forged)).statusCode).toBe(403);
  expect((await restrict(id, { expectedVersion: 2 }, undefined, forged)).statusCode).toBe(403);
  expect(await census()).toEqual(before);
  expect((await read(id, lia)).history).toHaveLength(2);
});

test("F03 CA8 • repetir o envio devolve o recibo até a retirada e, depois dela, só o código", async () => {
  const key = randomUUID();
  const created = await lia.addNote(blue, key);
  const { id } = created.json<Schemas["Receipt"]>();
  expect((await correct(id)).statusCode).toBe(200);
  expect(answer(await lia.addNote(blue, key))).toEqual([200, created.json()]);
  expect((await restrict(id, { expectedVersion: 2 })).statusCode).toBe(200);

  const before = await census();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(answer(await lia.addNote(blue, key))).toEqual(withdrawn);
  }
  // Outro conteúdo não é a mesma intenção, e não revela a retirada.
  expect(answer(await lia.addNote(green, key))).toEqual(otherIntent);
  expect(answer(await lia.addNote(blue, key, "2026-06-08T16:36:00-03:00"))).toEqual(otherIntent);
  await pool.query("UPDATE sessions SET revoked_at = now()");
  expect((await lia.addNote(blue, key)).statusCode).toBe(401);
  await farm.reopen();
  expect(await census()).toEqual(before);
  expect([await total("azul", lia), await total("verde", lia)]).toEqual([0, 0]);

  // A chave é de cada pessoa: para o colega, o mesmo envio é uma nota nova.
  expect(await add(blue, key, beto)).not.toBe(id);
});

test("F03 CA5 • repetir a correção devolve o recibo até a retirada e, depois dela, 404", async () => {
  const id = await add();
  const [fix, withdraw] = [randomUUID(), randomUUID()];
  const corrected = await correct(id, {}, fix);
  expect(answer(await correct(id, {}, fix))).toEqual([200, corrected.json()]);
  const gone = await restrict(id, { expectedVersion: 2 }, withdraw);
  expect(gone.statusCode).toBe(200);

  const before = await census();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(answer(await correct(id, {}, fix))).toEqual([404, { code: "NOT_FOUND" }]);
  }
  // Outro conteúdo continua sendo outra intenção.
  expect(answer(await correct(id, { text: "Outro texto" }, fix))).toEqual(otherIntent);
  expect(answer(await restrict(id, { expectedVersion: 2 }, withdraw))).toEqual([200, gone.json()]);
  expect(await census()).toEqual(before);
});

test("F03 004 • o banco não deixa alterar nem apagar uma versão antiga", async () => {
  const id = await add();
  expect((await correct(id)).statusCode).toBe(200);
  for (const sql of ["UPDATE note_revisions SET text = 'x'", "DELETE FROM note_revisions"]) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
  }
  expect((await read(id)).history.map((item) => item.text)).toEqual([green, blue]);
});

test("F03 004 • a migração volta e vai com dados, mas não volta com nota retirada", async () => {
  const id = await add();
  expect((await correct(id)).statusCode).toBe(200);
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
  async function undo() {
    const applied = () => pool.query("SELECT FROM schema_migrations WHERE name = '004_f03'");
    while ((await applied()).rowCount) await run("down");
  }
  try {
    await undo();
    expect((await pool.query("SELECT text FROM notes")).rows).toEqual([{ text: green }]);
    expect(await tables()).not.toContain("note_revisions");
  } finally {
    await run("up");
  }
  const other = await add("Porteira nova");
  expect((await correct(other)).statusCode).toBe(200);
  expect((await restrict(other, { expectedVersion: 2 })).statusCode).toBe(200);
  try {
    await expect(undo()).rejects.toThrow("Existem notas retiradas.");
  } finally {
    await run("up");
  }
  expect(await census()).toEqual({ commands: 5, note_revisions: 1, notes: 2 });
  expect([await total("porteira"), await total("verde")]).toEqual([1, 1]);
});
