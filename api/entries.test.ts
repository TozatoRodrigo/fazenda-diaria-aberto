import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Entry = Schemas["Entry"];
type Answer = Awaited<ReturnType<Browser["send"]>>;

const invalidInput = [400, { code: "INVALID_INPUT" }];
const notFound = [404, { code: "NOT_FOUND" }];
const keyConflict = [409, { code: "KEY_CONFLICT" }];
const invalidDestination = [422, { code: "INVALID_DESTINATION" }];
const futureDay = [422, { code: "FUTURE_DAY" }];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const beef = {
  product: "beef",
  unit: "head",
  category: "Boi gordo",
  eligibleHeads: 8,
  weight: null,
};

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
  await farm.reset("entries", "lots", "stock_moves");
  lia = farm.signedIn("lia").browser;
  beto = farm.signedIn("beto").browser;
  manager = farm.signedIn("gestao").browser;
});

// Total do dia de 08/06 sem destino. Com "shift", a medida passa a ser por turno.
const milking = (
  quantity: string | null,
  { lotId = null as string | null, day = "2026-06-08", shift = "", at = "17:30:00" } = {},
) => ({
  occurredAt: `2026-06-08T${at}-03:00`,
  day,
  operation: {
    kind: "milk_production",
    lotId,
    quantity,
    unit: "litre",
    measurement: shift ? { mode: "shift", shift } : { mode: "day" },
  },
});
const said = (answer: Answer) => [answer.statusCode, answer.json()];
const send = (body: object, key?: string, who = lia) => who.command("/api/entries", body, key);
async function add(body: object, who = lia) {
  const created = await send(body, undefined, who);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Schemas["Receipt"]>();
}
const detail = (id: string, who = lia) => who.send("GET", `/api/entries/${id}`);
const read = async (id: string, who = lia) => {
  const answer = await detail(id, who);
  expect(answer.statusCode).toBe(200);
  return answer.json<Entry>();
};
const search = (body: object = {}, who = lia) => who.send("POST", "/api/entries/search", { body });
const page = async (body: object = {}, who = lia) => {
  const answer = await search(body, who);
  expect(answer.statusCode).toBe(200);
  return answer.json<Schemas["EntryPage"]>();
};
const listed = async (body: object = {}, who = lia) =>
  (await page(body, who)).items.map((entry) => entry.id);

async function lot(label: string, definition: object, quantity?: string) {
  const unit = "unit" in definition ? definition.unit : undefined;
  const opening = quantity && { day: "2026-06-01", quantity, unit };
  const created = await manager.command("/api/lots", {
    label,
    definition,
    ...(opening && { opening }),
  });
  expect(created.statusCode).toBe(201);
  return created.json<Schemas["Receipt"]>().id;
}
const tank = (label = "Tanque 1", quantity?: string) =>
  lot(label, { product: "milk", unit: "litre" }, quantity);

