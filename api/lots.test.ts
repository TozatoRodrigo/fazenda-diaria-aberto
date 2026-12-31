import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { lockLot } from "./lots.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Lot = Schemas["Lot"];
type Line = Schemas["StockLine"];
type History = { items: Line[]; nextCursor: string | null };

const businessRule = 422;
const nameTaken = [409, { code: "NAME_TAKEN" }];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const june = { from: "2026-06-01", to: "2026-06-30" };

const milk = { product: "milk", unit: "litre" };
const coffee = { product: "coffee", unit: "bag60kg" };
const harvest = { product: "coffee", unit: "kgHarvest" };
const beef = {
  product: "beef",
  unit: "head",
  category: "Boi gordo",
  eligibleHeads: 8,
  weight: null,
};
const count = (quantity: string, unit = "litre", day = "2026-06-01") => ({ day, quantity, unit });
const tank = { label: "Tanque 1", definition: milk };

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("lots", "stock_moves");
  manager = farm.signedIn("gestao").browser;
});

// Tudo o que foi gravado, em qualquer tabela que não seja de conta ou acesso.
async function census() {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL
       ('{users,devices,sessions,login_attempts,schema_migrations}') ORDER BY 1`,
  );
  const found: Record<string, number> = {};
  for (const { name } of rows) {
    const { rowCount } = await pool.query(`SELECT FROM ${name}`);
    if (rowCount) found[name] = rowCount;
  }
  return found;
}
async function add(body: object) {
  const created = await manager.command("/api/lots", body);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Schemas["Receipt"]>().id;
}
async function read(id: string) {
  const response = await manager.send("GET", `/api/lots/${id}`);
  expect(response.statusCode).toBe(200);
  return response.json<Lot>();
}
const open = (id: string, opening: object, expectedVersion = 1, key?: string) =>
  manager.command(`/api/lots/${id}/moves`, { expectedVersion, kind: "opening", opening }, key);
const search = (body: object = {}, who = manager) => who.send("POST", "/api/lots/search", { body });
const options = (body: object = {}, who = manager) =>
  who.send("POST", "/api/options/search", { body });
const history = (id: string, body: object = june, who = manager) =>
  who.send("POST", `/api/lots/${id}/history`, { body });

// Percorre todas as páginas e confere o tamanho e o fim de cada uma.
async function walk<T>(limit: number, total: number, next: (cursor: object) => Promise<Page<T>>) {
  const pages: T[][] = [];
  let cursor: string | null = null;
  do {
    const page: Page<T> = await next({ limit, ...(cursor && { cursor }) });
    pages.push(page.items);
    cursor = page.nextCursor;
  } while (cursor && pages.length <= total);
  expect(pages.map((items) => items.length)).toEqual(
    Array.from({ length: Math.ceil(total / limit) }, (_, page) =>
      Math.min(limit, total - page * limit),
    ),
  );
  return pages.flat();
}
type Page<T> = { items: T[]; nextCursor: string | null };

test("F04 CA1 • sem lotes a lista vem vazia, e um lote sem abertura tem o saldo desconhecido", async () => {
  expect((await search()).json()).toEqual({ items: [], nextCursor: null });
  expect((await options()).json()).toEqual({ destinations: [], nextCursor: null });
  const created = await manager.command("/api/lots", tank);
  expect(created.statusCode).toBe(201);
  const receipt = created.json<Schemas["Receipt"]>();
  expect(receipt).toEqual({
    id: expect.stringMatching(uuid),
    version: 1,
    receivedAt: expect.stringMatching(instant),
  });
  const lot = await read(receipt.id);
  expect(lot).toEqual({
    id: receipt.id,
    version: 1,
    ...tank,
    opening: null,
    physical: null,
    reserved: "0",
    free: null,
    availableToSell: null,
    asOf: expect.stringMatching(instant),
  });
  expect(Math.abs(Date.parse(lot.asOf) - Date.now())).toBeLessThan(5000);
  const page = await search();
  expect(page.statusCode).toBe(200);
  expect(page.json()).toEqual({
    items: [{ ...lot, asOf: expect.stringMatching(instant) }],
    nextCursor: null,
  });
  expect((await history(receipt.id)).json()).toEqual({ items: [], nextCursor: null });
  expect(await census()).toEqual({ commands: 1, lots: 1 });
});

test("F04 CA2 • dois toques em 40 L fazem 1 abertura de 40, sem produção, receita ou caixa", async () => {
  const id = await add(tank);
  const key = randomUUID();
  const both = await Promise.all([open(id, count("40"), 1, key), open(id, count("40"), 1, key)]);
  expect(both.map((response) => response.statusCode).sort()).toEqual([200, 201]);
  expect(both[0]?.json()).toEqual(both[1]?.json());
  expect(both[0]?.json()).toMatchObject({ id, version: 2 });
  expect(await read(id)).toMatchObject({
    version: 2,
    opening: count("40"),
    physical: "40",
    reserved: "0",
    free: "40",
    availableToSell: "40",
  });
  expect((await history(id)).json()).toEqual({
    items: [
      {
        id: expect.stringMatching(uuid),
        originId: id,
        day: "2026-06-01",
        kind: "opening",
        direction: "in",
        quantity: "40",
        unit: "litre",
        reason: null,
        physicalAfter: "40",
        reservedAfter: "0",
      },
    ],
    nextCursor: null,
  });
  expect(await census()).toEqual({ commands: 2, lots: 1, stock_moves: 1 });

  const { session } = farm.signedIn("gestao");
  const { rows } = await pool.query("SELECT actor_id FROM stock_moves");
  expect(rows).toEqual([{ actor_id: session.person.id }]);
});

test("F04 CA2 • zero medido é conhecido, na criação e depois, e o decimal volta sem zeros à direita", async () => {
  const other = await add({ label: "Tanque 2", definition: milk, opening: count("0") });
  const known = { physical: "0", reserved: "0", free: "0", availableToSell: "0" };
  expect(await read(other)).toMatchObject({ version: 1, opening: count("0"), ...known });
  const later = await add(tank);
  expect((await open(later, count("0.000"))).statusCode).toBe(201);
  expect(await read(later)).toMatchObject({ version: 2, opening: count("0"), ...known });

  for (const [sent, stored] of [
    ["40.500", "40.5"],
    ["0.001", "0.001"],
    ["1200.0", "1200"],
    ["999999999999.999", "999999999999.999"],
  ] as const) {
    const id = await add({ label: `Tanque ${sent}`, definition: milk, opening: count(sent) });
    expect(await read(id)).toMatchObject({
      opening: count(stored),
      physical: stored,
      free: stored,
      availableToSell: stored,
    });
    const [line] = (await history(id)).json<History>().items;
    expect([line?.quantity, line?.physicalAfter]).toEqual([stored, stored]);
  }
});

test("F04 CA1 a CA3 • o saldo inicial só entra a partir da meia-noite do dia informado na fazenda", async () => {
  const id = await add(tank);
  const other = { label: "Tanque 2", definition: milk, opening: count("40") };
  const [createKey, moveKey] = [randomUUID(), randomUUID()];
  const attempt = () =>
    Promise.all([
      manager.command("/api/lots", other, createKey),
      open(id, count("40"), 1, moveKey),
    ]);
  const before = await census();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-01T02:59:59.999Z");
    const stale = await open(id, count("40"), 2);
    expect([stale.statusCode, stale.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
    for (const refused of await attempt()) {
      expect([refused.statusCode, refused.json()]).toEqual([422, { code: "FUTURE_DAY" }]);
    }
    expect(await census()).toEqual(before);
    expect(await read(id)).toMatchObject({ version: 1, physical: null, opening: null });

    vi.setSystemTime("2026-06-01T03:00:00.000Z");
    const [created, moved] = await attempt();
    expect([created.statusCode, moved.statusCode]).toEqual([201, 201]);
    for (const lot of [id, created.json<Schemas["Receipt"]>().id]) {
      expect(await read(lot)).toMatchObject({ physical: "40", opening: count("40") });
    }
    expect(await census()).toEqual({ commands: 3, lots: 2, stock_moves: 2 });
  } finally {
    vi.useRealTimers();
  }
});

test("F04 CA3 • pesagem de ontem e de hoje entra, e a de amanhã na fazenda só depois da meia-noite", async () => {
  const weighed = (day: string) => ({
    label: `Corte ${day}`,
    definition: { ...beef, weight: { basis: "average", kg: "450", weighedOn: day } },
  });
  const tomorrow = weighed("2026-06-09");
  const key = randomUUID();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const lot of [weighed("2026-06-07"), weighed("2026-06-08")]) {
      expect((await read(await add(lot))).definition).toEqual(lot.definition);
    }
    const before = await census();
    expect(before).toEqual({ commands: 2, lots: 2 });
    const opened = { ...tomorrow, opening: count("12", "head") };
    for (const body of [tomorrow, opened]) {
      const refused = await manager.command("/api/lots", body, key);
      expect([refused.statusCode, refused.json()]).toEqual([422, { code: "FUTURE_DAY" }]);
    }
    expect(await census()).toEqual(before);

    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    expect((await manager.command("/api/lots", tomorrow, key)).statusCode).toBe(201);
    expect(await census()).toEqual({ commands: 3, lots: 3 });
  } finally {
    vi.useRealTimers();
  }
});

test("F04 CA3 • relê 100 sacas com praça, qualidade, talhão e safra, sem somar o café em processamento", async () => {
  const definition = { ...coffee, plot: "Sul", crop: "2026", quality: "Tipo A" };
  const full = { label: "Café A", definition, market: "Interior do ES" };
  const id = await add({ ...full, opening: count("100", "bag60kg") });
  const plain = await add({
    label: "Café B",
    definition: coffee,
    opening: count("10", "bag60kg"),
  });
  const drying = await add({
    label: "Terreiro",
    definition: harvest,
    opening: count("900", "kgHarvest"),
  });
  expect(await read(id)).toEqual({
    id,
    version: 1,
    ...full,
    opening: count("100", "bag60kg"),
    physical: "100",
    reserved: "0",
    free: "100",
    availableToSell: "100",
    asOf: expect.stringMatching(instant),
  });
  const bare = await read(plain);
  expect(bare.definition).toEqual(coffee);
  expect(bare).not.toHaveProperty("market");
  expect(await read(drying)).toMatchObject({
    definition: harvest,
    physical: "900",
    free: "900",
    availableToSell: "0",
  });
  const listed = (await search({ activity: "coffee" })).json<Schemas["LotPage"]>().items;
  expect(listed.map((lot) => [lot.definition.unit, lot.physical])).toEqual([
    ["kgHarvest", "900"],
    ["bag60kg", "10"],
    ["bag60kg", "100"],
  ]);
});

test("F04 CA3 • de 12 cabeças com 8 elegíveis só 8 podem ser vendidas, e sem elegíveis não se sabe", async () => {
  const weight = { basis: "average", kg: "450.5", weighedOn: "2026-06-08" };
  const lots: [object, object][] = [
    [
      { ...beef, weight },
      { physical: "12", free: "12", availableToSell: "8" },
    ],
    [
      { ...beef, eligibleHeads: 0 },
      { physical: "12", free: "12", availableToSell: "0" },
    ],
    [
      { ...beef, eligibleHeads: null },
      { physical: "12", free: "12", availableToSell: null },
    ],
    [
      { ...beef, eligibleHeads: 12 },
      { physical: "12", free: "12", availableToSell: "12" },
    ],
  ];
  for (const [index, [definition, balance]] of lots.entries()) {
    const id = await add({ label: `Corte ${index}`, definition, opening: count("12", "head") });
    const lot = await read(id);
    expect(lot).toMatchObject({ reserved: "0", ...balance });
    expect(lot.definition).toEqual(definition);
  }
  // Reserva da base fictícia, até a F20: 3 das 8 elegíveis já têm dono.
  const id = await add({ label: "Corte", definition: beef, opening: count("12", "head") });
  await pool.query("UPDATE lots SET reserved = 3 WHERE id = $1", [id]);
  expect(await read(id)).toMatchObject({ reserved: "3", free: "9", availableToSell: "5" });
});

test("F04 CA4 • segunda abertura, unidade errada e fração de cabeça não mudam nada", async () => {
  const opened = await add({ ...tank, opening: count("40") });
  const closed = await add({ label: "Tanque 2", definition: milk });
  const cattle = await add({ label: "Corte Sul", definition: beef });
  const before = await pool.query("SELECT * FROM lots ORDER BY id");
  const rows = await census();
  const create = (definition: object, opening: object) =>
    manager.command("/api/lots", { label: "Outro", definition, opening });
  const refusals: [string, () => ReturnType<typeof open>, number, string][] = [
    ["segunda abertura", () => open(opened, count("50")), businessRule, "INVALID_STATE"],
    ["segunda igual", () => open(opened, count("40")), businessRule, "INVALID_STATE"],
    ["versão antiga", () => open(opened, count("50"), 2), 409, "VERSION_CONFLICT"],
    ["versão enorme", () => open(closed, count("5"), 2 ** 53 - 1), 409, "VERSION_CONFLICT"],
    ["unidade", () => open(closed, count("5", "head")), businessRule, "INCOMPATIBLE_UNIT"],
    [
      "sacas em lote de kg",
      () => create(harvest, count("5", "bag60kg")),
      businessRule,
      "INCOMPATIBLE_UNIT",
    ],
    [
      "kg em lote de sacas",
      () => create(coffee, count("5", "kgHarvest")),
      businessRule,
      "INCOMPATIBLE_UNIT",
    ],
    ["1,5 cabeça", () => open(cattle, count("1.5", "head")), 400, "INVALID_INPUT"],
    ["1,5 cabeça ao criar", () => create(beef, count("1.5", "head")), 400, "INVALID_INPUT"],
    ["8 elegíveis em 7", () => open(cattle, count("7", "head")), businessRule, "INVALID_STATE"],
    [
      "8 elegíveis em 7 ao criar",
      () => create(beef, count("7", "head")),
      businessRule,
      "INVALID_STATE",
    ],
    ["lote que não existe", () => open(randomUUID(), count("5")), 404, "NOT_FOUND"],
    ["id malformado", () => open("1", count("5")), 404, "NOT_FOUND"],
  ];
  for (const [name, attempt, status, code] of refusals) {
    const refused = await attempt();
    expect([name, refused.statusCode, refused.json()]).toEqual([name, status, { code }]);
  }
  expect(await census()).toEqual(rows);
  expect((await pool.query("SELECT * FROM lots ORDER BY id")).rows).toEqual(before.rows);
  expect((await open(cattle, count("8", "head"))).statusCode).toBe(201);
});

test("F04 CA4 • falha no meio da escrita não deixa lote nem recibo, e a mesma chave funciona depois", async () => {
  const closed = await add(tank);
  const before = await census();
  const key = { add: randomUUID(), open: randomUUID() };
  const body = { label: "Tanque 2", definition: milk, opening: count("40") };
  const attempts = () =>
    Promise.all([
      manager.command("/api/lots", body, key.add),
      open(closed, count("30"), 1, key.open),
    ]);
  // O lote já foi gravado quando a linha do histórico falha.
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    "CREATE TRIGGER fail BEFORE INSERT ON stock_moves FOR EACH ROW EXECUTE FUNCTION fail()",
  );
  try {
    for (const failed of await attempts()) {
      expect(failed.statusCode).toBe(503);
      expect(failed.json()).toEqual({ code: "UNAVAILABLE" });
    }
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
  expect(await census()).toEqual(before);
  expect(await read(closed)).toMatchObject({ version: 1, opening: null, physical: null });

  const [created, opened] = await attempts();
  expect([created.statusCode, opened.statusCode]).toEqual([201, 201]);
  const [again, reopened] = await attempts();
  expect([again.statusCode, reopened.statusCode]).toEqual([200, 200]);
  expect([again.json(), reopened.json()]).toEqual([created.json(), opened.json()]);
  expect(await read(created.json<{ id: string }>().id)).toMatchObject({ physical: "40" });
  expect(await read(closed)).toMatchObject({ version: 2, physical: "30" });
  expect(await census()).toEqual({ commands: 3, lots: 2, stock_moves: 2 });
});

test("F04 CA4 • a mesma chave com outro conteúdo, outro lote ou outra operação dá conflito", async () => {
  const key = randomUUID();
  const id = await add(tank);
  const other = await add({ label: "Tanque 2", definition: milk });
  const third = { label: "Tanque 3", definition: milk };
  const first = await manager.command("/api/lots", { ...third, market: "Praça" }, key);
  expect(first.statusCode).toBe(201);
  const move = randomUUID();
  expect((await open(id, count("40"), 1, move)).statusCode).toBe(201);
  const before = await census();
  for (const conflict of [
    await manager.command("/api/lots", third, key),
    // Com o nome já usado por outro lote, a chave ainda é conferida primeiro.
    await manager.command("/api/lots", tank, key),
    await open(other, count("40"), 1, key),
    await open(id, count("41"), 1, move),
    await open(id, count("40"), 2, move),
    await open(other, count("40"), 1, move),
  ]) {
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ code: "KEY_CONFLICT" });
  }
  // Os campos em outra ordem são a mesma intenção.
  const reordered = { market: "Praça", definition: milk, label: third.label };
  const repeated = await manager.command("/api/lots", reordered, key);
  expect([repeated.statusCode, repeated.json()]).toEqual([200, first.json()]);
  expect(await census()).toEqual(before);
});

test("F04 CA1, CA3 e CA7 • nome repetido na mesma atividade é recusado, como quer que seja escrito", async () => {
  // Tudo o que "\S" da entrada não conta como conteúdo.
  const blank = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code))
    .filter((character) => /\s/.test(character))
    .join("");
  expect(blank).toHaveLength(25);
  for (const [label = "", ...repeats] of [
    [
      "Tanque 1",
      "Tanque 1",
      "tanque 1",
      " Tanque 1 ",
      "\tTANQUE 1\r\n",
      `${blank}Tanque 1${blank}`,
    ],
    [" Tanque 2\n", "Tanque 2"],
    ["Pasto  do \t Meio", "Pasto do Meio", ` PASTO${blank}DO MEIO `, `pasto do${blank}meio`],
    ["É", "é", "E\u0301", "e\u0301"],
    ["Cafe\u0301 do Si\u0301tio", "Caf\u00e9 do S\u00edtio", "CAF\u00c9 DO S\u00cdTIO"],
    ["Curral São João", "CURRAL SÃO JOÃO", "curral são joão".normalize("NFD")],
  ]) {
    const id = await add({ label, definition: milk });
    expect((await read(id)).label).toBe(label);
    const before = await census();
    for (const repeat of repeats) {
      const body = { label: repeat, definition: milk, opening: count("40") };
      const refused = await manager.command("/api/lots", body);
      expect([repeat, refused.statusCode, refused.json()]).toEqual([repeat, ...nameTaken]);
    }
    expect(await census()).toEqual(before);
  }
  // Café colhido e café em sacas são a mesma atividade.
  await add({ label: "Sul", definition: harvest });
  const bags = await manager.command("/api/lots", { label: "SUL", definition: coffee });
  expect([bags.statusCode, bags.json()]).toEqual(nameTaken);
  // Outra atividade pode repetir, e nome só parecido é outro nome.
  await add({ label: "Tanque 1", definition: coffee });
  await add({ label: "tanque 1", definition: beef });
  for (const label of ["Tanque 11", "Tanque", "Tanque1", "PastodoMeio", "E", "Curral Sao Joao"]) {
    await add({ label, definition: milk });
  }
});

test("F04 CA4 • a mesma chave devolve o lote já aberto, e a do nome recusado serve ao nome corrigido", async () => {
  const [key, refusedKey] = [randomUUID(), randomUUID()];
  const body = { ...tank, opening: count("40") };
  const send = (change: object, used: string) =>
    manager.command("/api/lots", { ...body, ...change }, used);
  const first = await send({}, key);
  const again = await send({}, key);
  expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
  expect(again.json()).toEqual(first.json());
  const other = await send({ opening: count("50") }, key);
  expect([other.statusCode, other.json()]).toEqual([409, { code: "KEY_CONFLICT" }]);

  const refused = await send({ opening: count("50") }, refusedKey);
  expect([refused.statusCode, refused.json()]).toEqual(nameTaken);
  expect(await census()).toEqual({ commands: 1, lots: 1, stock_moves: 1 });
  const fixed = await send({ label: "Tanque 2", opening: count("50") }, refusedKey);
  expect(fixed.statusCode).toBe(201);
  expect(await census()).toEqual({ commands: 2, lots: 2, stock_moves: 2 });
});

test("F04 CA4 • de dois lotes com o mesmo nome ao mesmo tempo um abre, e o outro recebe a recusa", async () => {
  for (let round = 0; round < 5; round++) {
    const both = await Promise.all([
      manager.command("/api/lots", { ...tank, opening: count("40") }),
      manager.command("/api/lots", { label: " TANQUE 1", definition: milk, opening: count("50") }),
    ]);
    expect(both.map((response) => response.statusCode).sort()).toEqual([201, nameTaken[0]]);
    const loser = both.find((response) => response.statusCode !== 201);
    expect([loser?.statusCode, loser?.json()]).toEqual(nameTaken);
    expect(await census()).toEqual({ commands: 1, lots: 1, stock_moves: 1 });
    await farm.reset("lots", "stock_moves");
  }
});

test("F04 CA4 • outra repetição no banco é erro interno, e não nome repetido", async () => {
  await add({ ...tank, market: "Praça" });
  const before = await census();
  await pool.query("CREATE UNIQUE INDEX one_market ON lots (market)");
  try {
    const body = { label: "Tanque 2", definition: milk, market: "Praça" };
    const failed = await manager.command("/api/lots", body);
    expect([failed.statusCode, failed.json()]).toEqual([500, { code: "INTERNAL_ERROR" }]);
  } finally {
    await pool.query("DROP INDEX one_market");
  }
  expect(await census()).toEqual(before);
});

test("F04 CA4 • entrada inválida dá 400 e 0 linhas", async () => {
  const id = await add(tank);
  const before = await census();
  const lot = (change: object) => ["/api/lots", { ...tank, ...change }] as const;
  const defined = (definition: object) => lot({ definition });
  const move = (change: object) =>
    [
      `/api/lots/${id}/moves`,
      { expectedVersion: 1, kind: "opening", opening: count("40"), ...change },
    ] as const;
  const correction = {
    expectedVersion: 1,
    day: "2026-06-08",
    unit: "litre",
    quantity: "1",
  };
  const requests: (readonly [string, unknown])[] = [
    ["/api/lots", null],
    ["/api/lots", { label: "Tanque" }],
    lot({ label: " " }),
    lot({ label: "a".repeat(61) }),
    lot({ label: "a\0" }),
    lot({ market: "" }),
    lot({ market: "a".repeat(81) }),
    lot({ physical: "40" }),
    lot({ version: 9 }),
    lot({ opening: null }),
    lot({ opening: { ...count("40"), reason: "other" } }),
    lot({ opening: { day: "2026-06-01", quantity: "40" } }),
    defined({ product: "milk", unit: "bag60kg" }),
    defined({ product: "coffee", unit: "head" }),
    defined({ ...milk, quality: "Tipo A" }),
    defined({ ...coffee, category: "Boi" }),
    defined({ ...coffee, crop: "a".repeat(41) }),
    defined({ product: "beef", unit: "head" }),
    defined({ ...beef, eligibleHeads: 1.5 }),
    defined({ ...beef, eligibleHeads: -1 }),
    defined({ ...beef, eligibleHeads: "8" }),
    defined({ ...beef, weight: { basis: "average", kg: "0", weighedOn: "2026-06-08" } }),
    defined({ ...beef, weight: { basis: "average", kg: "450" } }),
    ...["-1", "1,5", "1.2345", "01", "1e3", "", " 1", "1000000000000", 40, null].map((quantity) =>
      move({ opening: { ...count("0"), quantity } }),
    ),
    ...["2026-02-30", "2026-6-1", "0000-01-01", "2026-06-01T00:00:00Z", "ontem"].map((day) =>
      move({ opening: count("40", "litre", day) }),
    ),
    move({ opening: count("40", "arroba") }),
    move({ opening: undefined }),
    move({ expectedVersion: 0 }),
    move({ expectedVersion: "1" }),
    move({ expectedVersion: undefined }),
    move({ reason: "other" }),
    // Os outros movimentos exigem motivo. As regras deles estão em "moves.test.ts".
    ...["loss", "exit", "increase", "decrease"].map(
      (kind) => [`/api/lots/${id}/moves`, { ...correction, kind }] as const,
    ),
    [
      `/api/lots/${id}/moves`,
      { ...correction, kind: "transfer", toLotId: randomUUID(), toVersion: 1 },
    ],
    [
      `/api/lots/${id}/moves`,
      {
        expectedVersion: 1,
        day: "2026-06-08",
        kind: "eligible",
        eligibleHeads: 1.5,
        reason: "other",
      },
    ],
    ["/api/lots/search", { limit: 0 }],
    ["/api/lots/search", { limit: 51 }],
    ["/api/lots/search", { activity: "general" }],
    ["/api/lots/search", { word: "Tanque" }],
    ["/api/lots/search", { cursor: "x" }],
    ["/api/options/search", { activity: "milk" }],
    ["/api/options/search", { cursor: "" }],
    [`/api/lots/${id}/history`, {}],
    [`/api/lots/${id}/history`, { from: "2026-06-01" }],
    [`/api/lots/${id}/history`, { to: "2026-06-01" }],
    [`/api/lots/${id}/history`, { from: "2026-06-02", to: "2026-06-01" }],
    [`/api/lots/${id}/history`, { ...june, cursor: "x" }],
  ];
  for (const [url, body] of requests) {
    const refused = await manager.send("POST", url, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    });
    const sent = `${url} ${JSON.stringify(body)}`;
    expect([sent, refused.statusCode, refused.json()]).toEqual([
      sent,
      400,
      { code: "INVALID_INPUT" },
    ]);
  }
  for (const [url, body] of [lot({}), move({})]) {
    const unkeyed = await manager.send("POST", url, { body });
    for (const refused of [unkeyed, await manager.command(url, body, "x")]) {
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ code: "INVALID_KEY" });
    }
  }
  expect(await census()).toEqual(before);
});

test("F04 CA5 e CA7 • o campo recebe só id, label, activity e unit em todas as páginas", async () => {
  const definitions = [
    milk,
    { ...coffee, quality: "Tipo A", plot: "Sul", crop: "2026" },
    harvest,
    { ...beef, weight: { basis: "average", kg: "450", weighedOn: "2026-06-08" } },
  ];
  const expected: object[] = [];
  for (let index = 0; index < 7; index++) {
    const definition = definitions[index % 4] ?? milk;
    const label = `Destino ${index}`;
    const { product: activity, unit } = definition;
    const id = await add({
      label,
      definition,
      market: "Interior do ES",
      opening: count("777", unit),
    });
    expected.unshift({ id, label, activity, unit });
  }
  for (const person of ["lia", "gestao"] as const) {
    const { browser } = farm.signedIn(person);
    const found = await walk(2, 7, async (cursor) => {
      const page = await options(cursor, browser);
      expect(page.statusCode).toBe(200);
      const { destinations, nextCursor, ...rest } = page.json<Schemas["Options"]>();
      expect(rest).toEqual({});
      // O cursor leva só o id do último item. A hora de abertura do lote também não é da equipe.
      if (nextCursor) {
        const [position = ""] = nextCursor.split(".");
        expect(Buffer.from(position, "base64url").toString()).toBe(destinations.at(-1)?.id);
      }
      return { items: destinations, nextCursor };
    });
    expect(found).toEqual(expected);
  }
});

test("F04 CA5 e CA7 • detalhe, busca, histórico, criação e abertura dão 403 ao campo, sem ler o corpo", async () => {
  const id = await add({ ...tank, opening: count("777") });
  const closed = await add({ label: "Tanque 2", definition: milk });
  const before = await census();
  const { browser: lia } = farm.signedIn("lia");
  const opening = { expectedVersion: 1, kind: "opening", opening: count("40") };
  for (const [method, url, body] of [
    ["GET", `/api/lots/${id}`, undefined],
    ["GET", `/api/lots/${randomUUID()}`, undefined],
    ["GET", "/api/lots/1", undefined],
    ["POST", "/api/lots", tank],
    ["POST", "/api/lots/search", {}],
    ["POST", `/api/lots/${id}/history`, june],
    ["POST", `/api/lots/${closed}/moves`, opening],
    ["POST", `/api/lots/${randomUUID()}/moves`, opening],
  ] as const) {
    for (const payload of method === "GET" ? [undefined] : [JSON.stringify(body), "{", "{}"]) {
      const refused = await lia.send(method, url, {
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        ...(payload && { body: payload }),
      });
      expect([url, payload, refused.statusCode, refused.body]).toEqual([
        url,
        payload,
        403,
        '{"code":"FORBIDDEN"}',
      ]);
    }
  }
  expect(await census()).toEqual(before);
});

test("F04 • sem sessão dá 401 e sem CSRF dá 403, sem gravar", async () => {
  const id = await add(tank);
  const before = await census();
  const opening = { expectedVersion: 1, kind: "opening", opening: count("40") };
  for (const [url, body] of [
    ["/api/options/search", {}],
    ["/api/lots", tank],
    ["/api/lots/search", {}],
    [`/api/lots/${id}/moves`, opening],
    [`/api/lots/${id}/history`, june],
  ] as const) {
    const anonymous = await farm.browser().command(url, body);
    expect([url, anonymous.statusCode, anonymous.json()]).toEqual([
      url,
      401,
      { code: "UNAUTHENTICATED" },
    ]);
    const forged = await manager.send("POST", url, {
      body,
      headers: { "idempotency-key": randomUUID(), "x-csrf-token": "x" },
    });
    expect([url, forged.statusCode, forged.json()]).toEqual([url, 403, { code: "FORBIDDEN" }]);
  }
  expect((await farm.browser().send("GET", `/api/lots/${id}`)).statusCode).toBe(401);
  expect(await census()).toEqual(before);
});

test("F04 CA5 • sessão vencida não lê o lote nem recupera o recibo com a mesma chave", async () => {
  const createKey = randomUUID();
  const moveKey = randomUUID();
  const created = await manager.command("/api/lots", tank, createKey);
  expect(created.statusCode).toBe(201);
  const { id } = created.json<Schemas["Receipt"]>();
  expect((await open(id, count("40"), 1, moveKey)).statusCode).toBe(201);
  const before = await census();
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  for (const denied of [
    await manager.command("/api/lots", tank, createKey),
    await open(id, count("40"), 1, moveKey),
    await manager.send("GET", `/api/lots/${id}`),
    await history(id),
    await search(),
    await options(),
  ]) {
    expect([denied.statusCode, denied.json()]).toEqual([401, { code: "UNAUTHENTICATED" }]);
  }
  expect(await census()).toEqual(before);
});

test("F04 CA8 • o lote fica travado até o fim da transação", async () => {
  const id = await add(tank);
  const tryLock = () => pool.query("SELECT FROM lots WHERE id = $1 FOR UPDATE NOWAIT", [id]);
  await transaction(pool, async (client) => {
    await lockLot(client, id);
    await expect(tryLock()).rejects.toMatchObject({ code: "55P03" });
  });
  expect((await tryLock()).rowCount).toBe(1);
});

test("F04 CA8 • de duas abas com a mesma versão uma abre, e a outra recebe 409", async () => {
  for (let round = 0; round < 5; round++) {
    const id = await add(tank);
    const tabs = await Promise.all([open(id, count("40")), open(id, count("50"))]);
    expect(tabs.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    const winner = tabs[0]?.statusCode === 201 ? "40" : "50";
    const loser = tabs.find((response) => response.statusCode === 409);
    expect(loser?.json()).toEqual({ code: "VERSION_CONFLICT" });
    expect(await read(id)).toMatchObject({
      version: 2,
      opening: count(winner),
      physical: winner,
      free: winner,
    });
    const lines = (await history(id)).json<History>().items;
    expect(lines.map((line) => [line.kind, line.quantity])).toEqual([["opening", winner]]);
    await farm.reset("lots", "stock_moves");
  }
});

test("F04 CA8 • quem chega depois com a versão anterior recebe 409, e o saldo fica em 40 L", async () => {
  const id = await add(tank);
  expect((await open(id, count("40"))).statusCode).toBe(201);
  const late = await open(id, count("50"));
  expect([late.statusCode, late.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
  expect(await read(id)).toMatchObject({ version: 2, physical: "40", opening: count("40") });
  expect(await census()).toEqual({ commands: 2, lots: 1, stock_moves: 1 });
});

test("F04 • lotes abertos no mesmo instante paginam sem repetir nem pular", async () => {
  for (let index = 0; index < 11; index++) {
    await add({ label: `Lote ${index}`, definition: index % 2 ? coffee : milk });
  }
  // Seis no mesmo milissegundo, cinco em outro.
  await pool.query(
    `UPDATE lots SET created_at = CASE WHEN label < 'Lote 5' THEN '2026-06-08T10:00:00.001Z'
       ELSE timestamptz '2026-06-08T10:00:00.002Z' END`,
  );
  const { rows } = await pool.query<{ id: string; activity: string }>(
    "SELECT id, activity FROM lots ORDER BY created_at DESC, id DESC",
  );
  const all = rows.map((row) => row.id);
  const page = (body: object) => search(body).then((found) => found.json<Schemas["LotPage"]>());
  for (const limit of [1, 3, 11, 50]) {
    expect((await walk(limit, 11, page)).map((lot) => lot.id)).toEqual(all);
  }
  const milkOnly = rows.filter((row) => row.activity === "milk").map((row) => row.id);
  const filtered = await walk(2, 6, (cursor) => page({ ...cursor, activity: "milk" }));
  expect(filtered.map((lot) => lot.id)).toEqual(milkOnly);
  const listed = await walk(4, 11, async (cursor) => {
    const found = (await options(cursor)).json<Schemas["Options"]>();
    return { items: found.destinations, nextCursor: found.nextCursor };
  });
  expect(listed.map((option) => option.id)).toEqual(all);

  // Um lote aberto entre duas páginas não desloca a segunda. Sem limite, vêm 20.
  const first = await page({ limit: 5 });
  for (let index = 0; index < 10; index++) {
    await add({ label: `Novo ${index}`, definition: milk });
  }
  const second = await page({ limit: 5, cursor: first.nextCursor });
  expect(second.items.map((lot) => lot.id)).toEqual(all.slice(5, 10));
  expect((await page({})).items).toHaveLength(20);
});

test("F04 • cursor de outra consulta, outro filtro ou outra pessoa dá 400", async () => {
  const other = await add(tank);
  const id = await add({ label: "Tanque 2", definition: milk, opening: count("1") });
  await pool.query(insertMove, [id, "production", "in", "1", "2026-06-02", null]);
  const { browser: lia } = farm.signedIn("lia");
  const cursorOf = async (answer: ReturnType<typeof search>) =>
    (await answer).json<{ nextCursor: string }>().nextCursor;
  const lots = await cursorOf(search({ limit: 1 }));
  const seen = await cursorOf(options({ limit: 1 }));
  const lines = await cursorOf(history(id, { ...june, limit: 1 }));
  for (const cursor of [lots, seen, lines]) expect(cursor).toMatch(/^[\w-]+\.[\w-]{43}$/);
  for (const [name, answer] of [
    ["outro filtro", search({ cursor: lots, activity: "milk" })],
    ["opções em lotes", search({ cursor: seen })],
    ["lotes em opções", options({ cursor: lots })],
    ["outra pessoa", options({ cursor: seen }, lia)],
    ["outro período", history(id, { ...june, to: "2026-06-29", cursor: lines })],
    ["outro lote", history(other, { ...june, cursor: lines })],
    ["trocado", options({ cursor: `x${seen}` })],
  ] as const) {
    const refused = await answer;
    expect([name, refused.statusCode, refused.json()]).toEqual([
      name,
      400,
      { code: "INVALID_INPUT" },
    ]);
  }
  expect((await search({ cursor: lots })).statusCode).toBe(200);
  expect((await options({ cursor: seen })).statusCode).toBe(200);
  expect((await history(id, { ...june, cursor: lines })).statusCode).toBe(200);
});

// Movimentos que só as próximas fatias gravam, para provar leitura e restrições desde já.
const insertMove = `INSERT INTO stock_moves
    (lot_id, origin_id, actor_id, kind, direction, quantity, day, reason, physical_after, reserved_after)
  SELECT $1, gen_random_uuid(), id, $2, $3, $4, $5, $6, 1, 0 FROM users WHERE identifier = 'gestao'`;

test("F04 • o histórico respeita o período e pagina do dia mais recente ao mais antigo", async () => {
  const id = await add({ ...tank, opening: count("40") });
  const neighbour = await add({ label: "Tanque 2", definition: milk, opening: count("7") });
  // Todas as linhas do contrato, 4 no mesmo dia e no mesmo ato.
  const kinds = [
    ["production", "in", "2026-06-08", null],
    ["purchase", "in", "2026-06-08", null],
    ["consumption", "out", "2026-06-08", null],
    ["loss", "out", "2026-06-08", "other"],
    ["exit", "out", "2026-06-05", "mismatch"],
    ["transfer", "out", "2026-06-10", "other"],
    ["adjustment", "in", "2026-06-10", "wrong_quantity"],
    ["reservation", "hold", "2026-06-11", null],
    ["release", "release", "2026-06-12", null],
    ["delivery", "out", "2026-06-12", null],
    ["processing", "out", "2026-05-31", null],
  ] as const;
  await transaction(pool, async (client) => {
    for (const [kind, direction, day, reason] of kinds) {
      await client.query(insertMove, [id, kind, direction, "2.500", day, reason]);
    }
  });
  const page = (body: object) => history(id, body).then((found) => found.json<History>());
  const inOrder = [
    "delivery",
    "release",
    "reservation",
    "adjustment",
    "transfer",
    "loss",
    "consumption",
    "purchase",
    "production",
    "exit",
    "opening",
  ];
  for (const limit of [1, 2, 3, 50]) {
    const found = await walk(limit, 11, (cursor) => page({ ...june, ...cursor }));
    expect(found.map((line) => line.kind)).toEqual(inOrder);
    expect(new Set(found.map((line) => line.id)).size).toBe(11);
  }
  const one = async (from: string, to = from) =>
    (await page({ from, to })).items.map((line) => line.kind);
  expect(await one("2026-06-05")).toEqual(["exit"]);
  expect(await one("2026-05-31")).toEqual(["processing"]);
  expect(await one("2026-06-05", "2026-06-10")).toEqual(inOrder.slice(3, 10));
  expect(await one("2026-07-01", "2026-07-31")).toEqual([]);
  const [exit] = (await page({ from: "2026-06-05", to: "2026-06-05" })).items;
  expect(exit).toMatchObject({ quantity: "2.5", unit: "litre", reason: "mismatch" });
  expect((await history(neighbour)).json<History>().items).toHaveLength(1);
});

test("F04 • lote que não existe dá 404 na leitura e no histórico, como o id malformado", async () => {
  await add(tank);
  for (const id of [randomUUID(), "1", "'; DROP TABLE lots; --"]) {
    const path = encodeURIComponent(id);
    for (const missing of [await manager.send("GET", `/api/lots/${path}`), await history(path)]) {
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ code: "NOT_FOUND" });
    }
  }
});

test("F04 • o banco recusa saldo impossível, campo do produto errado e segunda abertura", async () => {
  const id = await add({ ...tank, opening: count("40") });
  const cattle = await add({ label: "Corte", definition: beef, opening: count("12", "head") });
  const closed = await add({ label: "Tanque 2", definition: milk });
  const refuse = (sql: string, values: unknown[], code: string, constraint: string) =>
    expect(pool.query(sql, values), sql).rejects.toMatchObject({ code, constraint });
  for (const [change, lot, constraint] of [
    ["physical = -0.001", id, "lots_physical_check"],
    ["reserved = -1", id, "lots_reserved_check"],
    ["reserved = 40.001", id, "lots_reserved_within_physical"],
    ["reserved = 1", closed, "lots_reserved_within_physical"],
    ["physical = 11.5", cattle, "lots_whole_heads"],
    ["reserved = 1.5", cattle, "lots_whole_heads"],
    ["eligible_heads = -1", cattle, "lots_eligible_heads_check"],
    ["unit = 'bag60kg'", id, "lots_unit_of_activity"],
    ["quality = 'Tipo A'", id, "lots_coffee_only"],
    ["category = 'Boi'", id, "lots_beef_only"],
    ["eligible_heads = 1", id, "lots_beef_only"],
    ["category = NULL", cattle, "lots_beef_only"],
    ["weight_basis = 'average'", cattle, "lots_whole_weight"],
  ] as const) {
    await refuse(`UPDATE lots SET ${change} WHERE id = $1`, [lot], "23514", constraint);
  }
  const move = (...values: unknown[]) => [id, ...values];
  const day = "2026-06-08";
  await refuse(
    insertMove,
    move("opening", "in", "50", day, null),
    "23505",
    "stock_moves_one_opening",
  );
  for (const [kind, direction, quantity, reason, constraint] of [
    ["opening", "out", "1", null, "stock_moves_opening_in"],
    ["production", "in", "0", null, "stock_moves_zero_only_opening"],
    ["production", "in", "-1", null, "stock_moves_quantity_check"],
    ["sale", "out", "1", null, "stock_moves_kind_check"],
    ["exit", "gone", "1", null, "stock_moves_direction_check"],
    ["exit", "out", "1", "porque sim", "stock_moves_reason_check"],
  ] as const) {
    await refuse(insertMove, move(kind, direction, quantity, day, reason), "23514", constraint);
  }
  await refuse(
    insertMove,
    [randomUUID(), "production", "in", "1", day, null],
    "23503",
    "stock_moves_lot_id_fkey",
  );
  for (const sql of ["UPDATE stock_moves SET quantity = 1", "DELETE FROM stock_moves"]) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
  }
  expect(await read(id)).toMatchObject({ version: 1, physical: "40", reserved: "0" });
});

test("F04 005 • a migração volta e vai com dados, sem tocar no que já existia", async () => {
  await add({ ...tank, opening: count("40") });
  expect((await farm.signedIn("lia").browser.addNote("Café ☕")).statusCode).toBe(201);
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '005_f04'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  await run("up");
  expect(await census()).toEqual({ commands: 2, lots: 1, notes: 1, stock_moves: 1 });
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query(
      "SELECT relname FROM pg_class WHERE relname ~ '^(lots|stock_moves)'",
    );
    expect(rows).toEqual([]);
    expect(await census()).toEqual({ commands: 2, notes: 1 });
  } finally {
    await run("up");
  }
  expect(await census()).toEqual({ commands: 2, notes: 1 });
  const id = await add({ ...tank, opening: count("40") });
  expect(await read(id)).toMatchObject({ physical: "40" });
});
