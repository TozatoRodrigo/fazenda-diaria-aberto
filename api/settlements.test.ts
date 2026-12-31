import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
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
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const futureDay = refusal(422, "FUTURE_DAY");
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
const [isSale, isReceipt, isFinance] = [
  contract("Sale"),
  contract("Receipt"),
  contract("FinancePage"),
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
async function read(id: string) {
  const answer = await manager.send("GET", `/api/sales/${id}`);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isSale, answer.json<Sale>());
}
const sell = async (body: object) => read(done(await confirm(body), 201).id);
const june = { from: "2026-06-01", to: "2026-06-30" };
const saldo = async ({ id }: { id: string }) => {
  const { physical, reserved, free, availableToSell } = await lotNow(id);
  return [physical, reserved, free, availableToSell];
};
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
        // O banco corta em 3 s a consulta que espera.
      }, 2000);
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
// A segunda aba com entrada própria: na mesma sessão, os pedidos já se segurariam no acesso.
async function otherTab() {
  const tab = farm.signedIn("gestao").browser;
  tab.cookies.delete("farm_session");
  await tab.signIn("gestao");
  return tab;
}

const month = "2026-06";
const settled = "2026-07-02";
// 22h do dia, na fazenda.
const nightOf = (on: string) =>
  vi.setSystemTime(new Date(Date.parse(`${on}T22:00:00-03:00`)).toISOString());

const agreement = (cents: number, more: object = {}) => ({
  expectedVersion: 2,
  day: settled,
  amountCents: cents,
  installments: [dueOf("2026-07-10", cents)],
  ...more,
});
const dueOf = (dueOn: string, amountCents: number) => ({ dueOn, amountCents });
const halves = [dueOf("2026-07-10", 75000), dueOf("2026-07-20", 50000)];
// O demonstrativo de R$ 1.250 em 02/07, contra R$ 1.262 previstos.
const statement = (more: object = {}) => ({
  ...agreement(125000, { expectedVersion: 1, installments: halves }),
  referenceMonth: month,
  acceptedLitres: "495",
  reason: "mismatch",
  ...more,
});
const settle = (id: string, body: object, who = manager, key?: string) =>
  who.command(`/api/sales/${id}/settlements`, body, key);
const receive = (id: string, body: object, who = manager, key?: string) =>
  who.command(`/api/installments/${id}/payments`, body, key);
const payment = (amountCents: number, on: string, expectedVersion = 1) => ({
  expectedVersion,
  day: on,
  amountCents,
});
const financeAs = (who: Browser, body: object = {}) =>
  who.send("POST", "/api/finance/search", {
    body: { from: "2026-06-01", to: "2026-07-31", ...body },
  });
async function finance(body: object = {}) {
  const answer = await financeAs(manager, body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isFinance, answer.json<Schemas["FinancePage"]>());
}
const totals = async (body: object = {}) => {
  const { receivableCents, receivedCents, payableCents, paidCents } = await finance(body);
  return [receivableCents, receivedCents, payableCents, paidCents];
};
// As parcelas do acerto, por vencimento.
async function titlesOf(id: string) {
  const { settlementId } = await read(id);
  const { items } = await finance({ limit: 50 });
  return items
    .filter(({ kind, originId }) => kind === "receivable" && originId === settlementId)
    .sort((a, b) => `${a.dueOn}`.localeCompare(`${b.dueOn}`));
}
const only = <T>(items: T[]) => {
  const [item] = items;
  if (item === undefined || items.length > 1) throw new Error("Era para haver 1.");
  return item;
};
const count = async (table: string) =>
  (await pool.query(`SELECT FROM ${table}`)).rowCount as number;

const accept = (collection: Collection, more: object = {}, who = manager) =>
  who.command(`/api/collections/${collection.id}/acceptance`, {
    expectedVersion: collection.version,
    acceptedLitres: "495",
    decision: "resolve",
    reason: "mismatch",
    ...more,
  });
// 495 L aceitos de 500 em 08/06, vendidos por R$ 1.262 estimados.
async function juneMilk() {
  const lot = await tank("520");
  const originId = await reviewed(litres(lot.id, "500"));
  done(await accept(await collectionOf(lot.id, originId)), 200);
  const offerId = await litre({
    bonusCents: 4950,
    discounts: [{ label: "Desconto adicional", charge: { status: "extra", amountCents: 2500 } }],
    paymentSchedule: [due("2026-07-10")],
  });
  const sale = await sell(acceptedOf(await collectionOf(lot.id, originId), offerId));
  return { lot, originId, sale };
}
// 20 sacas entregues: R$ 16.500.
async function delivered() {
  const { lot, sale } = await twenty();
  done(await deliver(sale.id, bags("20")), 201);
  return { lot, id: sale.id };
}
// 500 L vendidos do tanque e entregues, com o aceite que vier.
async function tankSale(acceptedLitres?: string) {
  const { lot, sale } = await fiveHundred();
  const entryId = await noted(litres(lot.id, "500"));
  const link = { saleId: sale.id, expectedSaleVersion: 1 };
  done(await approve(entryId, { ...link, ...(acceptedLitres && { acceptedLitres }) }), 200);
  return { lot, id: sale.id, collection: await collectionOf(lot.id, entryId) };
}
const milky = (cents: number, more: object = {}) =>
  agreement(cents, { referenceMonth: month, acceptedLitres: "495", reason: "mismatch", ...more });