// Tudo o que a fazenda gravou, linha a linha. O estoque entra aqui, com versão e saldo.
async function snapshot() {
  const rows = async (table: string) =>
    (await pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`)).rows;
  return {
    entries: await rows("entries"),
    commands: await rows("commands"),
    lots: await rows("lots"),
    moves: await rows("stock_moves"),
  };
}

test("F05 CA2 • 520 L com dois toques viram 1 pendência com autoria, dia e horários, e o tanque segue em 40 L", async () => {
  const lotId = await tank("Tanque 1", "40");
  const before = await snapshot();
  const [body, key] = [milking("520", { lotId }), randomUUID()];
  const both = await Promise.all([send(body, key), send(body, key)]);
  expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
  const receipt = both[0]?.json<Schemas["Receipt"]>();
  expect(both[1]?.json()).toEqual(receipt);
  expect(receipt).toEqual({
    id: expect.stringMatching(uuid),
    version: 1,
    receivedAt: expect.stringMatching(instant),
  });
  if (!receipt) throw new Error("Recibo ausente.");
  expect(Math.abs(Date.parse(receipt.receivedAt) - Date.now())).toBeLessThan(5000);

  // Resposta perdida: a repetição volta com o mesmo recibo.
  expect(said(await send(body, key))).toEqual([200, receipt]);
  const entry = await read(receipt.id);
  expect(entry).toEqual({
    ...receipt,
    author: farm.signedIn("lia").session.person,
    occurredAt: "2026-06-08T20:30:00.000Z",
    day: "2026-06-08",
    operation: body.operation,
    state: "pending",
    reason: null,
  });
  expect(await page()).toEqual({ items: [entry], nextCursor: null });
  expect(await page({}, manager)).toEqual({ items: [entry], nextCursor: null });

  const after = await snapshot();
  expect([after.lots, after.moves]).toEqual([before.lots, before.moves]);
  expect([after.entries.length, after.commands.length]).toEqual([1, before.commands.length + 1]);
  const balance = (await manager.send("GET", `/api/lots/${lotId}`)).json<Schemas["Lot"]>();
  expect([balance.version, balance.physical]).toEqual([1, "40"]);
});

test("F05 CA2 • destino que não existe, de café ou de gado recebe a mesma recusa, com 0 lançamentos", async () => {
  const wrong = [
    randomUUID(),
    "00000000-0000-0000-0000-000000000000",
    await lot("Sacas", { product: "coffee", unit: "bag60kg" }),
    await lot("Terreiro", { product: "coffee", unit: "kgHarvest" }),
    await lot("Corte", beef),
  ];
  const before = await snapshot();
  const key = randomUUID();
  const bodies = new Set<string>();
  for (const who of [lia, manager]) {
    for (const lotId of wrong) {
      const refused = await send(milking("520", { lotId }), key, who);
      expect([lotId, ...said(refused)]).toEqual([lotId, ...invalidDestination]);
      const { date: _date, ...headers } = refused.headers;
      bodies.add(JSON.stringify([refused.body, headers]));
    }
  }
  expect(bodies.size).toBe(1);
  expect(await snapshot()).toEqual(before);

  // A recusa não gasta a chave. Tanque sem saldo conhecido e "Conferir depois" são aceitos.
  const lotId = await tank();
  expect((await send(milking("520", { lotId }), key)).statusCode).toBe(201);
  const later = await add(milking("520"));
  expect((await read(later.id)).operation).toMatchObject({ lotId: null, quantity: "520" });
});

test("F05 CA2 • o dia seguinte só entra depois da meia-noite na fazenda, e dia passado é aceito", async () => {
  const key = randomUUID();
  const tomorrow = milking("520", { day: "2026-06-09" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Em UTC já é dia 09. Na fazenda ainda é dia 08.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    const before = await snapshot();
    for (const day of ["2026-06-09", "2026-07-01", "9999-12-31"]) {
      expect([day, ...said(await send(milking("520", { day }), key))]).toEqual([day, ...futureDay]);
    }
    expect(await snapshot()).toEqual(before);
    for (const day of ["2026-06-08", "2026-06-07", "2020-02-29"]) {
      expect((await read((await add(milking("520", { day }))).id)).day).toBe(day);
    }
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    expect((await send(tomorrow, key)).statusCode).toBe(201);
  } finally {
    vi.useRealTimers();
  }
});

test("F05 CA2 • hora do fato de dia que não chegou na fazenda é recusada, e a de hoje mais tarde é aceita", async () => {
  const key = randomUUID();
  const happened = (occurredAt: string) => ({ ...milking("520"), occurredAt });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-08T20:30:00.000Z");
    const before = await snapshot();
    // Amanhã começa às 03:00 em UTC, qualquer que seja o fuso escrito na hora.
    const ahead = [
      "2026-06-09T00:00:00-03:00",
      "2026-06-09T03:00:00Z",
      "2026-06-08T23:00:00-05:00",
      "9998-01-01T12:00:00Z",
    ];
    for (const occurredAt of ahead) {
      const refused = await send(happened(occurredAt), key);
      expect([occurredAt, ...said(refused)]).toEqual([occurredAt, ...futureDay]);
    }
    expect(await snapshot()).toEqual(before);
    // Hoje mais tarde, passado e ano com menos de 4 algarismos. O primeiro usa a chave das recusas.
    const accepted = [
      "2026-06-09T02:59:59.999Z",
      "2026-06-07T12:00:00.000Z",
      "0999-06-01T12:00:00.000Z",
    ];
    for (const [index, occurredAt] of accepted.entries()) {
      const created = await send(happened(occurredAt), index ? undefined : key);
      expect([occurredAt, created.statusCode]).toEqual([occurredAt, 201]);
      expect((await read(created.json<Schemas["Receipt"]>().id)).occurredAt).toBe(occurredAt);
    }
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    expect((await send(happened("2026-06-09T00:00:00-03:00"))).statusCode).toBe(201);
  } finally {
    vi.useRealTimers();
  }
});

test("F05 CA3 • 12,5 L da manhã sem destino chega como 1 pendência, e os três turnos são aceitos", async () => {
  const morning = milking("12.5", { shift: "morning" });
  const { id } = await add(morning);
  expect(await page({ day: "2026-06-08" })).toMatchObject({
    items: [{ id, state: "pending", operation: morning.operation }],
    nextCursor: null,
  });
  for (const shift of ["afternoon", "night"]) {
    const { operation } = await read((await add(milking("12.5", { shift }))).id);
    expect(operation).toMatchObject({ measurement: { mode: "shift", shift } });
  }
});

test("F05 CA3 • quantidade em branco chega nula e pendente, e os extremos voltam iguais", async () => {
  for (const quantity of [null, "0.001", "999999999999.999"]) {
    const entry = await read((await add(milking(quantity))).id);
    expect([entry.state, entry.operation]).toEqual(["pending", milking(quantity).operation]);
  }
});

test("F05 CA3 • turno ausente, zero, negativo e outro formato errado dão 400 e 0 gravações", async () => {
  const valid = milking("520");
  const operation = (changes: object) => ({
    ...valid,
    operation: { ...valid.operation, ...changes },
  });
  const wrong: object[] = [
    ...["0", "0.000", "-1", "12,5", "1.2345", "1000000000000", "01", "1e3", " 5", "", 520, 0].map(
      (quantity) => operation({ quantity }),
    ),
    ...[
      { mode: "shift" },
      { mode: "shift", shift: null },
      { mode: "shift", shift: "" },
      { mode: "shift", shift: "manhã" },
      { mode: "shift", shift: "Morning" },
      { mode: "day", shift: "morning" },
      { mode: "week" },
      {},
      null,
    ].map((measurement) => operation({ measurement })),
    ...["", "Tanque 1", `urn:uuid:${randomUUID()}`, 1].map((lotId) => operation({ lotId })),
    ...["kind", "lotId", "quantity", "unit", "measurement"].map((name) =>
      operation({ [name]: undefined }),
    ),
    ...["occurredAt", "day", "operation"].map((name) => ({ ...valid, [name]: undefined })),
    ...["2026-02-30", "0000-01-01", "08/06/2026", "2026-06-08T10:00:00Z", "", null].map((day) => ({
      ...valid,
      day,
    })),
    ...["2026-06-08T17:30:00", "2026-06-08 17:30:00-03:00", "9999-12-31T23:59:59-03:00", null].map(
      (occurredAt) => ({ ...valid, occurredAt }),
    ),
    operation({ unit: "kgLive" }),
    operation({ kind: "production" }),
    [],
  ];
  const before = await snapshot();
  for (const body of wrong) {
    expect([body, ...said(await send(body))]).toEqual([body, ...invalidInput]);
  }
  for (const key of ["", "ordenha-1", "12345678-0000-1000-8000-000000000001"]) {
    expect(said(await send(valid, key))).toEqual([400, { code: "INVALID_KEY" }]);
  }
  const keyless = await lia.send("POST", "/api/entries", { body: valid });
  expect(said(keyless)).toEqual([400, { code: "INVALID_KEY" }]);
  expect(await snapshot()).toEqual(before);
});

test("F05 CA5 • sessão vencida ou ausente não envia, não lê e não recupera o recibo", async () => {
  const [body, key] = [milking("520"), randomUUID()];
  const sent = await send(body, key);
  const { id } = sent.json<Schemas["Receipt"]>();
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  const before = await snapshot();
  for (const who of [lia, farm.browser()]) {
    for (const answer of [
      await send(body, key, who),
      await send(body, undefined, who),
      await send({ any: 1 }, undefined, who),
      await search({}, who),
      await detail(id, who),
    ]) {
      expect(said(answer)).toEqual([401, { code: "UNAUTHENTICATED" }]);
    }
  }
  expect(await snapshot()).toEqual(before);
  await farm.reopen();
  expect(said(await send(body, key))).toEqual([200, sent.json()]);
});

test("F05 CA5 • sem a proteção contra pedido forjado dá 403, sem gravar", async () => {
  const before = await snapshot();
  const headers = { "x-csrf-token": "", "idempotency-key": randomUUID() };
  for (const [url, body] of [
    ["/api/entries", milking("520")],
    ["/api/entries/search", {}],
  ] as const) {
    const forged = await lia.send("POST", url, { body, headers });
    expect(said(forged)).toEqual([403, { code: "FORBIDDEN" }]);
  }
  expect(await snapshot()).toEqual(before);
});

test("F05 CA7 • Lia lista e abre só o próprio registro, e a gestão vê os dois com a autoria", async () => {
  const lotId = await tank();
  const body = milking("520", { lotId });
  const theirs = await add(body, beto);
  const mine = await add(body);
  for (const filter of [
    {},
    { limit: 1 },
    { day: "2026-06-08" },
    { activity: "milk" },
    { state: "pending" },
    { kind: "production" },
  ]) {
    const answer = await search(filter);
    expect(answer.json()).toEqual({ items: [await read(mine.id)], nextCursor: null });
    expect(answer.body).not.toMatch(/suspectedDuplicate|relatedEntryId/);
  }
  const own = await detail(mine.id);
  expect(own.body).not.toMatch(/suspectedDuplicate|relatedEntryId/);
  for (const id of [theirs.id, theirs.id.toUpperCase(), randomUUID(), "1", `${mine.id}%00`]) {
    expect([id, ...said(await detail(id))]).toEqual([id, ...notFound]);
  }
  const all = await page({}, manager);
  expect(all.items.map((entry) => [entry.id, entry.author.alias]).sort()).toEqual(
    [
      [mine.id, "Lia"],
      [theirs.id, "Beto"],
    ].sort(),
  );
  expect((await read(theirs.id, manager)).author.alias).toBe("Beto");
});

test("F05 CA7 • autoria, situação e outros campos a mais dão 400 e 0 lançamentos", async () => {
  const valid = milking("520");
  const before = await snapshot();
  for (const extra of [
    { author: farm.signedIn("beto").session.person },
    { state: "reviewed" },
    { receivedAt: "2026-06-08T20:30:00Z" },
    { id: randomUUID() },
    { version: 2 },
    { reason: null },
    { suspectedDuplicate: false },
    { relatedEntryId: randomUUID() },
  ]) {
    for (const who of [lia, manager]) {
      for (const body of [
        { ...valid, ...extra },
        { ...valid, operation: { ...valid.operation, ...extra } },
      ]) {
        expect([body, ...said(await send(body, undefined, who))]).toEqual([body, ...invalidInput]);
      }
    }
  }
  expect(await snapshot()).toEqual(before);
});

test("F05 CA8 • salva às 23h58 e recebida às 00h03, a repetição devolve o recibo e 510 L dá 409", async () => {
  const lotId = await tank("Tanque 1", "40");
  const [body, key] = [milking("520", { lotId, at: "23:58:00" }), randomUUID()];
  const { id } = (await send(body, key)).json<Schemas["Receipt"]>();
  // A chegada às 00h03 é simulada nas duas tabelas que a guardam.
  const receivedAt = "2026-06-09T03:03:00.000Z";
  await pool.query("UPDATE commands SET received_at = $1 WHERE record_id = $2", [receivedAt, id]);
  await pool.query("UPDATE entries SET received_at = $1 WHERE id = $2", [receivedAt, id]);
  const before = await snapshot();

  // Conferida antes da regra: com a chave já usada, nem destino errado nem dia futuro mudam a resposta.
  for (const other of [
    milking("510", { lotId, at: "23:58:00" }),
    milking("520", { lotId, at: "23:59:00" }),
    milking("520", { at: "23:58:00" }),
    milking("520", { lotId, at: "23:58:00", shift: "night" }),
    milking("520", { lotId, at: "23:58:00", day: "2026-06-09" }),
    milking("520", { lotId: randomUUID(), at: "23:58:00" }),
    milking("520", { lotId, at: "23:58:00", day: "9999-12-31" }),
  ]) {
    expect([other, ...said(await send(other, key))]).toEqual([other, ...keyConflict]);
  }
  const { operation, day, occurredAt } = body;
  const reordered = { operation, day, occurredAt };
  for (const same of [body, reordered]) {
    expect(said(await send(same, key))).toEqual([200, { id, version: 1, receivedAt }]);
  }
  expect(await snapshot()).toEqual(before);
  expect(await read(id)).toMatchObject({
    day: "2026-06-08",
    occurredAt: "2026-06-09T02:58:00.000Z",
    receivedAt,
    operation: { quantity: "520" },
  });
  for (const who of [lia, manager]) {
    expect(await listed({ day: "2026-06-08" }, who)).toEqual([id]);
    expect(await listed({ day: "2026-06-09" }, who)).toEqual([]);
  }
});

test("F05 CA8 • 520 e 510 L ao mesmo tempo com a mesma chave deixam 1 lançamento", async () => {
  for (let round = 0; round < 5; round++) {
    const key = randomUUID();
    const answers = await Promise.all([send(milking("520"), key), send(milking("510"), key)]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409]);
    const winner = answers[0]?.statusCode === 201 ? "520" : "510";
    const { items } = await page();
    expect(items.map((entry) => entry.operation)).toEqual([milking(winner).operation]);
    await farm.reset("entries");
  }
});

test("F05 CA8 • a chave é de quem envia e não passa de uma nota para uma ordenha", async () => {
  const [body, key] = [milking("520"), randomUUID()];
  const mine = (await send(body, key)).json<Schemas["Receipt"]>();
  const other = await send(body, key, beto);
  expect(other.statusCode).toBe(201);
  const theirs = other.json<Schemas["Receipt"]>();
  expect(theirs.id).not.toBe(mine.id);
  expect((await read(theirs.id, beto)).author.alias).toBe("Beto");
  const note = randomUUID();
  expect((await lia.addNote("Nota inventada", note)).statusCode).toBe(201);
  expect(said(await send(body, note))).toEqual(keyConflict);
  expect(said(await lia.addNote("Nota inventada", key))).toEqual(keyConflict);
  expect(await listed()).toEqual([mine.id]);
});

test("F05 CA8 • falha ao gravar não deixa recibo, e a mesma chave funciona depois", async () => {
  const key = randomUUID();
  const before = await snapshot();
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    "CREATE TRIGGER fail AFTER INSERT ON entries FOR EACH ROW EXECUTE FUNCTION fail()",
  );
  try {
    expect(said(await send(milking("520"), key))).toEqual([503, { code: "UNAVAILABLE" }]);
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
  expect(await snapshot()).toEqual(before);
  expect((await send(milking("520"), key)).statusCode).toBe(201);
});

test("F05 CA7 • registros da mesma hora paginam sem repetir, pular nem revelar os do colega", async () => {
  // Quatro no mesmo instante e três em outro, com um do colega entre cada um.
  for (let index = 0; index < 7; index++) {
    const body = milking("520", { at: index < 4 ? "10:00:00" : "11:00:00" });
    await add(body);
    await add(body, beto);
  }
  const ordered = async (who: string) => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT e.id FROM entries e JOIN users u ON u.id = e.author_id
       WHERE $1 IN (u.identifier, 'gestao') ORDER BY occurred_at DESC, e.id DESC`,
      [who],
    );
    return rows.map((row) => row.id);
  };
  for (const [who, name] of [
    [lia, "lia"],
    [manager, "gestao"],
  ] as const) {
    const all = await ordered(name);
    for (const limit of [1, 3, 7, 14]) {
      const found: string[][] = [];
      let cursor: string | null = null;
      do {
        const next: Schemas["EntryPage"] = await page({ limit, ...(cursor && { cursor }) }, who);
        found.push(next.items.map((entry) => entry.id));
        cursor = next.nextCursor;
      } while (cursor && found.length <= all.length);
      expect(found.flat()).toEqual(all);
      expect(found).toHaveLength(Math.ceil(all.length / limit));
    }
  }

  // Um registro novo entre duas páginas não desloca a segunda. Sem limite, vêm 20.
  const mine = await ordered("lia");
  const first = await page({ limit: 3 });
  for (let index = 0; index < 14; index++) await add(milking("1", { at: "12:00:00" }));
  expect(await listed({ limit: 3, cursor: first.nextCursor })).toEqual(mine.slice(3, 6));
  expect(await listed()).toHaveLength(20);
});

