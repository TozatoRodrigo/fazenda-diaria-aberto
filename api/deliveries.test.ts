import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Lot = Schemas["Lot"];
type Sale = Schemas["Sale"];
type Collection = Schemas["Collection"];
type Receipt = Schemas["Receipt"];
type Page<Item> = { items: Item[]; nextCursor: string | null };

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const invalidKey = refusal(400, "INVALID_KEY");
const unauthenticated = refusal(401, "UNAUTHENTICATED");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
const keyConflict = refusal(409, "KEY_CONFLICT");
const incompatible = refusal(422, "INCOMPATIBLE_UNIT");
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const futureDay = refusal(422, "FUTURE_DAY");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const unavailable = refusal(503, "UNAVAILABLE");
const day = "2026-06-08";
const yesterday = "2026-06-07";
const tomorrow = "2026-06-09";
const after = "2026-06-10";

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;
let lia: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  // São 22h de 08/06 na fazenda. Em UTC já é dia 09.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-06-09T01:00:00.000Z");
  await farm.reset("quotes", "entries", "lots", "days");
  manager = farm.signedIn("gestao").browser;
  lia = farm.signedIn("lia").browser;
});
afterEach(() => {
  vi.useRealTimers();
});

// O leitor do contrato e o validador já vêm com openapi-typescript e com o Fastify.
const from = (name: string, parent = createRequire(import.meta.url)) =>
  createRequire(parent.resolve(name));
const { parseYaml } = from("openapi-typescript")("@redocly/openapi-core");
const validators = from("@fastify/ajv-compiler", from("fastify"));
const Ajv = validators("ajv/dist/2020").default;
const ajv = new Ajv({ strict: false });
validators("ajv-formats").default(ajv);
ajv.addSchema(parseYaml(readFileSync("contrato/openapi.yaml", "utf8")), "contrato");
const contract = (name: string) => ajv.compile({ $ref: `contrato#/components/schemas/${name}` });
const [isSale, isLine, isReceipt, isPage] = [
  contract("Sale"),
  contract("StockLine"),
  contract("Receipt"),
  contract("DeliveryPage"),
];
function follows<T>(check: typeof isSale, value: T) {
  check(value);
  expect([value, check.errors]).toEqual([value, null]);
  return value;
}

function done(answer: Answer, status: number) {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return follows(isReceipt, answer.json<Receipt>());
}
const said = (answer: Answer) => [answer.statusCode, answer.json()];

const market = "Interior do ES";
const conilon = { product: "coffee", unit: "bag60kg", quality: "Tipo A" };
const lotNow = async (id: string) =>
  (await manager.send("GET", `/api/lots/${id}`)).json<Schemas["Lot"]>();
async function addLot(quantity: string | null, definition: object = conilon, more: object = {}) {
  const { unit } = { unit: "", ...definition };
  const opening = quantity !== null && { opening: { day: "2026-06-01", quantity, unit } };
  const body = { label: `Lote ${randomUUID()}`, market, definition, ...opening, ...more };
  return lotNow(done(await manager.command("/api/lots", body), 201).id);
}
const herd = (quantity = "8", more: object = {}) =>
  addLot(quantity, {
    product: "beef",
    unit: "head",
    category: "Novilha",
    eligibleHeads: 8,
    weight: null,
    ...more,
  });
const tank = (quantity: string | null = "20") =>
  addLot(quantity, { product: "milk", unit: "litre" });

const price = (product: string, unit: string, unitPriceCents: number) => ({
  price: { product, unit, unitPriceCents },
});
const none = { status: "none" };
const due = (dueOn: string, shareBps = 10000) => ({ dueOn, shareBps });
async function addOffer(more: object = {}) {
  const body = {
    kind: "offer",
    source: "Fonte fictícia",
    buyerAlias: "Comprador fictício",
    market,
    quotedOn: day,
    validThrough: day,
    category: "Novilha",
    quality: "Tipo A",
    ...price("coffee", "bag60kg", 82500),
    conditions: "Exemplo de teste",
    paymentSchedule: [due("2026-06-10")],
    freight: none,
    commission: none,
    bonusCents: 0,
    discounts: [],
    ...more,
  };
  return done(await manager.command("/api/quotes", body), 201).id;
}
const arroba = (more: object = {}) => addOffer({ ...price("beef", "arroba", 34000), ...more });
const litre = (more: object = {}) => addOffer({ ...price("milk", "litre", 250), ...more });
const agreed = (cents: number, dueOn = "2026-06-10") => ({
  agreedNetCents: cents,
  expectedPayments: [{ dueOn, amountCents: cents }],
});
const coffee = ({ id, version }: Lot, bags: string) => ({
  product: "coffee",
  lotId: id,
  lotVersion: version,
  bags,
});
// 20 sacas a R$ 825: R$ 16.500 em 10/06.
const bagsOf = (lot: Lot, bags: string, offerId: string, more: object = {}) => ({
  subject: coffee(lot, bags),
  candidate: { offerId },
  day,
  ...agreed(Number(bags) * 82500),
  ...more,
});
const milkOf = ({ id, version }: Lot, litres: string, offerId: string, more: object = {}) => ({
  subject: { product: "milk", source: "tank", lotId: id, lotVersion: version, litres },
  candidate: { offerId },
  day,
  ...agreed(Number(litres) * 250),
  ...more,
});
const headsOf = (
  { id, version }: Lot,
  heads: number,
  offerId: string,
  cents: number,
  more: object = {},
) => ({
  subject: {
    product: "beef",
    lotId: id,
    lotVersion: version,
    heads,
    weight: { basis: "average", kg: "450", weighedOn: day },
  },
  candidate: { offerId, yieldBps: 5200 },
  day,
  ...agreed(cents),
  ...more,
});
const acceptedOf = (
  { id, version }: { id: string; version: number },
  offerId: string,
  more: object = {},
) => ({
  subject: { product: "milk", source: "accepted", collectionId: id, collectionVersion: version },
  candidate: { offerId },
  day,
  ...agreed(126200, "2026-07-10"),
  ...more,
});

const confirm = (body: object, who = manager, key?: string) => who.command("/api/sales", body, key);
const end = (id: string, kind: string, body: object = {}, who = manager, key?: string) =>
  who.command(`/api/sales/${id}/${kind}`, { expectedVersion: 1, reason: "other", ...body }, key);
const cancel = (id: string, body?: object, who?: Browser, key?: string) =>
  end(id, "cancellations", body, who, key);
const close = (id: string, body?: object, who?: Browser, key?: string) =>
  end(id, "closures", body, who, key);
const bags = (quantity: string, more: object = {}) => ({
  expectedVersion: 1,
  day,
  quantity,
  unit: "bag60kg",
  ...more,
});
const deliver = (id: string, body: object, who = manager, key?: string) =>
  who.command(`/api/sales/${id}/deliveries`, body, key);
const pageOf = (id: string, body: object = {}, who = manager) =>
  who.send("POST", `/api/sales/${id}/deliveries/search`, { body });
async function deliveriesOf(id: string, body: object = {}) {
  const answer = await pageOf(id, body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isPage, answer.json<Schemas["DeliveryPage"]>());
}
async function read(id: string) {
  const answer = await manager.send("GET", `/api/sales/${id}`);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isSale, answer.json<Sale>());
}
const sell = async (body: object) => read(done(await confirm(body), 201).id);
const june = { from: "2026-06-01", to: "2026-06-30" };
// 22h de 10/06 na fazenda.
const twoDaysLater = () => vi.setSystemTime("2026-06-11T01:00:00.000Z");
const saldo = async ({ id }: { id: string }) => {
  const { physical, reserved, free, availableToSell } = await lotNow(id);
  return [physical, reserved, free, availableToSell];
};
// Do mais novo para o mais antigo, sem a abertura.
async function linesOf({ id }: { id: string }) {
  const answer = await manager.send("POST", `/api/lots/${id}/history`, { body: june });
  const { items } = answer.json<Page<Schemas["StockLine"]>>();
  for (const line of items) follows(isLine, line);
  return items.filter(({ kind }) => kind !== "opening");
}
const history = async (lot: { id: string }) =>
  (await linesOf(lot)).map((line) => [
    line.originId,
    line.day,
    line.kind,
    line.direction,
    line.quantity,
    line.reason,
    line.physicalAfter,
    line.reservedAfter,
  ]);

async function collectionOf(lotId: string, originId: string) {
  const answer = await manager.send("POST", "/api/collections/search", {
    body: { ...june, lotId },
  });
  const found = answer.json<Page<Collection>>().items.filter((item) => item.originId === originId);
  const [collection, ...others] = found;
  if (!collection || others.length) throw new Error("Era para haver 1 coleta.");
  return collection;
}
const litres = (lotId: string, quantity: string, more: object = {}) => ({
  kind: "milk_collection",
  lotId,
  quantity,
  unit: "litre",
  ...more,
});
const heads = (lotId: string, count: number, more: object = {}) => ({
  kind: "cattle_out",
  lotId,
  heads: count,
  unit: "head",
  ...more,
});
const note = (operation: object, on = day, more: object = {}) =>
  lia.command("/api/entries", {
    occurredAt: `${on}T18:10:00-03:00`,
    day: on,
    operation,
    ...more,
  });
const noted = async (operation: object, on = day) => done(await note(operation, on), 201).id;
const decide = (id: string, body: object, who = manager, key?: string) =>
  who.command(`/api/entries/${id}/reviews`, { expectedVersion: 1, ...body }, key);
const approve = (id: string, delivery?: object, who?: Browser, key?: string) =>
  decide(id, { decision: "approve", ...(delivery && { delivery }) }, who, key);
async function reviewed(operation: object, on = day) {
  const id = await noted(operation, on);
  done(await approve(id), 200);
  return id;
}
const to = (saleId: string, more: object = {}) => ({ saleId, expectedSaleVersion: 1, ...more });