test("F22 CA1 e CA7 • leite de junho acertado por R$ 1.250 em 02/07: guarda R$ 1.262, −R$ 12, mês, motivo e parcelas, sem baixar leite", async () => {
  const { lot, originId, sale } = await juneMilk();
  expect([sale.version, sale.state, sale.original.netCents]).toEqual([1, "delivered", 126200]);
  expect([sale.settlement, sale.settlementDeltaCents, sale.settlementId]).toEqual([
    null,
    null,
    null,
  ]);
  nightOf(settled);
  const goods = async () => {
    const { lots, stock_moves, collections, deliveries, days } = await snapshot();
    return { lots, stock_moves, collections, deliveries, days };
  };
  const before = await goods();
  const receipt = done(await settle(sale.id, statement()), 201);
  expect([receipt.id, receipt.version]).toEqual([sale.id, 2]);
  expect(await goods()).toEqual(before);
  expect(await saldo(lot)).toEqual(["20", "0", "20", "20"]);

  manager = await otherTab();
  const now = await read(sale.id);
  expect(now).toEqual({
    ...sale,
    version: 2,
    state: "settled",
    settledCents: 125000,
    receivedCents: 0,
    settlement: statement(),
    settlementDeltaCents: -1200,
    settlementId: expect.any(String),
  });
  expect((await collectionOf(lot.id, originId)).saleId).toBe(sale.id);
  const line = (amountCents: number, dueOn: string) => ({
    id: expect.any(String),
    version: 1,
    originId: now.settlementId,
    day: settled,
    kind: "receivable",
    amountCents,
    activity: "milk",
    category: "Acerto de leite",
    dueOn,
    remainingCents: amountCents,
  });
  const { items } = await finance();
  expect(items).toHaveLength(2);
  expect(items).toEqual(
    expect.arrayContaining([line(75000, "2026-07-10"), line(50000, "2026-07-20")]),
  );
  expect(await totals()).toEqual([125000, 0, 0, 0]);
  const found = await manager.send("POST", "/api/sales/search", { body: june });
  expect(found.json<Page<Sale>>().items).toEqual([now]);
});

test("F22 CA2 e CA8 • R$ 750 em 11/07 deixam R$ 500, a mesma chave não repete, e em 20/07 constam R$ 1.250 e nada pendente", async () => {
  const { sale } = await juneMilk();
  nightOf(settled);
  done(await settle(sale.id, statement()), 201);
  const [first, second] = await titlesOf(sale.id);
  if (!first || !second) throw new Error("Eram 2 parcelas.");
  nightOf("2026-07-11");
  const key = randomUUID();
  const body = payment(75000, "2026-07-11");
  const receipt = done(await receive(first.id, body, manager, key), 201);
  expect([receipt.id, receipt.version]).toEqual([first.id, 2]);
  expect(done(await receive(first.id, body, manager, key), 200)).toEqual(receipt);
  await refused(() => receive(first.id, body), stale);
  expect(await count("cash_moves")).toBe(1);
  expect(await totals()).toEqual([50000, 75000, 0, 0]);
  expect(await read(sale.id)).toMatchObject({
    version: 3,
    state: "part_paid",
    settledCents: 125000,
    receivedCents: 75000,
    settlement: statement(),
  });

  nightOf("2026-07-20");
  done(await receive(second.id, payment(50000, "2026-07-20")), 201);
  expect(await totals()).toEqual([0, 125000, 0, 0]);
  expect(await read(sale.id)).toMatchObject({ version: 4, state: "paid", receivedCents: 125000 });
  const entry = (title: typeof first, on: string) => ({
    ...title,
    id: expect.any(String),
    originId: title.id,
    day: on,
    kind: "received",
    remainingCents: 0,
  });
  expect((await finance({ kind: "cash" })).items).toEqual([
    entry(second, "2026-07-20"),
    entry(first, "2026-07-11"),
  ]);
  // A parcela quitada continua no extrato, com 0 em aberto.
  expect(await titlesOf(sale.id)).toEqual([
    { ...first, version: 2, remainingCents: 0 },
    { ...second, version: 2, remainingCents: 0 },
  ]);
  await refused(() => receive(first.id, payment(1, "2026-07-20", 2)), invalidState);
});

test("F23 CA2 • no painel, o recebido não é pago, e o que falta receber não vence como dívida", async () => {
  const { sale } = await juneMilk();
  nightOf("2026-07-11");
  done(await settle(sale.id, statement()), 201);
  const [first] = await titlesOf(sale.id);
  done(await receive(first?.id ?? "", payment(5000, "2026-07-10")), 201);
  const body = { day: "2026-07-10", from: "2026-06-01" };
  const answer = await manager.send("POST", "/api/today", { body });
  expect(said(answer)).toEqual([
    200,
    expect.objectContaining({
      paidCents: 0,
      dueTodayCents: 0,
      costs: expect.objectContaining({ totalCents: 0 }),
    }),
  ]);
});