test("F05 CA7 • cursor de outra pessoa, consulta ou filtro e busca inválida dão 400", async () => {
  for (const quantity of ["1", "2"]) {
    await add(milking(quantity));
    await lia.addNote(`Nota ${quantity}`);
  }
  const { nextCursor: cursor } = await page({ limit: 1 });
  const note = (await lia.search({ limit: 1 })).json<{ nextCursor: string }>().nextCursor;
  for (const [body, who] of [
    [{ cursor }, beto],
    [{ cursor }, manager],
    [{ cursor, day: "2026-06-08" }, lia],
    [{ cursor, activity: "milk" }, lia],
    [{ cursor, state: "pending" }, lia],
    [{ cursor, kind: "production" }, lia],
    [{ cursor: note }, lia],
    [{ cursor: `x${cursor}` }, lia],
    [{ limit: 0 }, lia],
    [{ limit: 51 }, lia],
    [{ day: "2026-02-30" }, lia],
    [{ activity: "general" }, lia],
    [{ state: "deleted" }, lia],
    [{ kind: "milk_production" }, lia],
    [{ author: randomUUID() }, lia],
  ] as const) {
    expect([body, ...said(await search(body, who))]).toEqual([body, ...invalidInput]);
  }
  expect((await search({ cursor })).statusCode).toBe(200);
});