// 100 sacas, 20 vendidas em 08/06.
async function twenty() {
  const lot = await addLot("100");
  return { lot, sale: await sell(bagsOf(lot, "20", await addOffer())) };
}
// 82 físicas, 2 reservadas e 80 livres.
async function eighteen() {
  const { lot, sale } = await twenty();
  done(await deliver(sale.id, bags("18")), 201);
  return { lot, id: sale.id };
}
// 3 cabeças de 8 a R$ 340 por arroba.
async function threeHeads(lot?: Lot) {
  const cattle = lot ?? (await herd());
  return { lot: cattle, sale: await sell(headsOf(cattle, 3, await arroba(), 1591200)) };
}
// 520 L no tanque, 500 L vendidos.
async function fiveHundred(opening = "520") {
  const lot = await tank(opening);
  return { lot, sale: await sell(milkOf(lot, "500", await litre())) };
}

// Tudo o que a fazenda gravou, com a transação de cada linha: até uma gravação igual apareceria.
async function snapshot() {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL
       ('{users,devices,sessions,login_attempts,schema_migrations}') ORDER BY 1`,
  );
  const all = rows.map(async ({ name }) => {
    const found = await pool.query(
      `SELECT xmin::text, to_jsonb(t) AS row FROM ${name} t ORDER BY 2`,
    );
    return [name, found.rows];
  });
  return Object.fromEntries(await Promise.all(all));
}
// Recusa não muda nada e não gasta a chave.
async function refused(send: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await send())]).toEqual([name, ...expected]);
  expect(await snapshot()).toEqual(before);
}
async function failing(table: string, work: () => Promise<unknown>) {
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER fail AFTER INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION fail()`,
  );
  try {
    await work();
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
}
// A linha fica presa até todos os pedidos esperarem, um de cada vez: o primeiro da lista é o primeiro
// da fila, e por isso é quem vale.
async function whileHeld(sql: string, values: unknown[], ...sends: (() => Promise<Answer>)[]) {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(sql, values);
    const answers: Promise<Answer>[] = [];
    for (const send of sends) {
      answers.push(send());
      await vi.waitFor(async () => {
        const { rows } = await holder.query<{ waiting: number }>(
          "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
        );
        expect(rows[0]?.waiting).toBe(answers.length);
      });
    }
    await holder.query("COMMIT");
    return await Promise.all(answers);
  } finally {
    // Se já terminou, o banco só avisa.
    await holder.query("ROLLBACK");
    holder.release();
  }
}
const holdSale = "SELECT FROM sales WHERE id = $1 FOR UPDATE";
const holdLot = "SELECT FROM lots WHERE id = $1 FOR UPDATE";
// A segunda aba com entrada própria: na mesma sessão, os pedidos já se segurariam no acesso.
async function otherTab() {
  const tab = farm.signedIn("gestao").browser;
  tab.cookies.delete("farm_session");
  await tab.signIn("gestao");
  return tab;
}

test("F21 CA1 e CA7 • 8 em 09/06 e 12 em 10/06: 80 físicas, 0 reservadas, 80 livres, 20 entregues e R$ 0, relidas em páginas de 1", async () => {
  const { lot, sale } = await twenty();
  twoDaysLater();
  const first = done(await deliver(sale.id, bags("8", { day: tomorrow })), 201);
  expect(first.version).toBe(1);
  expect(await saldo(lot)).toEqual(["92", "12", "80", "80"]);
  expect(await read(sale.id)).toEqual({
    ...sale,
    version: 2,
    state: "part_delivered",
    reservedRemaining: "12",
    delivered: "8",
  });
  const second = done(await deliver(sale.id, bags("12", { day: after, expectedVersion: 2 })), 201);
  expect(await saldo(lot)).toEqual(["80", "0", "80", "80"]);
  expect((await lotNow(lot.id)).version).toBe(lot.version + 3);
  expect(await history(lot)).toEqual([
    [sale.id, after, "delivery", "out", "12", null, "80", "0"],
    [sale.id, tomorrow, "delivery", "out", "8", null, "92", "12"],
    [sale.id, day, "reservation", "hold", "20", null, "100", "20"],
  ]);

  // Em sessão nova.
  manager = await otherTab();
  expect(await read(sale.id)).toEqual({
    ...sale,
    version: 3,
    state: "delivered",
    reservedRemaining: "0",
    delivered: "20",
  });
  const one = await deliveriesOf(sale.id, { limit: 1 });
  const two = await deliveriesOf(sale.id, { limit: 1, cursor: one.nextCursor });
  const known = ({ id, receivedAt }: Receipt) => ({ id, receivedAt });
  const line = {
    entryId: null,
    collectionId: null,
    unit: "bag60kg",
    carcassKg: null,
    acceptedLitres: null,
  };
  expect(one).toEqual({
    items: [{ ...line, ...known(second), day: after, quantity: "12", reservedRemaining: "0" }],
    nextCursor: expect.any(String),
    saleVersion: 3,
  });
  expect(two).toEqual({
    items: [{ ...line, ...known(first), day: tomorrow, quantity: "8", reservedRemaining: "12" }],
    nextCursor: null,
    saleVersion: 3,
  });
  expect((await deliveriesOf(sale.id)).items).toEqual([...one.items, ...two.items]);
});

test("F21 CA7 • lançadas fora de ordem, o restante conta por data, e o cursor de versão antiga é 409", async () => {
  const { sale } = await twenty();
  const { sale: other } = await twenty();
  expect(await deliveriesOf(sale.id)).toEqual({ items: [], nextCursor: null, saleVersion: 1 });
  twoDaysLater();
  done(await deliver(sale.id, bags("12", { day: after })), 201);
  done(await deliver(sale.id, bags("7.5", { day: tomorrow, expectedVersion: 2 })), 201);
  const { items } = await deliveriesOf(sale.id);
  expect(items.map((item) => [item.day, item.quantity, item.reservedRemaining])).toEqual([
    [after, "12", "0.5"],
    [tomorrow, "7.5", "12.5"],
  ]);
  const { nextCursor: cursor } = await deliveriesOf(sale.id, { limit: 1 });
  for (const [id, body] of [
    [other.id, { cursor }],
    [sale.id, { cursor: "x" }],
    [sale.id, { limit: 0 }],
    [sale.id, { limit: 51 }],
    [sale.id, { day }],
  ] as const) {
    await refused(() => pageOf(id, body), invalidInput, JSON.stringify(body));
  }
  for (const missing of [randomUUID(), "x"]) {
    await refused(() => pageOf(missing), notFound, missing);
  }
  await refused(() => pageOf(sale.id, { cursor }, lia), forbidden);
  done(await close(sale.id, { expectedVersion: 3 }), 200);
  await refused(() => pageOf(sale.id, { cursor }), stale);
  // O encerramento não é entrega: as linhas ficam como estavam.
  expect(await deliveriesOf(sale.id)).toMatchObject({ items, saleVersion: 4 });
  // Duas no mesmo dia: a ordem é a do id, e cada uma aparece uma vez.
  done(await deliver(other.id, bags("1", { day: after })), 201);
  done(await deliver(other.id, bags("2", { day: after, expectedVersion: 2 })), 201);
  const both = (await deliveriesOf(other.id)).items;
  const top = await deliveriesOf(other.id, { limit: 1 });
  const next = await deliveriesOf(other.id, { limit: 1, cursor: top.nextCursor });
  expect([...top.items, ...next.items]).toEqual(both);
  expect(both.map(({ id }) => id)).toEqual(
    both
      .map(({ id }) => id)
      .toSorted()
      .toReversed(),
  );
  expect(both[0]?.reservedRemaining).toBe("17");
});

test("F21 CA2 e CA8 • 3 cabeças com 702 kg de carcaça na aprovação: 1 entrega e 1 baixa, e repetir pela venda não muda nada", async () => {
  const { lot, sale } = await threeHeads();
  const entryId = await noted(heads(lot.id, 3));
  // Sem o peso, a conta por arroba não fecha.
  await refused(() => approve(entryId, to(sale.id)), incomplete);
  const delivery = to(sale.id, { carcassKg: "702" });
  const key = randomUUID();
  const receipt = done(await approve(entryId, delivery, manager, key), 200);
  expect(receipt).toMatchObject({ id: entryId, version: 2 });
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
  expect(await linesOf(lot)).toMatchObject([
    {
      originId: entryId,
      day,
      kind: "delivery",
      direction: "out",
      quantity: "3",
      reason: null,
      physicalAfter: "5",
      reservedAfter: "0",
      eligibleBefore: 8,
      eligibleAfter: 5,
    },
    { originId: sale.id, kind: "reservation" },
  ]);
  const delivered = await read(sale.id);
  expect(delivered).toEqual({
    ...sale,
    version: 2,
    state: "delivered",
    reservedRemaining: "0",
    delivered: "3",
    deliveredCarcassKg: "702",
  });
  const { items } = await deliveriesOf(sale.id);
  expect(items).toMatchObject([
    { day, entryId, collectionId: null, unit: "head", quantity: "3", carcassKg: "702" },
  ]);
  expect(items).toHaveLength(1);

  const again = { expectedVersion: 2, day, quantity: "3", unit: "head", carcassKg: "702", entryId };
  await refused(() => deliver(sale.id, again), invalidState);
  // Também em outra venda com resto: a saída já foi ligada.
  const { sale: other } = await threeHeads(await lotNow(lot.id));
  await refused(() => deliver(other.id, { ...again, expectedVersion: 1 }), invalidState);
  expect(done(await approve(entryId, delivery, manager, key), 200)).toEqual(receipt);
  expect(await read(sale.id)).toEqual(delivered);
});

test("F21 CA2 • saída já conferida: a entrega pela venda baixa só a reserva, uma vez", async () => {
  const { lot, sale } = await threeHeads(await herd("12"));
  const entryId = await reviewed(heads(lot.id, 3));
  expect(await saldo(lot)).toEqual(["9", "3", "6", "5"]);
  const body = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702", entryId };
  const { id } = done(await deliver(sale.id, body), 201);
  expect(await saldo(lot)).toEqual(["9", "0", "9", "5"]);
  expect(await linesOf(lot)).toMatchObject([
    {
      originId: sale.id,
      kind: "delivery",
      direction: "release",
      quantity: "3",
      physicalAfter: "9",
      reservedAfter: "0",
      eligibleBefore: 8,
      eligibleAfter: 5,
    },
    { originId: entryId, kind: "exit", direction: "out", physicalAfter: "9", reservedAfter: "3" },
    { kind: "reservation" },
  ]);
  expect((await deliveriesOf(sale.id)).items).toMatchObject([{ id, entryId, carcassKg: "702" }]);
  await refused(() => deliver(sale.id, { ...body, expectedVersion: 2 }), invalidState);
});