test("F22 CA2 • o que falta receber aparece pelo vencimento, a entrada pelo dia dela, e os filtros de atividade e categoria valem", async () => {
  const { sale } = await juneMilk();
  nightOf(settled);
  done(await settle(sale.id, statement()), 201);
  const [first] = await titlesOf(sale.id);
  nightOf("2026-07-11");
  done(await receive(first?.id ?? "", payment(25000, "2026-07-11")), 201);
  const brief = async (body: object) =>
    (await finance(body)).items.map((line) => [line.kind, line.amountCents, line.remainingCents]);
  const firstWeek = { from: "2026-07-01", to: "2026-07-05" };
  const tenth = { from: "2026-07-10", to: "2026-07-10" };
  const eleventh = { from: "2026-07-11", to: "2026-07-11" };
  expect(await brief({ ...firstWeek, kind: "due" })).toEqual([]);
  expect(await brief({ ...tenth, kind: "due" })).toEqual([["receivable", 75000, 50000]]);
  expect(await brief({ ...eleventh, kind: "cash" })).toEqual([["received", 25000, 50000]]);
  expect(await brief({ kind: "cost" })).toEqual([]);
  expect(await brief({ kind: "expense" })).toEqual([]);
  expect(await totals(firstWeek)).toEqual([100000, 0, 0, 0]);
  expect(await totals(eleventh)).toEqual([0, 25000, 0, 0]);
  const all = [100000, 25000, 0, 0];
  expect(await totals({ activity: "milk" })).toEqual(all);
  expect(await totals({ activity: "coffee" })).toEqual([0, 0, 0, 0]);
  expect(await totals({ category: "Acerto de leite" })).toEqual(all);
  expect(await totals({ category: "Acerto de gado" })).toEqual([0, 0, 0, 0]);
});

test("F22 CA3 • café e gado acertados pelo previsto: diferença 0, sem motivo, com o recebimento separado", async () => {
  const coffeeSale = await delivered();
  const { lot, sale } = await threeHeads();
  const carcass = { expectedVersion: 1, day, quantity: "3", unit: "head", carcassKg: "702" };
  done(await deliver(sale.id, carcass), 201);
  for (const [id, cents, category, activity] of [
    [coffeeSale.id, 1650000, "Acerto de café", "coffee"],
    [sale.id, 1591200, "Acerto de gado", "beef"],
  ] as const) {
    const before = await read(id);
    const body = agreement(cents, { day, bonusCents: 0, deductionsCents: 300 });
    done(await settle(id, body), 201);
    expect(await read(id)).toEqual({
      ...before,
      version: 3,
      state: "settled",
      settledCents: cents,
      settlement: body,
      settlementDeltaCents: 0,
      settlementId: expect.any(String),
    });
    const title = only(await titlesOf(id));
    expect([title.category, title.activity, title.day]).toEqual([category, activity, day]);
    done(await receive(title.id, payment(cents, day)), 201);
    expect(await read(id)).toMatchObject({ state: "paid", receivedCents: cents });
  }
  expect(await saldo(lot)).toEqual(["5", "0", "5", "5"]);
  expect(await saldo(coffeeSale.lot)).toEqual(["80", "0", "80", "80"]);
});

test("F22 CA3 • a diferença guarda o sinal: R$ 1 a mais é positiva, e pede motivo", async () => {
  const { id } = await delivered();
  await refused(() => settle(id, agreement(1650100, { day })), incomplete);
  done(await settle(id, agreement(1650100, { day, reason: "other" })), 201);
  expect((await read(id)).settlementDeltaCents).toBe(100);
});

test("F22 CA3 • venda encerrada com 18 de 20 sacas: a diferença é contra a estimativa inteira, e o fim continua à vista", async () => {
  const { lot, id } = await eighteen();
  await refused(() => settle(id, agreement(1485000, { day, reason: "other" })), invalidState);
  done(await close(id, { expectedVersion: 2 }), 200);
  const before = await read(id);
  const body = agreement(1485000, { expectedVersion: 3, day, reason: "mismatch" });
  done(await settle(id, body), 201);
  expect(await read(id)).toEqual({
    ...before,
    version: 4,
    state: "settled",
    settledCents: 1485000,
    settlement: body,
    settlementDeltaCents: -165000,
    settlementId: expect.any(String),
  });
  expect(before.ended).toMatchObject({ kind: "closure", quantity: "2" });
  expect(await saldo(lot)).toEqual(["82", "0", "82", "82"]);
});