// Tipos que só as próximas fatias recebem, para provar o filtro e as restrições desde já.
const insert = `INSERT INTO entries (author_id, occurred_at, day, operation)
  SELECT id, now(), '2026-06-08', $1 FROM users WHERE identifier = 'lia' RETURNING id`;

test("F05 • cada registro cai em um filtro de tipo só, e a atividade acompanha o tipo", async () => {
  const kinds: Record<string, string[]> = {
    milk: ["milk_production", "milk_use", "milk_discard", "milk_collection"],
    coffee: ["coffee_harvest", "coffee_processing"],
    beef: ["cattle_in", "cattle_out", "weighing"],
  };
  for (const kind of Object.values(kinds).flat()) await pool.query(insert, [{ kind, lotId: null }]);
  for (const activity of ["milk", "general", null]) {
    await pool.query(insert, [{ kind: "expense", activity }]);
  }
  await pool.query(insert, [{ kind: "no_activity", activity: "beef" }]);
  const found = async (body: object) =>
    (await page({ limit: 50, ...body })).items.map((entry) => entry.operation.kind).sort();

  expect(await found({ kind: "production" })).toEqual(Object.values(kinds).flat().sort());
  expect(await found({ kind: "expense" })).toEqual(["expense", "expense", "expense"]);
  expect(await found({ kind: "no_activity" })).toEqual(["no_activity"]);
  expect(await found({})).toHaveLength(13);
  expect(await found({ activity: "milk" })).toEqual([...(kinds.milk ?? []), "expense"].sort());
  expect(await found({ activity: "coffee" })).toEqual(kinds.coffee);
  expect(await found({ activity: "beef" })).toEqual([...(kinds.beef ?? []), "no_activity"].sort());
  expect(await found({ activity: "beef", kind: "production" })).toEqual(kinds.beef);

  await pool.query(
    "UPDATE entries SET state = 'returned', reason = 'missing_data' WHERE kind = $1",
    ["weighing"],
  );
  expect((await page({ state: "returned" })).items).toMatchObject([
    { state: "returned", reason: "missing_data", operation: { kind: "weighing" } },
  ]);
  expect(await found({ state: "pending" })).toHaveLength(12);
  expect(await found({ day: "2026-06-07" })).toEqual([]);
});

test("F05 • o banco recusa quantidade sem valor, tipo desconhecido e lote que não existe", async () => {
  const { operation } = milking("520");
  for (const [changes, code] of [
    [{ quantity: "0" }, "23514"],
    [{ quantity: "-1" }, "23514"],
    [{ kind: "milk" }, "23514"],
    [{ kind: undefined }, "23502"],
    [{ lotId: randomUUID() }, "23503"],
  ] as const) {
    const refused = pool.query(insert, [{ ...operation, ...changes }]);
    await expect(refused, JSON.stringify(changes)).rejects.toMatchObject({ code });
  }
  expect(await listed()).toEqual([]);
});

test("F05 006 • a migração volta e vai com dados, sem tocar no que já existia", async () => {
  const lotId = await tank("Tanque 1", "40");
  await add(milking("520", { lotId }));
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '006_f05'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  await run("up");
  const before = await snapshot();
  expect(before.entries).toHaveLength(1);
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT relname FROM pg_class WHERE relname ~ '^entries'");
    expect(rows).toEqual([]);
  } finally {
    await run("up");
  }
  expect(await snapshot()).toEqual({ ...before, entries: [] });
  await add(milking("520", { lotId }));
});