test("F21 CA2 • as cabeças vendidas saem dos elegíveis: entregar não põe à venda quem não podia", async () => {
  // 10 cabeças, 8 elegíveis, 3 vendidas: 5 à venda antes e depois, por qualquer caminho.
  const entregue = ["5", "5"];
  const available = async (lot: Lot) => {
    const now = await lotNow(lot.id);
    return [
      now.availableToSell,
      `${"eligibleHeads" in now.definition && now.definition.eligibleHeads}`,
    ];
  };
  const body = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702" };

  const direct = await threeHeads(await herd("10"));
  expect(await available(direct.lot)).toEqual(["5", "8"]);
  done(await deliver(direct.sale.id, body), 201);
  expect(await saldo(direct.lot)).toEqual(["7", "0", "7", "5"]);
  expect(await available(direct.lot)).toEqual(entregue);

  const linked = await threeHeads(await herd("10"));
  const pending = await noted(heads(linked.lot.id, 3));
  done(await approve(pending, to(linked.sale.id, { carcassKg: "702" })), 200);
  expect(await available(linked.lot)).toEqual(entregue);

  // A saída conferida antes já tinha baixado os elegíveis de 8 para 7. Só faltam 2.
  const before = await threeHeads(await herd("10"));
  const entryId = await reviewed(heads(before.lot.id, 3));
  expect(await available(before.lot)).toEqual(["4", "7"]);
  done(await deliver(before.sale.id, { ...body, entryId }), 201);
  expect(await available(before.lot)).toEqual(entregue);
});

test("F21 CA3 e CA8 • coleta de 500 L com 495 aceitos na aprovação: 20 L físicos e livres, 5 L em discussão e 1 coleta só", async () => {
  const { lot, sale } = await fiveHundred();
  expect(await saldo(lot)).toEqual(["520", "500", "20", "20"]);
  const entryId = await noted(litres(lot.id, "500"));
  done(await approve(entryId, to(sale.id, { acceptedLitres: "495" })), 200);
  expect(await saldo(lot)).toEqual(["20", "0", "20", "20"]);
  const collection = await collectionOf(lot.id, entryId);
  expect(collection).toMatchObject({
    version: 2,
    collectedLitres: "500",
    acceptedLitres: "495",
    disputedLitres: "5",
    status: "disputed",
    saleId: sale.id,
  });
  expect(await history(lot)).toEqual([
    [entryId, day, "delivery", "out", "500", null, "20", "0"],
    [sale.id, day, "reservation", "hold", "500", null, "520", "500"],
  ]);
  const past = await manager.send("POST", `/api/collections/${collection.id}/history`, {
    body: {},
  });
  expect(past.json<Page<object>>().items).toMatchObject([
    { version: 2, acceptedLitres: "495", disputedLitres: "5", status: "disputed" },
    { version: 1, acceptedLitres: null, status: "pending" },
  ]);
  const line = { entryId, collectionId: collection.id, unit: "litre", quantity: "500" };
  expect((await deliveriesOf(sale.id)).items).toMatchObject([
    { ...line, acceptedLitres: "495", reservedRemaining: "0" },
  ]);
  const again = { expectedVersion: 2, day, quantity: "500", unit: "litre", entryId };
  await refused(() => deliver(sale.id, { ...again, acceptedLitres: "495" }), invalidState);
  await refused(() => deliver(sale.id, again), invalidState);

  // O aceite segue pelo caminho dele, e a entrega o mostra. O estoque não muda.
  const acceptance = { acceptedLitres: "497", decision: "resolve", reason: "mismatch" };
  done(
    await manager.command(`/api/collections/${collection.id}/acceptance`, {
      expectedVersion: 2,
      ...acceptance,
    }),
    200,
  );
  expect((await deliveriesOf(sale.id)).items).toMatchObject([{ ...line, acceptedLitres: "497" }]);
  expect(await saldo(lot)).toEqual(["20", "0", "20", "20"]);
});

test("F21 CA3 • coleta já conferida: o aceite entra uma vez, igual ou ausente não muda, e diferente ou maior é 422", async () => {
  const { lot, sale } = await fiveHundred();
  const [free, full, taken] = [
    await reviewed(litres(lot.id, "5")),
    await reviewed(litres(lot.id, "6")),
    await reviewed(litres(lot.id, "7")),
  ];
  expect(await saldo(lot)).toEqual(["502", "500", "2", "2"]);
  const body = (entryId: string, quantity: string, expectedVersion: number, more: object = {}) => ({
    expectedVersion,
    day,
    quantity,
    unit: "litre",
    entryId,
    ...more,
  });
  const status = async (id: string) => {
    const { version, status, acceptedLitres, saleId } = await collectionOf(lot.id, id);
    return [version, status, acceptedLitres, saleId];
  };
  // Ausente: a coleta só ganha a ligação.
  done(await deliver(sale.id, body(free, "5.0", 1)), 201);
  expect(await status(free)).toEqual([2, "pending", null, sale.id]);
  // Igual ao retirado já fica resolvido.
  await refused(
    () => deliver(sale.id, body(full, "6", 2, { acceptedLitres: "6.1" })),
    invalidState,
  );
  done(await deliver(sale.id, body(full, "6", 2, { acceptedLitres: "6.000" })), 201);
  expect(await status(full)).toEqual([2, "resolved", "6", sale.id]);
  // Com aceite gravado, só o mesmo número passa.
  const { id } = await collectionOf(lot.id, taken);
  const acceptance = { acceptedLitres: "4", decision: "dispute", reason: "mismatch" };
  done(
    await manager.command(`/api/collections/${id}/acceptance`, {
      expectedVersion: 1,
      ...acceptance,
    }),
    200,
  );
  await refused(() => deliver(sale.id, body(taken, "7", 3, { acceptedLitres: "7" })), invalidState);
  done(await deliver(sale.id, body(taken, "7", 3, { acceptedLitres: "4" })), 201);
  expect(await status(taken)).toEqual([3, "disputed", "4", sale.id]);
  expect(await saldo(lot)).toEqual(["502", "482", "20", "20"]);
  expect(await read(sale.id)).toMatchObject({
    version: 4,
    delivered: "18",
    state: "part_delivered",
  });
});

test("F21 CA3 • o aceite menor na entrega reabre a conferência do leite do dia, e a ligação sozinha não", async () => {
  const { lot, sale } = await fiveHundred();
  const [quiet, short] = [await reviewed(litres(lot.id, "5")), await reviewed(litres(lot.id, "6"))];
  const now = async () => (await pool.query("SELECT version, status FROM days")).rows;
  const check = async () => {
    const [{ version }] = await now();
    const action = { type: "check_activity", activity: "milk", outcome: "movement" };
    const body = { day, expectedVersion: version, action };
    done(await manager.command("/api/days/checks", body), 200);
  };
  const checks = async () => (await pool.query("SELECT FROM activity_checks")).rowCount;
  await check();
  const before = await now();
  const body = { expectedVersion: 1, day, quantity: "5", unit: "litre", entryId: quiet };
  done(await deliver(sale.id, body), 201);
  expect([await now(), await checks()]).toEqual([before, 1]);
  const next = { ...body, expectedVersion: 2, quantity: "6", entryId: short, acceptedLitres: "5" };
  done(await deliver(sale.id, next), 201);
  expect(await checks()).toBe(0);
});

test("F21 CA1 • a entrega sem apontamento é movimento do dia, e desfaz a conferência daquela atividade", async () => {
  const { sale } = await twenty();
  const check = (outcome: string, expectedVersion: number) =>
    manager.command("/api/days/checks", {
      day,
      expectedVersion,
      action: { type: "check_activity", activity: "coffee", outcome },
    });
  done(await deliver(sale.id, bags("8")), 201);
  const { rows } = await pool.query("SELECT version FROM days");
  await refused(() => check("no_activity", rows[0].version), invalidState);
  done(await check("movement", rows[0].version), 200);
  done(await deliver(sale.id, bags("2", { expectedVersion: 2 })), 201);
  expect((await pool.query("SELECT FROM activity_checks")).rowCount).toBe(0);
});

test("F21 CA4 • acima do resto, unidade errada, dia fora ou saída que não serve: 0 mudanças", async () => {
  const { lot, sale } = await twenty();
  const refuse = (id: string, body: object, expected: unknown[]) =>
    refused(() => deliver(id, body), expected, JSON.stringify(body));
  await refuse(sale.id, bags("20.001"), invalidState);
  await refuse(sale.id, bags("8", { day: yesterday }), invalidState);
  await refuse(sale.id, bags("8", { day: tomorrow }), futureDay);
  await refuse(sale.id, bags("8", { unit: "head" }), incompatible);
  await refuse(sale.id, bags("8", { unit: "litre", entryId: randomUUID() }), incompatible);
  await refuse(sale.id, bags("8", { entryId: randomUUID() }), invalidState);
  await refuse(sale.id, bags("8", { expectedVersion: 2 }), stale);
  await refuse(sale.id, bags("8", { expectedVersion: Number.MAX_SAFE_INTEGER }), stale);
  // A versão vem antes da regra, e a venda do endereço antes das duas.
  await refuse(sale.id, bags("21", { expectedVersion: 2 }), stale);
  for (const missing of [randomUUID(), "x"]) await refuse(missing, bags("21"), notFound);

  const beef = await threeHeads(await herd("20"));
  const other = await herd("20");
  const three = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702" };
  const { carcassKg: _, ...unweighed } = three;
  await refuse(beef.sale.id, unweighed, incomplete);
  const pending = await noted(heads(beef.lot.id, 3));
  for (const entryId of [
    randomUUID(),
    pending,
    await reviewed(heads(other.id, 3)),
    await reviewed(heads(beef.lot.id, 2)),
    await reviewed(heads(beef.lot.id, 3), yesterday),
    await reviewed({ ...heads(beef.lot.id, 3), kind: "cattle_in" }),
  ]) {
    await refuse(beef.sale.id, { ...three, entryId }, invalidState);
  }
  const milk = await fiveHundred();
  const used = await reviewed({ ...litres(milk.lot.id, "5"), kind: "milk_use" });
  const five = { expectedVersion: 1, day, quantity: "5", unit: "litre" };
  await refuse(milk.sale.id, { ...five, entryId: used }, invalidState);
  expect(await saldo(lot)).toEqual(["100", "20", "80", "80"]);
  expect((await deliveriesOf(sale.id)).items).toEqual([]);
});