test("F22 CA4 • parcelas que não somam, mês ou litros sozinhos e pedido fora do formato são 400, com 0 títulos", async () => {
  const { sale } = await juneMilk();
  nightOf(settled);
  const top = Number.MAX_SAFE_INTEGER;
  const [ten, twenty] = halves;
  const cases: Record<string, object> = {
    "somam 1.249,99": { installments: [ten, dueOf("2026-07-20", 49999)] },
    "somam 1.250,01": { installments: [ten, dueOf("2026-07-20", 50001)] },
    "somam além do exato": { installments: [dueOf(day, top), dueOf(day, top)] },
    "mês sem litros": { acceptedLitres: undefined },
    "litros sem mês": { referenceMonth: undefined },
    "sem parcela": { installments: [] },
    "121 parcelas": {
      amountCents: 121,
      installments: Array.from({ length: 121 }, () => dueOf(day, 1)),
    },
    "parcela de 0": { installments: [dueOf(day, 125000), dueOf(day, 0)] },
    "parcela com id": { installments: [{ ...ten, id: randomUUID() }, twenty] },
    "valor 0": { amountCents: 0 },
    "valor quebrado": { amountCents: 125000.5 },
    "valor em texto": { amountCents: "125000" },
    "valor além do exato": { amountCents: top + 1 },
    "bônus negativo": { bonusCents: -1 },
    "desconto nulo": { deductionsCents: null },
    "mês 13": { referenceMonth: "2026-13" },
    "mês com dia": { referenceMonth: "2026-06-01" },
    "litros com vírgula": { acceptedLitres: "495,0" },
    "litros em número": { acceptedLitres: 495 },
    "motivo livre": { reason: "Desconto combinado" },
    "o comprador desistiu": { reason: "buyer_withdrew" },
    "dia que não existe": { day: "2026-06-31" },
    "sem dia": { day: undefined },
    "versão 0": { expectedVersion: 0 },
    "sem versão": { expectedVersion: undefined },
    "campo a mais": { receivedCents: 125000 },
  };
  for (const [name, more] of Object.entries(cases)) {
    await refused(() => settle(sale.id, statement(more)), invalidInput, name);
  }
  expect([await count("settlements"), await count("installments")]).toEqual([0, 0]);
});

test("F22 CA4 • leite sem mês e litros ou sem motivo da diferença é INCOMPLETE_DATA, e o mesmo pedido completo vale depois", async () => {
  const { sale } = await juneMilk();
  nightOf(settled);
  const key = randomUUID();
  const lone = { referenceMonth: undefined, acceptedLitres: undefined };
  await refused(() => settle(sale.id, statement(lone), manager, key), incomplete);
  await refused(() => settle(sale.id, statement({ reason: undefined }), manager, key), incomplete);
  done(await settle(sale.id, statement(), manager, key), 201);
  expect(await count("installments")).toBe(2);
});

test("F22 CA4 • mês ou litros que não são os da coleta, e mês no café, são INVALID_STATE", async () => {
  const { sale } = await juneMilk();
  const { id } = await delivered();
  nightOf(settled);
  for (const more of [
    { referenceMonth: "2026-07" },
    { referenceMonth: "2025-06" },
    { acceptedLitres: "500" },
    { acceptedLitres: "494.999" },
    { acceptedLitres: "0" },
  ]) {
    await refused(() => settle(sale.id, statement(more)), invalidState, JSON.stringify(more));
  }
  const milk = { referenceMonth: month, acceptedLitres: "20" };
  await refused(() => settle(id, agreement(1650000, milk)), invalidState);
  done(await settle(sale.id, statement({ acceptedLitres: "495.000" })), 201);
  expect((await read(sale.id)).settlement?.acceptedLitres).toBe("495");
});

test("F22 CA4 • resto a entregar, venda cancelada e dia fora do lugar são recusados, e o último dia certo vale", async () => {
  const { sale: whole } = await twenty();
  const { sale: gone } = await twenty();
  done(await cancel(gone.id), 200);
  const { sale: milk } = await juneMilk();
  const { sale: dropped } = await juneMilk();
  done(await cancel(dropped.id), 200);
  const { sale } = await twenty();
  nightOf(after);
  done(await deliver(sale.id, bags("12", { day: after })), 201);
  done(await deliver(sale.id, bags("8", { expectedVersion: 2, day: tomorrow })), 201);
  const plain = (expectedVersion: number, on: string) =>
    agreement(1650000, { expectedVersion, day: on });
  const cases = [
    ["nada entregue", whole.id, plain(1, after), invalidState],
    ["cancelada", gone.id, plain(2, after), invalidState],
    ["leite solto", dropped.id, statement({ expectedVersion: 2, day: after }), invalidState],
    ["antes da coleta", milk.id, statement({ day: yesterday }), invalidState],
    ["antes da última entrega", sale.id, plain(3, tomorrow), invalidState],
    ["dia que não chegou", sale.id, plain(3, "2026-06-11"), futureDay],
    ["leite em dia que não chegou", milk.id, statement({ day: "2026-06-11" }), futureDay],
  ] as const;
  for (const [name, id, body, expected] of cases) {
    await refused(() => settle(id, body), expected as unknown[], name);
  }
  done(await settle(sale.id, plain(3, after)), 201);
  done(await settle(milk.id, statement({ day })), 201);
});

// Leite retirado em 10/06, com o aceite resolvido, e vendido só em 20/06.
async function lateMilk() {
  const lot = await tank("520");
  nightOf("2026-06-20");
  const originId = await reviewed(litres(lot.id, "500"), after);
  done(await accept(await collectionOf(lot.id, originId)), 200);
  const offerId = await litre({
    validThrough: "2026-06-20",
    bonusCents: 4950,
    discounts: [{ label: "Desconto adicional", charge: { status: "extra", amountCents: 2500 } }],
    paymentSchedule: [due("2026-07-10")],
  });
  const collection = await collectionOf(lot.id, originId);
  return sell(acceptedOf(collection, offerId, { day: "2026-06-20" }));
}

test("F22 CA1 e CA3 • coleta em 10/06 e venda em 20/06: acerto em 12/06 é recusado com 0 títulos, e em 20/06 vale", async () => {
  const { id } = await lateMilk();
  for (const early of ["2026-06-12", "2026-06-19"]) {
    await refused(() => settle(id, statement({ day: early })), invalidState, early);
  }
  expect(await totals()).toEqual([0, 0, 0, 0]);
  done(await settle(id, statement({ day: "2026-06-20" })), 201);
  expect(await totals()).toEqual([125000, 0, 0, 0]);
});

test("F22 CA2 • vencimento e recebimento podem ser anteriores ao dia do acerto", async () => {
  const { id } = await lateMilk();
  const installments = [dueOf("2026-06-05", 75000), dueOf("2026-07-20", 50000)];
  done(await settle(id, statement({ day: "2026-06-20", installments })), 201);
  const [first] = await titlesOf(id);
  expect(first?.dueOn).toBe("2026-06-05");
  done(await receive(first?.id ?? "", payment(75000, "2026-06-12")), 201);
  expect(await totals({ kind: "cash", from: "2026-06-12", to: "2026-06-12" })).toEqual([
    0, 75000, 0, 0,
  ]);
});

test("F22 CA4 • receber acima do que resta, com versão antiga ou em dia que não chegou muda 0 coisas", async () => {
  const { id } = await delivered();
  const parts = [dueOf(day, 75000), dueOf(after, 1575000)];
  done(await settle(id, agreement(1650000, { day, installments: parts })), 201);
  const [first, second] = await titlesOf(id);
  const one = first?.id ?? "";
  await refused(() => receive(one, payment(75001, day)), invalidState);
  await refused(() => receive(one, payment(Number.MAX_SAFE_INTEGER, day)), invalidState);
  await refused(() => receive(one, payment(75000, tomorrow)), futureDay);
  await refused(() => receive(one, payment(75000, day, 2)), stale);
  const { settlementId } = await read(id);
  await refused(() => receive(settlementId ?? "", payment(1, day)), notFound);
  done(await receive(one, payment(1, day)), 201);
  await refused(() => receive(one, payment(75000, day, 2)), invalidState);
  done(await receive(one, payment(74999, day, 2)), 201);
  expect((await titlesOf(id)).map(({ remainingCents }) => remainingCents)).toEqual([0, 1575000]);
  expect(second?.remainingCents).toBe(1575000);
});

test("F22 CA5 e CA9 • o campo não acerta, não recebe e não lê: 403, com pedido certo ou errado, também depois de trocar de perfil", async () => {
  const { sale } = await juneMilk();
  nightOf(settled);
  const key = randomUUID();
  done(await settle(sale.id, statement(), manager, key), 201);
  const before = await read(sale.id);
  const [title] = await titlesOf(sale.id);
  const tab = await otherTab();
  tab.cookies.delete("farm_session");
  await tab.signIn("lia");
  for (const who of [lia, tab]) {
    await refused(() => settle(sale.id, statement(), who, key), forbidden);
    await refused(() => settle(sale.id, {}, who), forbidden);
    await refused(() => receive(title?.id ?? "", payment(75000, settled), who), forbidden);
    await refused(() => receive("1", {}, who), forbidden);
    await refused(() => who.send("GET", `/api/sales/${sale.id}`), forbidden);
    await refused(() => financeAs(who), forbidden);
  }
  const nobody = farm.browser();
  await refused(() => settle(sale.id, statement(), nobody), unauthenticated);
  // O código do segundo fator vale uma vez: a nova entrada espera o próximo.
  vi.setSystemTime(Date.now() + 60_000);
  manager = await otherTab();
  expect(await read(sale.id)).toEqual(before);
});

test("F22 • as recusas seguem a ordem: formato, chave, registro, versão e regra", async () => {
  const { lot, sale } = await twenty();
  const wrong = agreement(1650000, { expectedVersion: 9, day: tomorrow });
  const unsummed = { ...wrong, amountCents: 1 };
  const send = (id: string, body: object, key: string) =>
    manager.command(`/api/sales/${id}/settlements`, body, key);
  await refused(() => send("1", { ...wrong, extra: 1 }, "curta"), invalidInput);
  await refused(() => send("1", unsummed, "curta"), invalidInput);
  await refused(() => send("1", wrong, "curta"), invalidKey);
  for (const id of ["1", randomUUID(), lot.id]) {
    await refused(() => settle(id, wrong), notFound);
  }
  await refused(() => settle(sale.id, wrong), stale);
  await refused(() => settle(sale.id, { ...wrong, expectedVersion: 2 ** 31 }), stale);
  await refused(() => settle(sale.id, { ...wrong, expectedVersion: 1 }), invalidState);
});