test("F21 CA4 • na aprovação valem as mesmas regras, e o apontamento continua pendente", async () => {
  const { lot, sale } = await fiveHundred();
  const beef = await threeHeads();
  const refuse = (id: string, delivery: object, expected: unknown[]) =>
    refused(() => approve(id, delivery), expected, JSON.stringify(delivery));
  const right = await noted(litres(lot.id, "100"));
  await refuse(right, to(randomUUID()), invalidState);
  await refuse(right, to(sale.id, { expectedSaleVersion: 2 }), stale);
  await refuse(right, to(sale.id, { carcassKg: "1" }), invalidState);
  await refuse(right, to(sale.id, { acceptedLitres: "100.001" }), invalidState);
  await refuse(right, to(beef.sale.id), incompatible);
  await refuse(await noted(litres(lot.id, "501")), to(sale.id), invalidState);
  await refuse(await noted(litres(lot.id, "9"), yesterday), to(sale.id), invalidState);
  await refuse(await noted(litres((await tank("50")).id, "9")), to(sale.id), invalidState);
  await refuse(await noted(litres(lot.id, "9", { quantity: null })), to(sale.id), incomplete);
  await refuse(await noted(litres(lot.id, "9", { kind: "milk_use" })), to(sale.id), invalidState);
  const cattle = await noted(heads(beef.lot.id, 3));
  await refuse(cattle, to(beef.sale.id, { carcassKg: "1", acceptedLitres: "1" }), invalidState);
  // Já conferido, liga-se pela venda.
  const counted = await reviewed(litres(lot.id, "8"));
  await refused(
    () => decide(counted, { expectedVersion: 2, decision: "approve", delivery: to(sale.id) }),
    invalidState,
  );
  // Depois de tudo, o mesmo pendente ainda se aprova.
  done(await approve(right, to(sale.id)), 200);
});

test("F21 CA4 • a mesma entrega em dois toques é 1 efeito, e a chave não serve a outra intenção", async () => {
  const { lot, sale } = await twenty();
  const key = randomUUID();
  const [a, b] = await Promise.all([
    deliver(sale.id, bags("8"), manager, key),
    deliver(sale.id, bags("8"), manager, key),
  ]);
  expect([a.statusCode, b.statusCode].toSorted()).toEqual([200, 201]);
  expect(a.json()).toEqual(b.json());
  await refused(() => deliver(sale.id, bags("9"), manager, key), keyConflict);
  await refused(() => close(sale.id, { expectedVersion: 2 }, manager, key), keyConflict);
  await refused(() => deliver(sale.id, bags("8"), manager, "x"), invalidKey);
  await refused(() => deliver(sale.id, bags("8")), stale);
  expect(await saldo(lot)).toEqual(["92", "12", "80", "80"]);
  expect((await deliveriesOf(sale.id)).items).toHaveLength(1);
});

test("F21 CA4 e CA13 • falha entre os efeitos não deixa nada pela metade, e a mesma chave funciona depois", async () => {
  const [direct, closing, milk, linked] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const { lot, sale } = await twenty();
  const tanked = await fiveHundred();
  const pending = await noted(litres(tanked.lot.id, "400"));
  const counted = await reviewed(litres(tanked.lot.id, "7"));
  const link = to(tanked.sale.id, { acceptedLitres: "395" });
  const next = {
    expectedVersion: 2,
    day,
    quantity: "7",
    unit: "litre",
    entryId: counted,
    acceptedLitres: "6",
  };
  const stock = ["commands", "sales", "lots", "stock_moves"];
  const milkTables = [...stock, "deliveries", "collections", "collection_revisions", "days"];
  for (const [tables, send, status] of [
    [[...stock, "deliveries", "days"], () => deliver(sale.id, bags("18"), manager, direct), 201],
    [stock, () => close(sale.id, { expectedVersion: 2 }, manager, closing), 200],
    [
      [...milkTables, "entries", "entry_revisions"],
      () => approve(pending, link, manager, linked),
      200,
    ],
    [milkTables, () => deliver(tanked.sale.id, next, manager, milk), 201],
  ] as const) {
    for (const table of tables) {
      await failing(table, () => refused(send, unavailable, table));
    }
    done(await send(), status);
  }
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
  expect(await saldo(tanked.lot)).toEqual(["113", "93", "20", "20"]);
});

test("F21 CA5, CA9 e CA11 • o campo não vê a venda nem entrega: 400 no apontamento, 403 nas 3 rotas, com venda que existe ou não", async () => {
  const { lot, sale } = await threeHeads();
  const delivery = to(sale.id, { carcassKg: "702" });
  await refused(() => note(heads(lot.id, 3, { delivery })), invalidInput);
  await refused(() => note(heads(lot.id, 3), day, { delivery }), invalidInput);
  const entryId = await noted(heads(lot.id, 3));
  await refused(() => approve(entryId, delivery, lia), forbidden);
  done(await approve(entryId, delivery), 200);
  const cursor = "x";
  const visitor = farm.browser();
  for (const [who, expected] of [
    [lia, forbidden],
    [farm.signedIn("beto").browser, forbidden],
    [visitor, unauthenticated],
  ] as const) {
    for (const id of [sale.id, randomUUID(), "x"]) {
      await refused(() => deliver(id, bags("1"), who), expected, id);
      await refused(() => deliver(id, {}, who), expected, id);
      await refused(() => close(id, {}, who), expected, id);
      await refused(() => close(id, { quantity: "1" }, who), expected, id);
      await refused(() => pageOf(id, { cursor }, who), expected, id);
    }
  }
  // O que a equipe relê do apontamento não fala da venda.
  const seen = await lia.send("GET", `/api/entries/${entryId}`);
  const past = await lia.send("POST", `/api/entries/${entryId}/history`, { body: {} });
  expect([seen.statusCode, past.statusCode]).toEqual([200, 200]);
  for (const { body } of [seen, past]) {
    expect(body).not.toMatch(/sale|deliver|carcass|702|Comprador|34000|1591200/i);
    expect(body).not.toContain(sale.id);
  }
  // Sem a proteção da sessão, nem a gestão.
  manager.csrf = "x";
  await refused(() => close(sale.id), forbidden);
  await refused(() => deliver(sale.id, bags("1")), forbidden);
});

test("F21 CA11 • quem perdeu a função ou foi desligado não recebe o recibo de volta", async () => {
  const { id } = await eighteen();
  const key = randomUUID();
  const body = { expectedVersion: 2 };
  const receipt = done(await close(id, body, manager, key), 200);
  expect(Object.keys(receipt).toSorted()).toEqual(["id", "receivedAt", "version"]);
  expect(receipt).toMatchObject({ id, version: 3 });
  try {
    await pool.query("UPDATE users SET role = 'field' WHERE identifier = 'gestao'");
    await refused(() => close(id, body, manager, key), forbidden);
  } finally {
    await pool.query("UPDATE users SET role = 'manager' WHERE identifier = 'gestao'");
  }
  await pool.query("UPDATE sessions SET revoked_at = now()");
  await refused(() => close(id, body, manager, key), unauthenticated);
});

test("F21 CA10 e CA12 • encerrar solta as 2 sacas que faltam, com quem, quando e por quê, e nada mais muda", async () => {
  const { lot, id } = await eighteen();
  expect(await saldo(lot)).toEqual(["82", "2", "80", "80"]);
  const [sale, deliveries, lines] = [await read(id), await deliveriesOf(id), await history(lot)];
  const url = `/api/sales/${id}/closures`;
  for (const body of [
    {},
    { expectedVersion: 2 },
    { reason: "other" },
    { expectedVersion: 2, reason: null },
    { expectedVersion: 2, reason: "Desistiu" },
    { expectedVersion: "2", reason: "other" },
    { expectedVersion: 2, reason: "other", quantity: "2" },
    { expectedVersion: 2, reason: "other", actor: randomUUID() },
    { expectedVersion: 2, reason: "other", at: "2026-06-08T12:00:00Z" },
    { expectedVersion: 2, reason: "other", day },
  ]) {
    await refused(() => manager.command(url, body), invalidInput, JSON.stringify(body));
  }
  await refused(() => close(id), stale);
  await refused(() => close(id, { expectedVersion: Number.MAX_SAFE_INTEGER }), stale);
  for (const missing of [randomUUID(), "x"]) await refused(() => close(missing), notFound, missing);

  twoDaysLater();
  done(await close(id, { expectedVersion: 2, reason: "buyer_withdrew" }), 200);
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
  const person = farm.signedIn("gestao").session.person;
  const { rows } = await pool.query("SELECT ended_at FROM sales WHERE id = $1", [id]);
  expect(await read(id)).toEqual({
    ...sale,
    version: 3,
    state: "delivered",
    reservedRemaining: "0",
    ended: {
      kind: "closure",
      quantity: "2",
      reason: "buyer_withdrew",
      actor: { id: person.id, alias: person.alias },
      at: rows[0].ended_at.toISOString(),
    },
  });
  expect(await history(lot)).toEqual([
    [id, after, "release", "release", "2", "buyer_withdrew", "82", "0"],
    ...lines,
  ]);
  expect(await deliveriesOf(id)).toEqual({ ...deliveries, saleVersion: 3 });
});