test("F22 CA2 • o clique duplo no acerto devolve o mesmo recibo, e a chave não serve a outro pedido", async () => {
  const { id } = await delivered();
  const other = await delivered();
  const key = randomUUID();
  const body = agreement(1650000, { day });
  const answers = await Promise.all([1, 2].map(() => settle(id, body, manager, key)));
  expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 201]);
  const [receipt, again] = answers.map((answer) => answer.json());
  expect(again).toEqual(receipt);
  await refused(() => settle(other.id, body, manager, key), keyConflict);
  await refused(() => settle(id, { ...body, reason: "other" }, manager, key), keyConflict);
  await refused(() => receive(randomUUID(), payment(1, day), manager, key), keyConflict);
  expect([await count("settlements"), await count("installments")]).toEqual([1, 1]);
});

test("F22 • depois do acerto não há outro, nem cancelamento, encerramento ou entrega, também com parte recebida", async () => {
  const { sale } = await juneMilk();
  const { id } = await delivered();
  const ended = await eighteen();
  done(await close(ended.id, { expectedVersion: 2 }), 200);
  nightOf(settled);
  done(await settle(sale.id, statement()), 201);
  done(await settle(id, agreement(1650000)), 201);
  done(await settle(ended.id, agreement(1650000, { expectedVersion: 3 })), 201);
  const [title] = await titlesOf(sale.id);
  done(await receive(title?.id ?? "", payment(1, settled)), 201);
  for (const [target, version, more] of [
    [sale.id, 3, { referenceMonth: month, acceptedLitres: "495", reason: "mismatch" }],
    [id, 3, {}],
    [ended.id, 4, {}],
  ] as const) {
    const now = { expectedVersion: version };
    await refused(() => settle(target, agreement(1650000, { ...more, ...now })), invalidState);
    await refused(() => cancel(target, now), invalidState);
    await refused(() => close(target, now), invalidState);
    await refused(() => deliver(target, bags("1", { ...now, day: settled })), invalidState);
  }
});

test("F22 CA8 • 5 L em discussão ou coleta sem aceite seguram o acerto; resolvido, vale e o aceite não muda mais", async () => {
  const disputed = await tankSale("495");
  const pending = await tankSale();
  nightOf(settled);
  await refused(() => settle(disputed.id, milky(123750)), invalidState);
  await refused(() => settle(disputed.id, milky(125000, { acceptedLitres: "500" })), invalidState);
  await refused(() => settle(pending.id, milky(123750)), incomplete);
  expect(await totals()).toEqual([0, 0, 0, 0]);

  const accepted = done(await accept(disputed.collection), 200);
  done(await settle(disputed.id, milky(123750, { installments: [dueOf(settled, 123750)] })), 201);
  expect(await read(disputed.id)).toMatchObject({
    state: "settled",
    settledCents: 123750,
    settlementDeltaCents: -1250,
  });
  const collection = { ...disputed.collection, version: accepted.version };
  await refused(() => accept(collection, { acceptedLitres: "500" }), invalidState);
  await refused(() => accept(collection, { decision: "dispute" }), invalidState);
  // Contestar antes do acerto volta a segurar: a coleta sem aceite ainda aceita os dois.
  done(await accept(pending.collection, { decision: "dispute" }), 200);
  await refused(() => settle(pending.id, milky(123750)), invalidState);
});

test("F22 • tanque com duas coletas em meses diferentes: os litros são a soma, e vale o mês de qualquer uma", async () => {
  const { lot, sale } = await fiveHundred();
  const link = (expectedSaleVersion: number) => ({ saleId: sale.id, expectedSaleVersion });
  const first = await noted(litres(lot.id, "200"));
  done(await approve(first, { ...link(1), acceptedLitres: "200" }), 200);
  nightOf(settled);
  const second = await noted(litres(lot.id, "300"), "2026-07-01");
  done(await approve(second, link(2)), 200);
  const found = await manager.send("POST", "/api/collections/search", {
    body: { from: "2026-07-01", to: settled },
  });
  const late = only(found.json<Page<Collection>>().items);
  const body = (more: object = {}) =>
    agreement(123750, {
      expectedVersion: 3,
      referenceMonth: "2026-07",
      acceptedLitres: "495",
      reason: "mismatch",
      ...more,
    });
  await refused(() => settle(sale.id, body()), incomplete);
  done(await accept(late, { acceptedLitres: "295" }), 200);
  await refused(() => settle(sale.id, body({ acceptedLitres: "295" })), invalidState);
  await refused(() => settle(sale.id, body({ referenceMonth: "2026-05" })), invalidState);
  await refused(() => settle(sale.id, body({ day: "2026-06-30" })), invalidState);
  done(await settle(sale.id, body({ day: "2026-07-01", referenceMonth: month })), 201);
  expect((await read(sale.id)).settlement).toMatchObject({
    referenceMonth: month,
    acceptedLitres: "495",
  });
});

test("F22 • duas abas acertam a mesma venda: 1 conclui, a outra é 409, e há 1 acerto", async () => {
  const { id } = await delivered();
  const other = await otherTab();
  const [first, second] = await whileHeld(
    holdSale,
    [id],
    () => settle(id, agreement(1650000, { day })),
    () => settle(id, agreement(1600000, { day, reason: "other" }), other),
  );
  done(first as Answer, 201);
  expect(said(second as Answer)).toEqual(stale);
  expect(await count("settlements")).toBe(1);
  expect(await totals()).toEqual([1650000, 0, 0, 0]);
});