test("F21 CA10 • só se encerra com entrega e com resto: no gado e no tanque também, e nunca no leite já coletado", async () => {
  const { sale } = await twenty();
  await refused(() => close(sale.id), invalidState);
  done(await deliver(sale.id, bags("20")), 201);
  await refused(() => close(sale.id, { expectedVersion: 2 }), invalidState);
  await refused(() => deliver(sale.id, bags("1", { expectedVersion: 2 })), invalidState);
  const { sale: undone } = await twenty();
  done(await cancel(undone.id), 200);
  await refused(() => close(undone.id, { expectedVersion: 2 }), invalidState);
  await refused(() => deliver(undone.id, bags("1", { expectedVersion: 2 })), invalidState);

  const beef = await threeHeads();
  const two = { expectedVersion: 1, day, quantity: "2", unit: "head", carcassKg: "468" };
  done(await deliver(beef.sale.id, two), 201);
  done(await close(beef.sale.id, { expectedVersion: 2 }), 200);
  expect(await saldo(beef.lot)).toEqual(["6", "0", "6", "6"]);

  const milk = await fiveHundred();
  const entryId = await reviewed(litres(milk.lot.id, "20"));
  const link = { expectedVersion: 1, day, quantity: "20", unit: "litre", entryId };
  done(await deliver(milk.sale.id, link), 201);
  done(await close(milk.sale.id, { expectedVersion: 2 }), 200);
  expect(await saldo(milk.lot)).toEqual(["500", "0", "500", "500"]);

  const tanked = await tank("20");
  const collected = await reviewed(litres(tanked.id, "20"));
  const collection = await collectionOf(tanked.id, collected);
  const acceptance = { acceptedLitres: "20", decision: "resolve", reason: "other" };
  done(
    await manager.command(`/api/collections/${collection.id}/acceptance`, {
      expectedVersion: 1,
      ...acceptance,
    }),
    200,
  );
  const resolved = await collectionOf(tanked.id, collected);
  const accepted = await sell(acceptedOf(resolved, await litre(), agreed(5000)));
  expect(accepted.state).toBe("delivered");
  await refused(() => close(accepted.id), invalidState);
  const extra = { expectedVersion: 1, day, quantity: "20", unit: "litre", entryId: collected };
  await refused(() => deliver(accepted.id, extra), invalidState);
});

test("F21 CA8 • uma retirada não paga duas vendas: a coleta vendida não se entrega, e a entregue não se vende", async () => {
  const lot = await tank("520");
  const reserved = await sell(milkOf(lot, "300", await litre()));
  const entryId = await reviewed(litres(lot.id, "100"));
  const collection = await collectionOf(lot.id, entryId);
  const acceptance = { acceptedLitres: "100", decision: "resolve", reason: "other" };
  done(
    await manager.command(`/api/collections/${collection.id}/acceptance`, {
      expectedVersion: 1,
      ...acceptance,
    }),
    200,
  );
  const accepted = async () =>
    acceptedOf(await collectionOf(lot.id, entryId), await litre(), agreed(25000));
  const own = await sell(await accepted());
  const body = { expectedVersion: 1, day, quantity: "100", unit: "litre", entryId };
  await refused(() => deliver(reserved.id, body), invalidState);
  done(await cancel(own.id), 200);
  done(await deliver(reserved.id, body), 201);
  const again = await accepted();
  await refused(() => confirm(again), invalidState);
  expect((await collectionOf(lot.id, entryId)).saleId).toBe(reserved.id);
});

test("F21 CA13 • mesma chave: 1 encerramento e o mesmo recibo, com outro motivo ou de outra ação é 409", async () => {
  const { lot, sale } = await twenty();
  const [used, key] = [randomUUID(), randomUUID()];
  done(await deliver(sale.id, bags("18"), manager, used), 201);
  const body = { expectedVersion: 2 };
  await refused(() => close(sale.id, body, manager, used), keyConflict);
  const [a, b] = await Promise.all([
    close(sale.id, body, manager, key),
    close(sale.id, body, manager, key),
  ]);
  const receipt = done(a, 200);
  expect(done(b, 200)).toEqual(receipt);
  // A resposta se perdeu, e a versão já mudou.
  expect(done(await close(sale.id, body, manager, key), 200)).toEqual(receipt);
  await refused(() => close(sale.id, { ...body, reason: "mismatch" }, manager, key), keyConflict);
  await refused(() => cancel(sale.id, body, manager, key), keyConflict);
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
  expect((await history(lot)).filter(([, , kind]) => kind === "release")).toHaveLength(1);
});

test("F21 CA13 • duas abas: um encerramento e um 409, e uma entrega e um 409", async () => {
  const other = await otherTab();
  const { lot, id } = await eighteen();
  const [first, second] = await whileHeld(
    holdSale,
    [id],
    () => close(id, { expectedVersion: 2 }),
    () => close(id, { expectedVersion: 2, reason: "buyer_withdrew" }, other),
  );
  done(first as Answer, 200);
  expect(said(second as Answer)).toEqual(stale);
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);

  const { lot: coffee, sale } = await twenty();
  const answers = await whileHeld(
    holdSale,
    [sale.id],
    () => deliver(sale.id, bags("20")),
    () => deliver(sale.id, bags("20"), other),
  );
  done(answers[0] as Answer, 201);
  expect(said(answers[1] as Answer)).toEqual(stale);
  expect(await saldo(coffee)).toEqual(["80", "0", "80", "80"]);
});

test.each(["encerramento", "entrega"])(
  "F21 CA13 • encerrar e entregar as mesmas 2 sacas, com %s primeiro: só um vale",
  async (winner) => {
    const other = await otherTab();
    const { lot, id } = await eighteen();
    const sends = [
      () => close(id, { expectedVersion: 2 }),
      () => deliver(id, bags("2", { expectedVersion: 2 }), other),
    ];
    const closed = winner === "encerramento";
    if (!closed) sends.reverse();
    const [first, second] = await whileHeld(holdSale, [id], ...sends);
    done(first as Answer, closed ? 200 : 201);
    expect(said(second as Answer)).toEqual(stale);
    expect(await saldo(lot)).toEqual(closed ? ["82", "0", "82", "82"] : ["80", "0", "80", "80"]);
    expect(await read(id)).toMatchObject({
      version: 3,
      delivered: closed ? "18" : "20",
      reservedRemaining: "0",
    });
  },
);

test.each(["encerramento", "aprovação"])(
  "F21 CA13 • encerrar e aprovar a retirada dos mesmos 2 L, com %s primeiro: só um vale",
  async (winner) => {
    const other = await otherTab();
    // No leite, com os números do café: 100 no tanque, 20 vendidos e 18 entregues.
    const lot = await tank("100");
    const { id } = await sell(milkOf(lot, "20", await litre()));
    done(await approve(await noted(litres(lot.id, "18")), to(id)), 200);
    const last = await noted(litres(lot.id, "2"));
    expect(await saldo(lot)).toEqual(["82", "2", "80", "80"]);
    const delivery = to(id, { expectedSaleVersion: 2 });
    const sends = [() => close(id, { expectedVersion: 2 }), () => approve(last, delivery, other)];
    const closed = winner === "encerramento";
    if (!closed) sends.reverse();
    const [first, second] = await whileHeld(holdSale, [id], ...sends);
    done(first as Answer, 200);
    expect(said(second as Answer)).toEqual(stale);
    expect(await saldo(lot)).toEqual(closed ? ["82", "0", "82", "82"] : ["80", "0", "80", "80"]);
    const { state } = (await manager.send("GET", `/api/entries/${last}`)).json<Schemas["Entry"]>();
    expect(state).toBe(closed ? "pending" : "reviewed");
  },
);

test.each(["encerramento", "venda nova"])(
  "F21 CA13 • encerrar e vender 82 sacas, com %s primeiro: a venda só entra com as 2 já livres",
  async (winner) => {
    const other = await otherTab();
    const { lot, id } = await eighteen();
    const offerId = await addOffer();
    const now = await lotNow(lot.id);
    const sends = [
      () => close(id, { expectedVersion: 2 }),
      () => confirm(bagsOf(now, "82", offerId), other),
    ];
    const closed = winner === "encerramento";
    if (!closed) sends.reverse();
    const [first, second] = await whileHeld(holdLot, [lot.id], ...sends);
    const [ending, sale] = closed ? [first, second] : [second, first];
    done(ending as Answer, 200);
    // A tela leu 80 livres: relê antes de vender o que voltou.
    expect(said(sale as Answer)).toEqual(closed ? stale : insufficient);
    expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
    done(await confirm(bagsOf(await lotNow(lot.id), "82", offerId), other), 201);
    expect(await saldo(lot)).toEqual(["82", "82", "0", "0"]);
  },
);

test("F21 CA14 • encerrada, não se entrega, cancela nem encerra de novo, e o banco não deixa reescrever", async () => {
  const { lot, id } = await eighteen();
  done(await close(id, { expectedVersion: 2, reason: "buyer_withdrew" }), 200);
  const sale = await read(id);
  await refused(() => deliver(id, bags("1", { expectedVersion: 3 })), invalidState);
  await refused(() => cancel(id, { expectedVersion: 3 }), invalidState);
  await refused(() => close(id, { expectedVersion: 3 }), invalidState);
  for (const sql of [
    "UPDATE sales SET ended_reason = 'other'",
    "UPDATE sales SET ended_quantity = 1",
    "UPDATE sales SET ended_at = now()",
    "UPDATE sales SET ended_by = (SELECT id FROM users WHERE identifier = 'lia')",
    `UPDATE sales SET ended_kind = NULL, ended_quantity = NULL, ended_reason = NULL,
       ended_by = NULL, ended_at = NULL`,
    "DELETE FROM sales",
    "UPDATE deliveries SET quantity = 1",
    "UPDATE deliveries SET day = '2026-06-01'",
    "UPDATE deliveries SET entry_id = NULL",
    "DELETE FROM deliveries",
  ]) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
  }
  // A versão ainda sobe: é por ela que o acerto das 18 entregues vai passar.
  expect((await pool.query("UPDATE sales SET version = version")).rowCount).toBe(1);
  expect(await read(id)).toEqual(sale);
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
});

test("F21 CA8 • o banco também recusa a mesma saída em duas entregas", async () => {
  const { lot, sale } = await threeHeads();
  done(await approve(await noted(heads(lot.id, 3)), to(sale.id, { carcassKg: "702" })), 200);
  const copy = `INSERT INTO deliveries (id, sale_id, actor_id, day, quantity, entry_id)
    SELECT gen_random_uuid(), sale_id, actor_id, day, quantity, entry_id FROM deliveries`;
  await expect(pool.query(copy)).rejects.toMatchObject({ code: "23505" });
});