test("F22 • acerto e entrega ao mesmo tempo: quem espera enxerga o que o outro gravou", async () => {
  const other = await otherTab();
  const rest = bags("2", { expectedVersion: 2 });
  const body = agreement(1650000, { expectedVersion: 3, day });
  const { id } = await eighteen();
  const [delivery, late] = await whileHeld(
    holdSale,
    [id],
    () => deliver(id, rest),
    () => settle(id, body, other),
  );
  done(delivery as Answer, 201);
  done(late as Answer, 201);
  const again = await eighteen();
  const [early, last] = await whileHeld(
    holdSale,
    [again.id],
    () => settle(again.id, { ...body, expectedVersion: 2 }, other),
    () => deliver(again.id, rest),
  );
  expect(said(early as Answer)).toEqual(invalidState);
  done(last as Answer, 201);
  expect(await count("settlements")).toBe(1);
});

test("F22 • acerto e cancelamento ao mesmo tempo: só um vale", async () => {
  const other = await otherTab();
  for (const settling of [true, false]) {
    const { sale } = await juneMilk();
    const sends = [() => settle(sale.id, statement({ day })), () => cancel(sale.id, {}, other)];
    if (!settling) sends.reverse();
    const [first, second] = await whileHeld(holdSale, [sale.id], ...sends);
    done(first as Answer, settling ? 201 : 200);
    expect(said(second as Answer)).toEqual(stale);
    const { state, settledCents } = await read(sale.id);
    expect([state, settledCents]).toEqual(settling ? ["settled", 125000] : ["cancelled", null]);
  }
});

test("F22 • acerto e correção do aceite ao mesmo tempo: o acerto só vale com os litros já resolvidos", async () => {
  const other = await otherTab();
  const holdCollection = "SELECT FROM collections WHERE id = $1 FOR UPDATE";
  for (const [accepted, resolving] of [
    ["495", true],
    ["480", true],
    ["495", false],
  ] as const) {
    const { id, collection } = await tankSale("495");
    const sends = [
      () => accept(collection, { acceptedLitres: accepted }),
      () => settle(id, milky(123750, { day }), other),
    ];
    if (!resolving) sends.reverse();
    const answers = await whileHeld(holdCollection, [collection.id], ...sends);
    const [acceptance, settling] = resolving ? answers : answers.reverse();
    done(acceptance as Answer, 200);
    if (resolving && accepted === "495") done(settling as Answer, 201);
    else expect(said(settling as Answer)).toEqual(invalidState);
  }
  expect(await count("settlements")).toBe(1);
});

test("F22 • duas parcelas recebidas juntas entram as duas, e a mesma parcela em duas abas entra uma vez", async () => {
  const { sale } = await juneMilk();
  const other = await otherTab();
  done(await settle(sale.id, statement({ day })), 201);
  const [first, second] = await titlesOf(sale.id);
  const [one, two, repeated] = await whileHeld(
    holdSale,
    [sale.id],
    () => receive(first?.id ?? "", payment(75000, day)),
    () => receive(second?.id ?? "", payment(50000, day), other),
    () => receive(first?.id ?? "", payment(75000, day), other),
  );
  done(one as Answer, 201);
  done(two as Answer, 201);
  expect(said(repeated as Answer)).toEqual(stale);
  expect(await totals()).toEqual([0, 125000, 0, 0]);
  expect(await read(sale.id)).toMatchObject({ version: 4, state: "paid" });
});

test("F22 CA4 • falha no meio não deixa acerto nem entrada pela metade, nem gasta a chave", async () => {
  const { sale } = await juneMilk();
  const key = randomUUID();
  const body = statement({ day });
  for (const table of ["settlements", "installments", "sales"]) {
    await failing(table, () =>
      refused(() => settle(sale.id, body, manager, key), unavailable, table),
    );
  }
  expect(await read(sale.id)).toEqual(sale);
  done(await settle(sale.id, body, manager, key), 201);
  const [title] = await titlesOf(sale.id);
  const paying = randomUUID();
  const pay = () => receive(title?.id ?? "", payment(75000, day), manager, paying);
  for (const table of ["sales", "installments", "cash_moves"]) {
    await failing(table, () => refused(pay, unavailable, table));
  }
  done(await pay(), 201);
  expect(await totals()).toEqual([50000, 75000, 0, 0]);
});

test("F22 • R$ 90 trilhões guardam cada centavo, e o acerto que passa do maior inteiro exato na soma é INVALID_STATE", async () => {
  const [big, small] = [await delivered(), await delivered()];
  const top = Number.MAX_SAFE_INTEGER;
  const body = (parts: number[]) =>
    agreement(
      parts.reduce((sum, part) => sum + part, 0),
      { day, reason: "other", installments: parts.map((part) => dueOf(day, part)) },
    );
  done(await settle(big.id, body([top - 1, 1])), 201);
  expect(await read(big.id)).toMatchObject({
    settledCents: top,
    settlementDeltaCents: top - 1650000,
  });
  expect(await totals()).toEqual([top, 0, 0, 0]);
  await refused(() => settle(small.id, body([1])), invalidState);
  const large = (await titlesOf(big.id)).find(({ amountCents }) => amountCents > 1);
  done(await receive(large?.id ?? "", payment(top - 1, day)), 201);
  expect(await totals()).toEqual([1, top - 1, 0, 0]);
  expect(await read(big.id)).toMatchObject({ state: "part_paid", receivedCents: top - 1 });
});