test("F21 CA8 • a mesma saída em duas vendas ao mesmo tempo: 1 entrega e 1 recusa", async () => {
  const other = await otherTab();
  const a = await threeHeads(await herd("12"));
  const b = await threeHeads(await lotNow(a.lot.id));
  const entryId = await reviewed(heads(a.lot.id, 3));
  const body = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702", entryId };
  const [first, second] = await whileHeld(
    "SELECT FROM entries WHERE id = $1 FOR UPDATE",
    [entryId],
    () => deliver(a.sale.id, body),
    () => deliver(b.sale.id, body, other),
  );
  done(first as Answer, 201);
  expect(said(second as Answer)).toEqual(invalidState);
  expect(await saldo(a.lot)).toEqual(["9", "3", "6", "2"]);
});

test("F21 • o apontamento ligado não se corrige nem vira repetido, e a venda com entrega não se cancela", async () => {
  const { lot, sale } = await threeHeads(await herd("12"));
  const entryId = await noted(heads(lot.id, 3));
  done(await approve(entryId, to(sale.id, { carcassKg: "702" })), 200);
  const milk = await fiveHundred("900");
  const collected = await reviewed(litres(milk.lot.id, "400"));
  const link = { expectedVersion: 1, day, quantity: "400", unit: "litre", entryId: collected };
  done(await deliver(milk.sale.id, link), 201);
  for (const [id, operation] of [
    [entryId, heads(lot.id, 2)],
    [collected, litres(milk.lot.id, "300")],
  ] as const) {
    const original = await reviewed({ ...operation });
    const fix = { expectedVersion: 2, decision: "correct", day, reason: "wrong_quantity" };
    await refused(() => decide(id, { ...fix, operation }), invalidState);
    const duplicate = { expectedVersion: 2, decision: "duplicate", originalId: original };
    await refused(() => decide(id, duplicate), invalidState);
    // Sem entrega, os dois continuam possíveis.
    done(await decide(original, { ...duplicate, originalId: id }), 200);
  }
  const { id } = await eighteen();
  await refused(() => cancel(id, { expectedVersion: 2 }), invalidState);
  await refused(() => cancel(sale.id, { expectedVersion: 2 }), invalidState);
});

test("F21 CA4 • pedido fora do formato é 400 com 0 mudanças", async () => {
  const { sale } = await twenty();
  const entryId = randomUUID();
  const { day: _, ...undated } = bags("8");
  for (const body of [
    {},
    undated,
    bags("0"),
    bags("-8"),
    bags("8.0001"),
    { ...bags("8"), quantity: 8 },
    bags("8", { expectedVersion: 0 }),
    bags("8", { day: "2026-02-30" }),
    bags("8", { unit: "kgHarvest" }),
    bags("8", { carcassKg: "702" }),
    bags("8", { acceptedLitres: "8" }),
    bags("8", { entryId: "x" }),
    bags("8", { actor: randomUUID() }),
    bags("8.5", { unit: "head" }),
    bags("0", { unit: "head" }),
    bags("8", { unit: "head", carcassKg: "0" }),
    bags("8", { unit: "head", acceptedLitres: "8" }),
    bags("8", { unit: "litre" }),
    bags("8", { unit: "litre", entryId, carcassKg: "8" }),
    bags("8", { unit: "litre", entryId, acceptedLitres: "-1" }),
  ]) {
    await refused(() => deliver(sale.id, body), invalidInput, JSON.stringify(body));
  }
  const lot = await tank("20");
  const noteId = await noted(litres(lot.id, "8"));
  for (const delivery of [
    {},
    { saleId: sale.id },
    { expectedSaleVersion: 1 },
    to("x"),
    to(sale.id, { expectedSaleVersion: 0 }),
    to(sale.id, { carcassKg: "0" }),
    to(sale.id, { quantity: "8" }),
    to(sale.id, { day }),
  ]) {
    await refused(() => approve(noteId, delivery), invalidInput, JSON.stringify(delivery));
  }
  await refused(
    () => decide(noteId, { decision: "return", reason: "other", delivery: to(sale.id) }),
    invalidInput,
  );
});

test("F20 e F21 • confirmar e cancelar no mesmo lote ao mesmo tempo: a reserva fecha, em qualquer ordem", async () => {
  const other = await otherTab();
  const { lot, sale } = await twenty();
  const offerId = await addOffer();
  const now = await lotNow(lot.id);
  const [cancelled, late] = await whileHeld(
    holdLot,
    [lot.id],
    () => cancel(sale.id),
    () => confirm(bagsOf(now, "80", offerId), other),
  );
  done(cancelled as Answer, 200);
  expect(said(late as Answer)).toEqual(stale);
  expect(await saldo(lot)).toEqual(["100", "0", "100", "100"]);

  const { lot: second, sale: old } = await twenty();
  const read = await lotNow(second.id);
  const [fresh, undone] = await whileHeld(
    holdLot,
    [second.id],
    () => confirm(bagsOf(read, "80", offerId), other),
    () => cancel(old.id),
  );
  done(fresh as Answer, 201);
  done(undone as Answer, 200);
  expect(await saldo(second)).toEqual(["100", "80", "20", "20"]);
});

test("F20 e F21 • venda e baixa manual no mesmo lote ao mesmo tempo: uma vale e a outra relê", async () => {
  const other = await otherTab();
  const offerId = await addOffer();
  const exit = ({ id, version }: Lot) =>
    other.command(`/api/lots/${id}/moves`, {
      expectedVersion: version,
      day,
      kind: "exit",
      quantity: "90",
      unit: "bag60kg",
      reason: "other",
    });
  for (const [selling, left] of [
    [true, ["100", "20", "80", "80"]],
    [false, ["10", "0", "10", "10"]],
  ] as const) {
    const lot = await addLot("100");
    const sends = [() => confirm(bagsOf(lot, "20", offerId)), () => exit(lot)];
    if (!selling) sends.reverse();
    const [first, second] = await whileHeld(holdLot, [lot.id], ...sends);
    done(first as Answer, 201);
    expect(said(second as Answer)).toEqual(stale);
    expect(await saldo(lot)).toEqual(left);
  }
});

// 3 cabeças de carcaça conhecida, entregues pela venda sem indicar saída.
const three = (more: object = {}) => ({
  expectedVersion: 1,
  day,
  quantity: "3",
  unit: "head",
  carcassKg: "702",
  ...more,
});
const suspected = (more: object = {}) => [422, { code: "DUPLICATE_SUSPECTED", ...more }];
const [isError, isEntry, isRevisions] = [
  contract("ApiError"),
  contract("Entry"),
  contract("RevisionPage"),
];
async function entryNow(id: string, who = manager) {
  const answer = await who.send("GET", `/api/entries/${id}`);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isEntry, answer.json<Schemas["Entry"]>());
}
async function revisionsOf(id: string, who = manager) {
  const answer = await who.send("POST", `/api/entries/${id}/history`, { body: {} });
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isRevisions, answer.json<Schemas["RevisionPage"]>()).items;
}
const holdDay = "SELECT FROM days WHERE day = $1 FOR UPDATE";
const dayNow = async () =>
  (await manager.send("POST", "/api/days/status", { body: { day } })).json<Schemas["WorkDay"]>();
const wrong = { expectedVersion: 2, decision: "correct", day, reason: "wrong_quantity" };
// Lote de 8, venda de 3 já entregue sem apontamento: ficam 5.
async function sent(lot?: Lot) {
  const { lot: cattle, sale } = await threeHeads(lot);
  const { id, receivedAt } = done(await deliver(sale.id, three()), 201);
  const suspectedDeliveries = [{ id, saleId: sale.id, receivedAt }];
  return { lot: cattle, sale, id, suspectedDeliveries };
}

test("F21 CA15 • entregar com a saída já anotada: recusa que diz qual, e pelos dois caminhos ficam 5 cabeças e 1 entrega", async () => {
  for (const state of ["pending", "reviewed"] as const) {
    const { lot, sale } = await threeHeads();
    const entryId = await noted(heads(lot.id, 3));
    if (state === "reviewed") done(await approve(entryId), 200);
    const refusedWith = { suspectedEntries: [{ id: entryId, state }] };
    await refused(() => deliver(sale.id, three()), suspected(refusedWith), state);
    follows(isError, (await deliver(sale.id, three())).json());
    // As outras regras falam antes da suspeita.
    await refused(() => deliver(sale.id, three({ carcassKg: undefined })), incomplete);
    if (state === "pending") {
      done(await approve(entryId, to(sale.id, { carcassKg: "702" })), 200);
    } else {
      done(await deliver(sale.id, three({ entryId })), 201);
    }
    expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
    expect((await deliveriesOf(sale.id)).items).toMatchObject([{ entryId, quantity: "3" }]);
  }
});

test("F21 CA15 • só avisa com o mesmo lote, dia e número de cabeças, e saída que ainda conta e não foi ligada", async () => {
  const lot = await herd("12");
  const { sale } = await threeHeads(lot);
  const twin = await herd("12");
  await noted(heads(twin.id, 3));
  await noted(heads(lot.id, 2));
  await noted(heads(lot.id, 3), yesterday);
  await noted({ ...heads(lot.id, 3), kind: "cattle_in" });
  const returned = await noted(heads(lot.id, 3));
  done(await decide(returned, { decision: "return", reason: "other" }), 200);
  const linked = await threeHeads(await lotNow(lot.id));
  const exit = await noted(heads(lot.id, 3));
  done(await approve(exit, to(linked.sale.id, { carcassKg: "702" })), 200);
  done(await deliver(sale.id, three()), 201);
  expect(await saldo(lot)).toEqual(["6", "0", "6", "2"]);
});

test("F21 CA15 • a lista traz até 10, da primeira que chegou para a última", async () => {
  const { lot, sale } = await threeHeads();
  const ids = [];
  for (let index = 0; index < 11; index++) ids.push(await noted(heads(lot.id, 3)));
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM entries WHERE id = ANY ($1::uuid[]) ORDER BY received_at, id",
    [ids],
  );
  const suspectedEntries = rows.slice(0, 10).map(({ id }) => ({ id, state: "pending" }));
  await refused(() => deliver(sale.id, three()), suspected({ suspectedEntries }));
});