test("F22 • 120 parcelas entram na ordem do pedido, com vencimentos repetidos", async () => {
  const { id } = await delivered();
  const parts = Array.from({ length: 120 }, (_, at) =>
    dueOf(at % 2 ? day : after, at ? 100 : 1650000 - 11900),
  );
  done(await settle(id, agreement(1650000, { day, installments: parts })), 201);
  expect((await read(id)).settlement?.installments).toEqual(parts);
});

test("F22 023 • o banco recusa mudar ou apagar o acerto, mexer nas parcelas dele, segundo acerto e soma errada", async () => {
  const { id } = await delivered();
  done(await settle(id, agreement(1650000, { day, installments: [dueOf(day, 1650000)] })), 201);
  const { sale } = await juneMilk();
  const again = (target: string, cents: number) =>
    `INSERT INTO settlements (sale_id, sale_version, actor_id, day, amount_cents)
     SELECT '${target}', 1, actor_id, day, ${cents} FROM sales LIMIT 1`;
  const part = (origin: string, more = "") =>
    `INSERT INTO installments (settlement_id, position, due_on, amount_cents${more && ", expense_id"})
     SELECT ${origin}, 2, '${day}', 1${more}`;
  const mine = `(SELECT id FROM settlements WHERE sale_id = '${id}')`;
  const denied = "42501";
  for (const [sql, code] of [
    ["UPDATE settlements SET amount_cents = 1", denied],
    ["UPDATE settlements SET id = gen_random_uuid()", denied],
    ["DELETE FROM settlements", denied],
    ["UPDATE installments SET amount_cents = 1", denied],
    ["UPDATE installments SET due_on = due_on + 1", denied],
    ["UPDATE installments SET position = 2", denied],
    ["UPDATE installments SET settlement_id = NULL, expense_id = gen_random_uuid()", denied],
    ["DELETE FROM installments", denied],
    [again(id, 1650000), "23505"],
    [again(sale.id, 126200), "23514"],
    [part(mine), "23514"],
    [part("NULL"), "23514"],
    [part(mine, ", gen_random_uuid()"), "23514"],
    [part("gen_random_uuid()"), "23503"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
  expect([await count("settlements"), await count("installments")]).toEqual([1, 1]);
});

test("F22 023 • desfazer a migração tira o acerto com parcelas e entradas, deixa o gasto pago, e refazer funciona", async () => {
  const expense = await noted({
    kind: "expense",
    category: "Conserto",
    amountCents: 30000,
    activity: "milk",
  });
  const plan = {
    amountCents: 30000,
    category: "Conserto",
    treatment: {
      type: "cost",
      split: { criterion: "Uso", parts: [{ activity: "milk", amountCents: 30000 }] },
    },
    installments: [dueOf(day, 30000)],
  };
  done(await decide(expense, { decision: "approve", expensePlan: plan }), 200);
  const debt = only((await finance()).items.filter(({ kind }) => kind === "payable"));
  done(await receive(debt.id, payment(10000, day)), 201);
  const { sale } = await juneMilk();
  const { id } = await delivered();
  done(await settle(sale.id, statement({ day })), 201);
  done(await settle(id, agreement(1650000, { day })), 201);
  const [title] = await titlesOf(sale.id);
  done(await receive(title?.id ?? "", payment(75000, day)), 201);
  expect(await totals()).toEqual([1700000, 75000, 20000, 10000]);
  const { sales: _sales, settlements: _settlements, ...before } = await snapshot();

  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '023_f22'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    expect((await pool.query("SELECT to_regclass('settlements') AS gone")).rows).toEqual([
      { gone: null },
    ]);
    expect([await count("sales"), await count("installments")]).toEqual([2, 1]);
    // Sem a F22, a parcela volta a exigir o gasto, e a saída volta ao teto dele.
    const loose = `INSERT INTO installments (position, due_on, amount_cents) VALUES (1, '${day}', 1)`;
    await expect(pool.query(loose)).rejects.toMatchObject({ code: "23502" });
    const over = `INSERT INTO cash_moves (installment_id, actor_id, day, amount_cents)
      SELECT installment_id, actor_id, day, 10000000001 FROM cash_moves`;
    await expect(pool.query(over)).rejects.toMatchObject({ code: "23514" });
    await expect(pool.query("DELETE FROM cash_moves")).rejects.toMatchObject({ code: "42501" });
  } finally {
    await run("up");
  }
  const { lots, stock_moves, collections, deliveries, expenses } = await snapshot();
  expect({ lots, stock_moves, collections, deliveries, expenses }).toEqual({
    lots: before.lots,
    stock_moves: before.stock_moves,
    collections: before.collections,
    deliveries: before.deliveries,
    expenses: before.expenses,
  });
  expect(await totals()).toEqual([0, 0, 20000, 10000]);
  expect(await read(sale.id)).toEqual({ ...sale, version: 4 });
  done(await settle(sale.id, statement({ day, expectedVersion: 4 })), 201);
  expect(await totals()).toEqual([125000, 0, 20000, 10000]);
});