test("F21 CA15 • entregar como distinta baixa de novo, e o histórico diz quem confirmou e quando", async () => {
  const { lot, sale } = await threeHeads();
  await reviewed(heads(lot.id, 3));
  const { receivedAt } = done(await deliver(sale.id, three({ distinctConfirmed: true })), 201);
  expect(await saldo(lot)).toEqual(["2", "0", "2", "2"]);
  const { rows } = await pool.query("SELECT id, alias FROM users WHERE role = 'manager'");
  const [line] = (await deliveriesOf(sale.id)).items;
  expect(line?.distinctConfirmation).toEqual({ actor: expect.anything(), at: receivedAt });
  expect(rows).toContainEqual(line?.distinctConfirmation?.actor);
  // Sem suspeita, a confirmação é aceita e não fica no histórico.
  const calm = await threeHeads();
  done(await deliver(calm.sale.id, three({ distinctConfirmed: true })), 201);
  expect((await deliveriesOf(calm.sale.id)).items[0]).not.toHaveProperty("distinctConfirmation");
  // "false" é o mesmo que não responder.
  const again = await threeHeads();
  await noted(heads(again.lot.id, 3));
  const answer = await deliver(again.sale.id, three({ distinctConfirmed: false }));
  expect(answer.json()).toMatchObject({ code: "DUPLICATE_SUSPECTED" });
});

test("F21 CA15 • É a mesma: o apontamento se liga à entrega, ficam 5 cabeças, e só ele muda de versão", async () => {
  const { lot, sale, id, suspectedDeliveries } = await sent();
  const entryId = await noted(heads(lot.id, 3));
  expect(await entryNow(entryId)).toMatchObject({ suspectedDuplicate: true, suspectedDeliveries });
  await refused(() => approve(entryId), suspected({ suspectedDeliveries }));
  follows(isError, (await approve(entryId)).json());

  const snapshot = async () => [
    { ...(await lotNow(lot.id)), asOf: expect.any(String) },
    await read(sale.id),
    await linesOf(lot),
  ];
  const before = await snapshot();
  const same = { decision: "approve", sameDeliveryId: id };
  const key = randomUUID();
  const receipt = done(await decide(entryId, same, manager, key), 200);
  expect(done(await decide(entryId, same, manager, key), 200)).toEqual(receipt);
  expect([await lotNow(lot.id), await read(sale.id), await linesOf(lot)]).toEqual(before);
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
  expect((await deliveriesOf(sale.id)).items).toMatchObject([{ id, entryId, quantity: "3" }]);
  expect(await entryNow(entryId)).not.toHaveProperty("suspectedDeliveries");
  const [linked, first] = await revisionsOf(entryId);
  expect(linked).toMatchObject({ version: 2, state: "reviewed", sameDeliveryId: id });
  expect(linked).not.toHaveProperty("distinctConfirmed");
  expect(first).not.toHaveProperty("sameDeliveryId");
  // Ligado, não se corrige, e o dia não tem mais o que resolver.
  await refused(() => decide(entryId, { ...wrong, operation: heads(lot.id, 2) }), invalidState);
  expect(await dayNow()).toMatchObject({ unresolved: 0 });
});

test("F21 CA15 • São distintas: a conferência baixa de novo, ficam 2, e a gestão que confirmou fica no histórico", async () => {
  const { lot, sale, id } = await sent();
  const entryId = await noted(heads(lot.id, 3));
  done(await decide(entryId, { decision: "approve", distinctConfirmed: true }), 200);
  expect(await saldo(lot)).toEqual(["2", "0", "2", "2"]);
  const [latest] = await revisionsOf(entryId);
  expect(latest).toMatchObject({ distinctConfirmed: true });
  expect(latest).not.toHaveProperty("sameDeliveryId");
  expect((await deliveriesOf(sale.id)).items).toMatchObject([{ id, entryId: null }]);
});

test("F21 CA15 e F09 CA1 • a segunda anotação da saída já ligada não baixa de novo sem confirmação", async () => {
  const { lot, id } = await sent();
  const linked = await noted(heads(lot.id, 3));
  done(await decide(linked, { decision: "approve", sameDeliveryId: id }), 200);
  const second = await noted(heads(lot.id, 3));
  const entry = await entryNow(second);
  expect(entry).toMatchObject({ suspectedDuplicate: true, relatedEntryId: linked });
  expect(entry).not.toHaveProperty("suspectedDeliveries");
  await refused(() => approve(second), suspected());
  // A entrega já ligada não aceita outro.
  await refused(() => decide(second, { decision: "approve", sameDeliveryId: id }), invalidState);
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
  done(await decide(second, { decision: "duplicate", originalId: linked }), 200);
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
});

test("F21 CA15 • a correção também pergunta, e É a mesma desfaz a baixa que a saída já tinha feito", async () => {
  // Pendente com o número errado: corrige e liga em um passo.
  const first = await sent();
  const pending = await noted(heads(first.lot.id, 2));
  const fix = { ...wrong, expectedVersion: 1, operation: heads(first.lot.id, 3) };
  const { suspectedDeliveries } = first;
  await refused(() => decide(pending, fix), suspected({ suspectedDeliveries }));
  done(await decide(pending, { ...fix, sameDeliveryId: first.id }), 200);
  expect(await saldo(first.lot)).toEqual(["5", "0", "5", "5"]);

  // Já conferida com 2 e baixada: 12 - 2 - 3 = 7, e ligada volta a 9.
  const lot = await herd("12");
  const counted = await reviewed(heads(lot.id, 2));
  const second = await sent(await lotNow(lot.id));
  expect((await saldo(lot)).slice(0, 3)).toEqual(["7", "0", "7"]);
  const { version } = await lotNow(lot.id);
  const operation = heads(lot.id, 3);
  await refused(
    () => decide(counted, { ...wrong, operation }),
    suspected({ suspectedDeliveries: second.suspectedDeliveries }),
  );
  done(await decide(counted, { ...wrong, operation, sameDeliveryId: second.id }), 200);
  expect((await saldo(lot)).slice(0, 3)).toEqual(["9", "0", "9"]);
  expect((await lotNow(lot.id)).version).toBe(version + 1);
  expect(await linesOf(lot)).toMatchObject([
    { originId: counted, direction: "in", quantity: "2", physicalAfter: "9" },
    { originId: second.sale.id, kind: "delivery" },
    { kind: "reservation" },
    { originId: counted, direction: "out", quantity: "2" },
  ]);
});

test("F21 CA15 • aprovar já ligada a outra venda também pergunta pela entrega sem apontamento", async () => {
  const lot = await herd("12");
  const { suspectedDeliveries } = await sent(lot);
  const { sale } = await threeHeads(await lotNow(lot.id));
  const entryId = await noted(heads(lot.id, 3));
  const delivery = to(sale.id, { carcassKg: "702" });
  await refused(() => approve(entryId, delivery), suspected({ suspectedDeliveries }));
  done(await decide(entryId, { decision: "approve", delivery, distinctConfirmed: true }), 200);
  expect(await saldo(lot)).toEqual(["6", "0", "6", "2"]);
});

test("F21 CA15 • entrega que não serve é 422, e respostas que se contradizem são 400, com 0 mudanças", async () => {
  const { lot, sale, id } = await sent(await herd("12"));
  const elsewhere = await sent();
  const milk = await fiveHundred();
  const same = (sameDeliveryId: string, more: object = {}) => ({
    decision: "approve",
    sameDeliveryId,
    ...more,
  });
  const exit = await noted(heads(lot.id, 3));
  const cases: [string, string, object][] = [
    ["inexistente", exit, same(randomUUID())],
    ["outro lote", exit, same(elsewhere.id)],
    ["outro número", await noted(heads(lot.id, 2)), same(id)],
    ["outro dia", await noted(heads(lot.id, 3), yesterday), same(id)],
    ["entrada", await noted({ ...heads(lot.id, 3), kind: "cattle_in" }), same(id)],
    ["leite", await noted(litres(milk.lot.id, "3")), same(id)],
  ];
  for (const [name, entryId, body] of cases) {
    await refused(() => decide(entryId, body), invalidState, name);
  }
  const { decision: _, ...fix } = wrong;
  for (const body of [
    same(id, { distinctConfirmed: true }),
    same(id, { distinctConfirmed: false }),
    same(id, { delivery: to(sale.id) }),
    same("x"),
    { ...fix, ...same(id, { distinctConfirmed: true }), decision: "correct" },
    { decision: "return", reason: "other", sameDeliveryId: id },
    { decision: "duplicate", originalId: exit, sameDeliveryId: id },
  ]) {
    const full = "day" in body ? { ...body, operation: heads(lot.id, 3) } : body;
    await refused(() => decide(exit, full), invalidInput, JSON.stringify(full));
  }
  const { sale: coffee } = await twenty();
  for (const [saleId, body] of [
    [sale.id, three({ entryId: exit, distinctConfirmed: true })],
    [sale.id, three({ distinctConfirmed: "true" })],
    [coffee.id, bags("8", { distinctConfirmed: true })],
    [milk.sale.id, bags("8", { unit: "litre", entryId: exit, distinctConfirmed: true })],
  ] as const) {
    await refused(() => deliver(saleId, body), invalidInput, JSON.stringify(body));
  }
});

test("F21 CA15 • a equipe não recebe suspeita, entrega nem venda, na lista, na leitura, no histórico ou no erro", async () => {
  const { lot, id } = await sent();
  const entryId = await noted(heads(lot.id, 3));
  const list = async () => {
    const answer = await lia.send("POST", "/api/entries/search", { body: { day } });
    return answer.json<Page<Schemas["Entry"]>>().items.filter((item) => item.id === entryId);
  };
  const secret = /suspected|sameDelivery|distinct|saleId|related/i;
  const seen = async () =>
    JSON.stringify([await list(), await entryNow(entryId, lia), await revisionsOf(entryId, lia)]);
  expect(await seen()).not.toMatch(secret);
  await refused(() => approve(entryId, undefined, lia), forbidden);
  done(await decide(entryId, { decision: "approve", sameDeliveryId: id }), 200);
  expect(await list()).toMatchObject([{ id: entryId, state: "reviewed" }]);
  expect(await seen()).not.toMatch(secret);
  expect(await seen()).not.toContain(id);
});

test.each(["entrega", "aprovação", "anotação"])(
  "F21 CA15 • entregar e conferir ou anotar a mesma saída ao mesmo tempo, com %s primeiro: uma baixa só",
  async (winner) => {
    const other = await otherTab();
    const { lot, sale } = await threeHeads();
    if (winner === "anotação") {
      await pool.query("INSERT INTO days (day) VALUES ($1)", [day]);
      const [arrived, late] = await whileHeld(
        holdDay,
        [day],
        () => note(heads(lot.id, 3)),
        () => deliver(sale.id, three(), other),
      );
      const { id } = done(arrived as Answer, 201);
      const suspectedEntries = [{ id, state: "pending" }];
      expect(said(late as Answer)).toEqual(suspected({ suspectedEntries }));
      expect(await saldo(lot)).toEqual(["8", "3", "5", "5"]);
      return;
    }
    const entryId = await noted(heads(lot.id, 3));
    const sends = [
      () => deliver(sale.id, three({ distinctConfirmed: true })),
      () => approve(entryId, undefined, other),
    ];
    if (winner === "aprovação") {
      sends.reverse();
      sends[1] = () => deliver(sale.id, three());
    }
    const [first, second] = await whileHeld(holdDay, [day], ...sends);
    done(first as Answer, winner === "entrega" ? 201 : 200);
    expect((second as Answer).json()).toMatchObject({ code: "DUPLICATE_SUSPECTED" });
    expect((await saldo(lot))[0]).toBe("5");
  },
);

test("F21 CA15 • duas conferências dizem É a mesma da mesma entrega ao mesmo tempo: uma liga e a outra é recusada", async () => {
  const other = await otherTab();
  const { lot, id } = await sent();
  const [a, b] = [await noted(heads(lot.id, 3)), await noted(heads(lot.id, 3))];
  const same = { decision: "approve", sameDeliveryId: id };
  const [first, second] = await whileHeld(
    holdDay,
    [day],
    () => decide(a, same),
    () => decide(b, same, other),
  );
  done(first as Answer, 200);
  expect(said(second as Answer)).toEqual(invalidState);
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
  expect(await entryNow(b)).toMatchObject({ state: "pending", version: 1 });
});

test("F21 CA15 • o banco só aceita ligar a entrega uma vez, e nada mais nela muda", async () => {
  const { lot, id } = await sent();
  const [a, b] = [await noted(heads(lot.id, 3)), await noted(heads(lot.id, 3))];
  const change = (set: string) => pool.query(`UPDATE deliveries SET ${set} WHERE id = '${id}'`);
  const denied = { code: "42501" };
  for (const set of ["quantity = 2", "day = day", "distinct_confirmed = true", "entry_id = NULL"]) {
    await expect(change(set), set).rejects.toMatchObject(denied);
  }
  await expect(change(`entry_id = '${a}', quantity = 2`)).rejects.toMatchObject(denied);
  await change(`entry_id = '${a}'`);
  for (const value of [`'${b}'`, "NULL", `'${a}'`]) {
    await expect(change(`entry_id = ${value}`), value).rejects.toMatchObject(denied);
  }
  await expect(pool.query("DELETE FROM deliveries")).rejects.toMatchObject(denied);
});

test("F21 022 • a migração do CA15 volta e vai com dados: a ligação fica, e some só quem confirmou", async () => {
  const { lot, sale, id } = await sent();
  const entryId = await noted(heads(lot.id, 3));
  done(await decide(entryId, { decision: "approve", sameDeliveryId: id }), 200);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const name = "022_f21_same_exit";
    const applied = async () =>
      (await client.query("SELECT FROM schema_migrations WHERE name = $1", [name])).rowCount;
    while (await applied()) await migrate(client, "down");
    await client.query("SAVEPOINT closed");
    await expect(client.query("UPDATE deliveries SET entry_id = entry_id")).rejects.toMatchObject({
      code: "42501",
    });
    await client.query("ROLLBACK TO closed");
    await migrate(client, "up");
    const { rows } = await client.query(
      "SELECT id, sale_id, entry_id, distinct_confirmed FROM deliveries",
    );
    expect(rows).toEqual([{ id, sale_id: sale.id, entry_id: entryId, distinct_confirmed: false }]);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

test.each(["entrega", "correção"])(
  "F21 CA4 • entregar e corrigir o mesmo apontamento ao mesmo tempo, com %s primeiro: só um vale",
  async (winner) => {
    const other = await otherTab();
    const { lot, sale } = await threeHeads(await herd("12"));
    const entryId = await reviewed(heads(lot.id, 3));
    const sends = [
      () => deliver(sale.id, three({ entryId })),
      () => decide(entryId, { ...wrong, operation: heads(lot.id, 2) }, other),
    ];
    const delivered = winner === "entrega";
    if (!delivered) sends.reverse();
    const [first, second] = await whileHeld(holdDay, [day], ...sends);
    done(first as Answer, delivered ? 201 : 200);
    expect(said(second as Answer)).toEqual(invalidState);
    expect((await saldo(lot)).slice(0, 2)).toEqual(delivered ? ["9", "0"] : ["10", "3"]);
    expect((await deliveriesOf(sale.id)).items).toHaveLength(delivered ? 1 : 0);
    expect(await entryNow(entryId)).toMatchObject({
      version: delivered ? 2 : 3,
      operation: { heads: delivered ? 3 : 2 },
    });
  },
);

test("F21 CA3 • o aceite menor na entrega reabre o dia já fechado, e só o leite volta a pedir conferência", async () => {
  const { lot, sale } = await fiveHundred();
  const entryId = await reviewed(litres(lot.id, "6"));
  const act = async (action: object) => {
    const body = { day, expectedVersion: (await dayNow()).version, action };
    done(await manager.command("/api/days/checks", body), 200);
  };
  await act({ type: "check_activity", activity: "milk", outcome: "movement" });
  await act({ type: "check_activity", activity: "coffee", outcome: "no_activity" });
  await act({ type: "check_activity", activity: "beef", outcome: "no_activity" });
  await act({ type: "check_expenses" });
  await act({ type: "close" });
  const closed = await dayNow();
  expect(closed).toMatchObject({ status: "closed", milk: "movement" });
  const body = { expectedVersion: 1, day, quantity: "6", unit: "litre", entryId };
  done(await deliver(sale.id, { ...body, acceptedLitres: "5" }), 201);
  expect(await dayNow()).toEqual({
    ...closed,
    checkedAt: expect.any(String),
    unresolved: 1,
    version: closed.version + 1,
    status: "reopened",
    milk: "unknown",
    closedAt: null,
  });
  const { rows } = await pool.query("SELECT action, undone FROM day_decisions ORDER BY id DESC");
  expect(rows[0]).toEqual({ action: "reopen", undone: ["milk"] });
});

test("F21 CA2 e F09 CA1 • aprovar com a venda um registro suspeito de repetido: recusa com 0 mudanças até a confirmação", async () => {
  const { lot, sale } = await threeHeads(await herd("12"));
  const original = await reviewed(heads(lot.id, 3));
  const suspect = await noted(heads(lot.id, 3));
  const delivery = to(sale.id, { carcassKg: "702" });
  // A suspeita é só com o outro apontamento: nenhuma entrega para mostrar.
  await refused(() => approve(suspect, delivery), suspected());
  expect(await entryNow(suspect)).toMatchObject({ relatedEntryId: original });
  done(await decide(suspect, { decision: "approve", delivery, distinctConfirmed: true }), 200);
  expect((await saldo(lot)).slice(0, 3)).toEqual(["6", "0", "6"]);
  expect((await deliveriesOf(sale.id)).items).toMatchObject([{ entryId: suspect }]);
  expect((await revisionsOf(suspect))[0]).toMatchObject({ distinctConfirmed: true });

  // No leite, a mesma regra.
  const milk = await fiveHundred("900");
  await reviewed(litres(milk.lot.id, "400"));
  const again = await noted(litres(milk.lot.id, "400"));
  await refused(() => approve(again, to(milk.sale.id)), suspected());
  const answer = { decision: "approve", delivery: to(milk.sale.id), distinctConfirmed: true };
  done(await decide(again, answer), 200);
  expect((await saldo(milk.lot)).slice(0, 3)).toEqual(["100", "100", "0"]);
});

test("F21 022 • desfazer a migração tira as vendas com entrega sem mexer no que saiu, e refazer funciona", async () => {
  const { lot, sale } = await twenty();
  done(await deliver(sale.id, bags("8")), 201);
  const ended = await eighteen();
  done(await close(ended.id, { expectedVersion: 2 }), 200);
  const { lot: whole } = await twenty();
  const beef = await threeHeads(await herd("12"));
  const entryId = await reviewed(heads(beef.lot.id, 3));
  const link = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702", entryId };
  done(await deliver(beef.sale.id, link), 201);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const applied = async () =>
      (await client.query("SELECT FROM schema_migrations WHERE name = '022_f21'")).rowCount;
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await migrate(client, "down");
    const stock = async ({ id }: Lot) =>
      (
        await client.query({
          text: "SELECT trim_scale(physical)::text, trim_scale(reserved)::text FROM lots WHERE id = $1",
          values: [id],
          rowMode: "array",
        })
      ).rows[0];
    const now = [lot, ended.lot, whole, beef.lot];
    const found = [];
    for (const each of now) found.push(await stock(each));
    expect(found).toEqual([
      ["92", "0"],
      ["82", "0"],
      ["100", "20"],
      ["9", "0"],
    ]);
    expect((await client.query("SELECT FROM sales")).rowCount).toBe(1);
    expect((await client.query("SELECT to_regclass('deliveries') AS gone")).rows).toEqual([
      { gone: null },
    ]);
    await migrate(client, "up");
    expect((await client.query("SELECT FROM deliveries")).rowCount).toBe(0);
    // A anterior também continua a se desfazer.
    while (await applied()) await migrate(client, "down");
    await migrate(client, "down");
    expect((await client.query("SELECT to_regclass('sales') AS gone")).rows).toEqual([
      { gone: null },
    ]);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
