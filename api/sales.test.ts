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
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const expired = refusal(422, "EXPIRED_OFFER");
const futureDay = refusal(422, "FUTURE_DAY");
const beforeOpening = refusal(422, "BEFORE_OPENING");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const unavailable = refusal(503, "UNAVAILABLE");
const day = "2026-06-08";
const yesterday = "2026-06-07";
const tomorrow = "2026-06-09";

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
const [isSale, isLine, isReceipt] = [contract("Sale"), contract("StockLine"), contract("Receipt")];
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
const extra = (amountCents: number) => ({ status: "extra", amountCents });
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
const settling = () =>
  litre({
    bonusCents: 4950,
    discounts: [{ label: "Desconto adicional", charge: extra(2500) }],
    paymentSchedule: [due("2026-07-10")],
  });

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
const cancel = (id: string, body: object = {}, who = manager, key?: string) =>
  who.command(
    `/api/sales/${id}/cancellations`,
    { expectedVersion: 1, reason: "other", ...body },
    key,
  );
async function read(id: string) {
  const answer = await manager.send("GET", `/api/sales/${id}`);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return follows(isSale, answer.json<Sale>());
}
const sell = async (body: object) => read(done(await confirm(body), 201).id);
const june = { from: "2026-06-01", to: "2026-06-30" };
const search = (body: object = {}, who = manager) =>
  who.send("POST", "/api/sales/search", { body: { ...june, ...body } });
async function list(body: object = {}) {
  const answer = await search(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  const page = answer.json<Page<Sale>>();
  for (const sale of page.items) follows(isSale, sale);
  return page;
}
const saldo = async ({ id }: { id: string }) => {
  const { physical, reserved, free, availableToSell } = await lotNow(id);
  return [physical, reserved, free, availableToSell];
};
// Do mais novo para o mais antigo, sem a abertura.
async function history({ id }: { id: string }) {
  const answer = await manager.send("POST", `/api/lots/${id}/history`, { body: june });
  const { items } = answer.json<Page<Schemas["StockLine"]>>();
  return items
    .filter(({ kind }) => kind !== "opening")
    .map((line) => {
      const { originId, kind, direction, quantity, reason, physicalAfter, reservedAfter } = follows(
        isLine,
        line,
      );
      return [originId, line.day, kind, direction, quantity, reason, physicalAfter, reservedAfter];
    });
}

async function collectionsOf(lotId: string) {
  const answer = await manager.send("POST", "/api/collections/search", {
    body: { ...june, lotId },
  });
  return answer.json<Page<Collection>>().items;
}
async function collectionOf(lotId: string) {
  const [collection, ...others] = await collectionsOf(lotId);
  if (!collection || others.length) throw new Error("Era para haver 1 coleta.");
  return collection;
}
// 520 L no tanque, 500 L retirados e conferidos, 20 L livres. Ainda sem aceite.
async function collected(on = day) {
  const { id: lotId } = await tank("520");
  const body = {
    occurredAt: "2026-06-08T18:10:00-03:00",
    day: on,
    operation: { kind: "milk_collection", lotId, quantity: "500", unit: "litre" },
  };
  const { id } = done(await lia.command("/api/entries", body), 201);
  const approval = { expectedVersion: 1, decision: "approve" };
  done(await manager.command(`/api/entries/${id}/reviews`, approval), 200);
  return collectionOf(lotId);
}
async function accept({ id, lotId, version }: Collection, decision = "resolve", litres = "495") {
  const body = { expectedVersion: version, acceptedLitres: litres, decision, reason: "mismatch" };
  done(await manager.command(`/api/collections/${id}/acceptance`, body), 200);
  return collectionOf(lotId);
}
const resolved = async (on = day) => accept(await collected(on));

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
// A linha fica presa até todos os pedidos esperarem. Só então eles seguem, um atrás do outro.
async function whileHeld(sql: string, values: unknown[], ...sends: (() => Promise<Answer>)[]) {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(sql, values);
    const answers = Promise.all(sends.map((send) => send()));
    await vi.waitFor(async () => {
      const { rows } = await holder.query<{ waiting: number }>(
        "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
      );
      expect(rows[0]?.waiting).toBe(sends.length);
    });
    await holder.query("COMMIT");
    return await answers;
  } finally {
    // Se já terminou, o banco só avisa.
    await holder.query("ROLLBACK");
    holder.release();
  }
}
// A segunda aba com entrada própria: na mesma sessão, os pedidos já se segurariam no acesso.
async function otherTab() {
  const tab = farm.signedIn("gestao").browser;
  tab.cookies.delete("farm_session");
  await tab.signIn("gestao");
  return tab;
}
const byStatus = (answers: Answer[]) => answers.map(said).sort(([a], [b]) => Number(a) - Number(b));

test("F20 CA1 • 20 de 100 sacas a R$ 825 em 08/06: R$ 16.500, 20 reservadas, 80 livres, 0 entregues e R$ 0", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const body = bagsOf(lot, "20", offerId);
  const receipt = done(await confirm(body), 201);
  expect(receipt.version).toBe(1);
  const sale = await read(receipt.id);
  const original = {
    offerId,
    status: "estimate",
    pricedQuantity: "20",
    unit: "bag60kg",
    grossCents: 1650000,
    bonusCents: 0,
    freightCents: 0,
    commissionCents: 0,
    discountCents: 0,
    netCents: 1650000,
    expected: [{ dueOn: "2026-06-10", amountCents: 1650000 }],
    missing: [],
  };
  expect(sale).toEqual({
    id: receipt.id,
    version: 1,
    day,
    subject: body.subject,
    offer: {
      id: offerId,
      data: expect.objectContaining({ buyerAlias: "Comprador fictício", quotedOn: day }),
      state: "valid",
      consultedAt: expect.stringMatching(/Z$/),
    },
    original,
    state: "reserved",
    reservedRemaining: "20",
    delivered: "0",
    settledCents: null,
    receivedCents: 0,
    settlement: null,
    settlementDeltaCents: null,
    deliveredCarcassKg: null,
    settlementId: null,
    ended: null,
  });
  expect(await saldo(lot)).toEqual(["100", "20", "80", "80"]);
  expect((await lotNow(lot.id)).version).toBe(lot.version + 1);
  expect(await history(lot)).toEqual([
    [sale.id, day, "reservation", "hold", "20", null, "100", "20"],
  ]);

  // Outra cotação e outro dia não mudam os termos. A oferta segue no estado da confirmação.
  await addOffer(price("coffee", "bag60kg", 99900));
  vi.setSystemTime("2026-07-20T12:00:00Z");
  expect(await read(sale.id)).toEqual(sale);
  expect((await list()).items).toEqual([sale]);
});

test("F20 CA1 • os termos não se alteram nem se apagam no banco, e só o fim da venda se escreve", async () => {
  const lot = await addLot("100");
  const { id } = await sell(bagsOf(lot, "20", await addOffer()));
  const collection = await resolved();
  await sell(acceptedOf(collection, await settling()));
  const end = (kind: string, quantity: number) =>
    `UPDATE sales SET ended_kind = '${kind}', ended_quantity = ${quantity}, ended_reason = 'other',
       ended_by = actor_id, ended_at = now() WHERE id = '${id}'`;
  const copied = `SELECT gen_random_uuid(), actor_id, day, lot_id, collection_id, offer_id, subject, original`;
  const into =
    "INSERT INTO sales (id, actor_id, day, lot_id, collection_id, offer_id, subject, original, quantity)";
  const line = (kind: string, direction: string, reason: string) =>
    `INSERT INTO stock_moves (lot_id, origin_id, actor_id, day, kind, direction, quantity, reason, reserved_after)
       SELECT lot_id, id, actor_id, day, '${kind}', '${direction}', 1, '${reason}', 0
       FROM sales WHERE id = '${id}'`;
  for (const [sql, code] of [
    ["UPDATE sales SET original = '{}'", "42501"],
    ["UPDATE sales SET subject = '{}'", "42501"],
    ["UPDATE sales SET offer_id = gen_random_uuid()", "42501"],
    ["UPDATE sales SET day = '2026-06-01'", "42501"],
    ["UPDATE sales SET quantity = 1", "42501"],
    ["DELETE FROM sales", "42501"],
    ["UPDATE sales SET ended_kind = 'cancellation'", "23514"],
    [end("cancellation", 19), "23514"],
    [end("closure", 0), "23514"],
    [end("closure", 21), "23514"],
    // Uma venda ativa por coleta, também no banco, e só a do leite aceito não reserva.
    [`${into} ${copied}, 0 FROM sales WHERE collection_id IS NOT NULL`, "23505"],
    [`${into} ${copied}, 1 FROM sales WHERE collection_id IS NOT NULL`, "23514"],
    [`${into} ${copied}, 0 FROM sales WHERE collection_id IS NULL`, "23514"],
    // "O comprador desistiu" só cabe na liberação.
    [line("adjustment", "out", "buyer_withdrew"), "23514"],
    [line("release", "release", "inventado"), "23514"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
});

test("F20 CA2 • duas abas pedem as mesmas 80 sacas: 1 venda, 0 livres e conflito na outra", async () => {
  const lot = await addLot("80");
  const offerId = await addOffer();
  const other = await otherTab();
  const body = bagsOf(lot, "80", offerId);
  const answers = await whileHeld(
    "SELECT FROM lots WHERE id = $1 FOR UPDATE",
    [lot.id],
    () => confirm(body),
    () => confirm(body, other),
  );
  expect(byStatus(answers)).toEqual([[201, expect.any(Object)], stale]);
  expect((await list()).items).toHaveLength(1);
  expect(await saldo(lot)).toEqual(["80", "80", "0", "0"]);
  expect(await history(lot)).toHaveLength(1);
});

test("F20 CA2 • mesmo quando as duas cabem, a segunda aba revê o saldo antes de vender", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const other = await otherTab();
  const answers = await whileHeld(
    "SELECT FROM lots WHERE id = $1 FOR UPDATE",
    [lot.id],
    () => confirm(bagsOf(lot, "20", offerId)),
    () => confirm(bagsOf(lot, "30", offerId), other),
  );
  expect(byStatus(answers)).toEqual([[201, expect.any(Object)], stale]);
  expect((await list()).items).toHaveLength(1);
  // Relido o lote, a outra entra.
  done(await confirm(bagsOf(await lotNow(lot.id), "30", offerId), other), 201);
  expect((await list()).items).toHaveLength(2);
});

test("F20 CA2 • resposta perdida e clique duplo recuperam a mesma venda, e outra intenção com a chave é conflito", async () => {
  const lot = await addLot("80");
  const offerId = await addOffer();
  const [key, other] = [randomUUID(), await otherTab()];
  const body = bagsOf(lot, "80", offerId);
  const answers = await whileHeld(
    "SELECT FROM lots WHERE id = $1 FOR UPDATE",
    [lot.id],
    () => confirm(body, manager, key),
    () => confirm(body, other, key),
  );
  expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 201]);
  expect(answers[1]?.json()).toEqual(answers[0]?.json());
  const before = await snapshot();
  // Os campos em outra ordem são a mesma intenção.
  const again = await confirm(Object.fromEntries(Object.entries(body).reverse()), manager, key);
  expect(said(again)).toEqual([200, answers[0]?.json()]);
  expect(await snapshot()).toEqual(before);
  await refused(() => confirm(bagsOf(lot, "79", offerId), manager, key), keyConflict);
  await refused(() => confirm(body), stale);

  // O cancelamento repetido também não libera duas vezes.
  const { id } = done(answers[0] as Answer, answers[0]?.statusCode ?? 0);
  const cancelKey = randomUUID();
  const receipt = done(await cancel(id, {}, manager, cancelKey), 200);
  expect(receipt).toMatchObject({ id, version: 2 });
  const after = await snapshot();
  expect(done(await cancel(id, {}, manager, cancelKey), 200)).toEqual(receipt);
  expect(done(await confirm(body, manager, key), 200)).toEqual(answers[0]?.json());
  expect(await snapshot()).toEqual(after);
  await refused(() => cancel(id, { reason: "buyer_withdrew" }, manager, cancelKey), keyConflict);
});

test("F20 CA3 e CA8 • preço, quantidade, saldo, prazo ou líquido diferente: 0 vendas e 0 reservas", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const right = bagsOf(lot, "20", offerId);
  const key = randomUUID();
  const other = await addOffer(price("coffee", "bag60kg", 82501));
  const reference = done(
    await manager.command("/api/quotes", {
      kind: "reference",
      source: "Fonte fictícia",
      market,
      quotedOn: day,
      validThrough: day,
      category: "Conilon",
      quality: "Tipo A",
      conditions: "Exemplo de teste",
      ...price("coffee", "bag60kg", 82500),
    }),
    201,
  ).id;
  const changed = (more: object) => ({ ...right, ...more });
  const parts = (...values: [string, number][]) => ({
    expectedPayments: values.map(([dueOn, amountCents]) => ({ dueOn, amountCents })),
  });
  const cases: [string, object, unknown[]][] = [
    ["preço de outra oferta", changed({ candidate: { offerId: other } }), invalidState],
    ["quantidade", changed({ subject: coffee(lot, "21") }), invalidState],
    ["1 centavo a mais", changed(agreed(1650001)), invalidState],
    ["1 centavo a menos", changed(agreed(1649999)), invalidState],
    ["um dia depois", changed(agreed(1650000, "2026-06-11")), invalidState],
    [
      "em duas vezes",
      changed(parts(["2026-06-10", 650000], ["2026-06-10", 1000000])),
      invalidState,
    ],
    ["parcela que não soma", changed(parts(["2026-06-10", 1649999])), invalidInput],
    ["saldo", bagsOf(lot, "101", offerId), insufficient],
    ["versão", changed({ subject: { ...right.subject, lotVersion: 2 } }), stale],
    ["referência", changed({ candidate: { offerId: reference } }), invalidState],
    ["oferta que não existe", changed({ candidate: { offerId: randomUUID() } }), invalidState],
    [
      "lote que não existe",
      changed({ subject: { ...right.subject, lotId: randomUUID() } }),
      invalidState,
    ],
    ["rendimento no café", changed({ candidate: { offerId, yieldBps: 5200 } }), invalidInput],
  ];
  for (const [name, body, expected] of cases) {
    await refused(() => confirm(body, manager, key), expected, name);
  }
  // A mesma chave ainda serve.
  done(await confirm(right, manager, key), 201);
});

test("F20 CA3 • hipótese, conta incompleta e líquido que não é positivo não viram venda", async () => {
  const lot = await addLot("100");
  const cases: [string, object, unknown[]][] = [
    ["vencida", { quotedOn: yesterday, validThrough: yesterday }, expired],
    ["sem validade", { validThrough: null }, expired],
    ["de amanhã", { quotedOn: tomorrow, validThrough: tomorrow }, expired],
    ["frete sem valor", { freight: { status: "unknown" } }, incomplete],
    ["comissão sem valor", { commission: { status: "unknown" } }, incomplete],
    ["bônus sem valor", { bonusCents: null }, incomplete],
    ["outra praça", { market: "Outra praça" }, incomplete],
    ["outra qualidade", { quality: "Tipo B" }, incomplete],
    // A validade é conferida antes da lacuna.
    ["vencida e sem frete", { validThrough: null, freight: { status: "unknown" } }, expired],
    ["líquido zero", { freight: extra(1650000) }, invalidState],
    ["líquido negativo", { freight: extra(1650001) }, invalidState],
  ];
  for (const [name, more, expected] of cases) {
    const offerId = await addOffer(more);
    await refused(() => confirm(bagsOf(lot, "20", offerId)), expected, name);
  }
  const offerId = await addOffer();
  const closed = await addLot(null);
  await refused(() => confirm(bagsOf(closed, "20", offerId)), incomplete, "sem abertura");
  const harvest = await addLot("100", { ...conilon, unit: "kgHarvest" });
  await refused(() => confirm(bagsOf(harvest, "20", offerId)), incomplete, "kg colhido");
  const unknown = await herd("8", { eligibleHeads: null });
  const beef = await arroba();
  await refused(() => confirm(headsOf(unknown, 3, beef, 1591200)), incomplete, "sem elegíveis");
});

test("F20 CA3 • quando há mais de um motivo, vale o primeiro da ordem combinada", async () => {
  const lot = await addLot("100");
  const old = await addOffer({ validThrough: null });
  const open = await addOffer({ freight: { status: "unknown" } });
  const good = await addOffer();
  const wrong = { ...agreed(1), day: "2026-05-31" };
  const cases: [string, object, unknown[]][] = [
    [
      "formato antes de tudo",
      { ...bagsOf(lot, "101", old), expectedPayments: agreed(1).expectedPayments },
      invalidInput,
    ],
    ["registro antes da versão", bagsOf({ ...lot, version: 9 }, "101", randomUUID()), invalidState],
    ["versão antes do saldo", bagsOf({ ...lot, version: 9 }, "101", old), stale],
    ["saldo antes da validade", bagsOf(lot, "101", old, wrong), insufficient],
    ["validade antes do líquido", bagsOf(lot, "20", old, wrong), expired],
    ["conta incompleta antes do líquido", bagsOf(lot, "20", open, wrong), incomplete],
    ["líquido antes do dia", bagsOf(lot, "20", good, wrong), invalidState],
  ];
  for (const [name, body, expected] of cases) await refused(() => confirm(body), expected, name);
});

test("F20 CA3 e CA8 • o dia da venda vai do saldo inicial até hoje, e a validade é a de hoje na fazenda", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer({ quotedOn: "2026-06-01" });
  const on = (date: string) => bagsOf(lot, "20", offerId, { day: date });
  await refused(() => confirm(on(tomorrow)), futureDay);
  await refused(() => confirm(on("9999-12-31")), futureDay);
  await refused(() => confirm(on("2026-05-31")), beforeOpening);
  // Um instante depois já é 09/06 na fazenda. O dia escrito no pedido não faz a oferta voltar a valer.
  vi.setSystemTime("2026-06-09T03:00:00.000Z");
  for (const date of [yesterday, day, tomorrow]) {
    await refused(() => confirm(on(date)), expired, date);
  }
  vi.setSystemTime("2026-06-09T02:59:59.999Z");
  for (const date of ["2026-06-01", yesterday, day]) {
    const current = { ...on(date), subject: coffee(await lotNow(lot.id), "20") };
    expect((await sell(current)).day).toBe(date);
  }
  const weighed = { basis: "average", kg: "450", weighedOn: tomorrow };
  const cattle = headsOf(await herd(), 3, await arroba(), 1591200);
  const later = { ...cattle, subject: { ...cattle.subject, weight: weighed } };
  await refused(() => confirm(later), futureDay);
});

test("F20 CA3 • em 3 parcelas, valem as da simulação, centavo por centavo", async () => {
  const lot = await addLot("100");
  const paymentSchedule = [
    due("2026-06-10", 3333),
    due("2026-07-10", 3333),
    due("2026-08-10", 3334),
  ];
  const offerId = await addOffer({ ...price("coffee", "bag60kg", 101), paymentSchedule });
  const { subject } = bagsOf(lot, "1", offerId);
  const simulated = await manager.send("POST", "/api/comparisons", {
    body: { subject, offers: [{ offerId }], asOf: day },
  });
  const expected = simulated.json<Schemas["ComparisonResult"]>().alternatives[0]?.expected ?? [];
  expect(expected.map(({ amountCents }) => amountCents)).toEqual([34, 33, 34]);
  const body = { subject, candidate: { offerId }, agreedNetCents: 101, day };
  await refused(() => confirm({ ...body, expectedPayments: expected.toReversed() }), invalidState);
  expect((await sell({ ...body, expectedPayments: expected })).original.expected).toEqual(expected);
});

test("F20 CA4 • 3 de 8 novilhas por arroba deixam 5 elegíveis, e 5 de 20 L do tanque deixam 15", async () => {
  const cattle = await herd();
  // 3 × 450 kg × 52% ÷ 15 = 46,8 arrobas, a R$ 340.
  const beef = await sell(headsOf(cattle, 3, await arroba(), 1591200));
  expect(beef.original).toMatchObject({ pricedQuantity: "46.8", unit: "arroba" });
  expect([beef.state, beef.reservedRemaining]).toEqual(["reserved", "3"]);
  expect(await saldo(cattle)).toEqual(["8", "3", "5", "5"]);
  const current = await lotNow(cattle.id);
  const six = headsOf(current, 6, await arroba(), 3182400);
  await refused(() => confirm(six), insufficient);

  const milk = await tank();
  const sale = await sell(milkOf(milk, "5", await litre()));
  expect([sale.state, sale.reservedRemaining, sale.original.netCents]).toEqual([
    "reserved",
    "5",
    1250,
  ]);
  expect(await saldo(milk)).toEqual(["20", "5", "15", "15"]);
  const cents = await sell({
    ...milkOf(await lotNow(milk.id), "0.004", await litre()),
    ...agreed(1),
  });
  expect(cents.reservedRemaining).toBe("0.004");
  expect(await saldo(milk)).toEqual(["20", "5.004", "14.996", "14.996"]);
});

test("F20 CA4 • os 495 L aceitos nascem entregues, com 0 reserva, 0 baixa e a coleta ligada", async () => {
  const collection = await resolved();
  const lot = await lotNow(collection.lotId);
  const lines = await history(lot);
  const sale = await sell(acceptedOf(collection, await settling()));
  expect(sale).toMatchObject({
    state: "delivered",
    reservedRemaining: "0",
    delivered: "0",
    settledCents: null,
    receivedCents: 0,
    ended: null,
    original: {
      pricedQuantity: "495",
      grossCents: 123750,
      netCents: 126200,
      referenceMonth: "2026-06",
      expected: [{ dueOn: "2026-07-10", amountCents: 126200 }],
    },
  });
  expect(await lotNow(lot.id)).toEqual({ ...lot, asOf: expect.any(String) });
  expect(await saldo(lot)).toEqual(["20", "0", "20", "20"]);
  expect(await history(lot)).toEqual(lines);
  const linked = await collectionOf(lot.id);
  expect(linked).toEqual({ ...collection, version: collection.version + 1, saleId: sale.id });
  // O histórico da coleta é o do aceite, que não mudou.
  const story = await manager.send("POST", `/api/collections/${linked.id}/history`, { body: {} });
  expect(story.json<Page<{ version: number }>>().items.map(({ version }) => version)).toEqual([
    2, 1,
  ]);
  expect((await list({ lotId: lot.id })).items).toEqual([sale]);
});

test("F20 CA4 • coleta sem aceite, em discussão, já vendida ou de dia posterior não vira venda", async () => {
  const offerId = await settling();
  const pending = await collected();
  await refused(() => confirm(acceptedOf(pending, offerId)), incomplete);
  const disputed = await accept(pending, "dispute");
  await refused(() => confirm(acceptedOf(disputed, offerId)), invalidState);
  const ready = await accept(disputed);
  await refused(() => confirm(acceptedOf(disputed, offerId)), stale);
  await refused(() => confirm(acceptedOf(ready, offerId, { day: yesterday })), invalidState);
  await refused(() => confirm(acceptedOf(ready, offerId, { day: tomorrow })), futureDay);
  await sell(acceptedOf(ready, offerId));
  await refused(() => confirm(acceptedOf(ready, offerId)), stale);
  const linked = await collectionOf(ready.lotId);
  await refused(() => confirm(acceptedOf(linked, offerId)), invalidState);
  await refused(() => confirm(acceptedOf({ id: randomUUID(), version: 1 }, offerId)), invalidState);
  // A coleta de ontem pode ser vendida ontem ou hoje.
  const early = await resolved(yesterday);
  expect((await sell(acceptedOf(early, offerId, { day: yesterday }))).day).toBe(yesterday);

  const nothing = await accept(await collected(), "resolve", "0");
  const zero = await litre({ paymentSchedule: [due("2026-07-10")] });
  await refused(() => confirm(acceptedOf(nothing, zero)), invalidState);
});

test("F20 CA4 • a retirada cuja coleta foi vendida não se corrige nem vira repetida", async () => {
  const collection = await resolved();
  const sale = await sell(acceptedOf(collection, await settling()));
  const { lotId, originId } = collection;
  const review = (body: object) =>
    manager.command(`/api/entries/${originId}/reviews`, { expectedVersion: 2, ...body });
  const operation = { kind: "milk_collection", lotId, quantity: "400", unit: "litre" };
  const correction = { decision: "correct", day, reason: "wrong_quantity", operation };
  const twin = await collected();
  await refused(() => review(correction), invalidState);
  await refused(() => review({ decision: "duplicate", originalId: twin.originId }), invalidState);
  done(await cancel(sale.id), 200);
  await refused(() => review(correction), invalidState);
});

test("F20 CA5 • desfeita com motivo, a reserva de 20 volta para 100 livres e o compromisso fica no histórico", async () => {
  const lot = await addLot("100");
  const sale = await sell(bagsOf(lot, "20", await addOffer(), { day: yesterday }));
  const held = await lotNow(lot.id);
  const receipt = done(await cancel(sale.id, { reason: "buyer_withdrew" }), 200);
  expect(receipt).toEqual({ id: sale.id, version: 2, receivedAt: expect.any(String) });
  const cancelled = await read(sale.id);
  expect(cancelled).toEqual({
    ...sale,
    version: 2,
    state: "cancelled",
    reservedRemaining: "0",
    ended: {
      kind: "cancellation",
      quantity: "20",
      reason: "buyer_withdrew",
      actor: farm.signedIn("gestao").session.person,
      at: receipt.receivedAt,
    },
  });
  expect((await list()).items).toEqual([cancelled]);
  expect(await saldo(lot)).toEqual(["100", "0", "100", "100"]);
  expect((await lotNow(lot.id)).version).toBe(held.version + 1);
  // A liberação é de hoje, e não do dia da venda.
  expect(await history(lot)).toEqual([
    [sale.id, day, "release", "release", "20", "buyer_withdrew", "100", "0"],
    [sale.id, yesterday, "reservation", "hold", "20", null, "100", "20"],
  ]);
  await refused(() => cancel(sale.id), stale);
  await refused(() => cancel(sale.id, { expectedVersion: 2 }), invalidState);
  // As 100 livres podem ser vendidas de novo.
  await sell(bagsOf(await lotNow(lot.id), "100", await addOffer()));
});

test("F20 CA5 • gado e leite do tanque também voltam inteiros, e cada motivo da lista serve", async () => {
  const cattle = await herd();
  const milk = await tank();
  const beef = await sell(headsOf(cattle, 3, await arroba(), 1591200));
  const litres = await sell(milkOf(milk, "5", await litre()));
  done(await cancel(beef.id), 200);
  done(await cancel(litres.id), 200);
  expect(await saldo(cattle)).toEqual(["8", "0", "8", "8"]);
  expect(await saldo(milk)).toEqual(["20", "0", "20", "20"]);

  const lot = await addLot("100");
  const offerId = await addOffer();
  for (const reason of [
    ...["wrong_unit", "wrong_quantity", "wrong_date", "wrong_destination", "wrong_value"],
    ...["wrong_text", "missing_data", "duplicate", "mismatch", "privacy", "other"],
  ]) {
    const { id } = await sell(bagsOf(await lotNow(lot.id), "1", offerId));
    done(await cancel(id, { reason }), 200);
    expect((await read(id)).ended?.reason).toBe(reason);
    expect((await history(lot))[0]?.[5]).toBe(reason);
  }
});

test("F20 CA5 • sem motivo, com campo a mais, versão antiga ou venda que não existe: nada muda", async () => {
  const lot = await addLot("100");
  const { id } = await sell(bagsOf(lot, "20", await addOffer()));
  const url = `/api/sales/${id}/cancellations`;
  for (const body of [
    {},
    { expectedVersion: 1 },
    { reason: "other" },
    { expectedVersion: 1, reason: null },
    { expectedVersion: 1, reason: "Desistiu" },
    { expectedVersion: 0, reason: "other" },
    { expectedVersion: "1", reason: "other" },
    { expectedVersion: 1, reason: "other", quantity: "20" },
    { expectedVersion: 1, reason: "other", day },
  ]) {
    await refused(() => manager.command(url, body), invalidInput, JSON.stringify(body));
  }
  await refused(
    () => manager.command(url, { expectedVersion: 1, reason: "other" }, "x"),
    invalidKey,
  );
  await refused(() => cancel(id, { expectedVersion: 2 }), stale);
  await refused(() => cancel(id, { expectedVersion: Number.MAX_SAFE_INTEGER }), stale);
  for (const missing of [randomUUID(), "x"]) {
    await refused(() => cancel(missing), notFound, missing);
    await refused(() => manager.send("GET", `/api/sales/${missing}`), notFound, missing);
  }
});

test("F20 CA5 • “O comprador desistiu” em qualquer outra ação é 400 com 0 mudanças", async () => {
  const reason = "buyer_withdrew";
  const cattle = await herd();
  const collection = await collected();
  const operation = {
    kind: "milk_collection",
    lotId: collection.lotId,
    quantity: "5",
    unit: "litre",
  };
  const entry = { occurredAt: "2026-06-08T18:10:00-03:00", day, operation };
  const { id } = done(await lia.command("/api/entries", entry), 201);
  const act = (url: string, body: object, who = manager) =>
    refused(() => who.command(url, { expectedVersion: 1, reason, ...body }), invalidInput, url);
  await act(`/api/entries/${id}/reviews`, { decision: "return" });
  await act(`/api/entries/${id}/reviews`, { decision: "approve" });
  await act(`/api/entries/${id}/reviews`, { decision: "correct", day, operation });
  await act(`/api/entries/${id}/resubmissions`, { day, operation }, lia);
  await act(`/api/lots/${cattle.id}/moves`, { kind: "eligible", day, eligibleHeads: 7 });
  await act(`/api/collections/${collection.id}/acceptance`, {
    acceptedLitres: "495",
    decision: "resolve",
  });
});

test("F20 CA5 • cancelar a venda do leite retirado não mexe no tanque, e a coleta aceita outra venda", async () => {
  const collection = await resolved();
  const lot = await lotNow(collection.lotId);
  const lines = await history(lot);
  const offerId = await settling();
  const first = await sell(acceptedOf(collection, offerId));
  done(await cancel(first.id, { reason: "buyer_withdrew" }), 200);
  const cancelled = await read(first.id);
  expect(cancelled).toMatchObject({ version: 2, state: "cancelled", reservedRemaining: "0" });
  expect(cancelled.ended).toMatchObject({ kind: "cancellation", quantity: "0" });
  expect(await lotNow(lot.id)).toEqual({ ...lot, asOf: expect.any(String) });
  expect(await history(lot)).toEqual(lines);
  const loose = await collectionOf(lot.id);
  expect(loose).toEqual({ ...collection, version: collection.version + 2 });

  await refused(() => confirm(acceptedOf(collection, offerId)), stale);
  const second = await sell(acceptedOf(loose, offerId));
  expect((await collectionOf(lot.id)).saleId).toBe(second.id);
  expect((await list()).items).toEqual([second, cancelled]);
});

test("F20 CA5 • cancelar em duas abas libera 20 uma vez só", async () => {
  const lot = await addLot("100");
  const { id } = await sell(bagsOf(lot, "20", await addOffer()));
  const other = await otherTab();
  const answers = await whileHeld(
    "SELECT FROM sales WHERE id = $1 FOR UPDATE",
    [id],
    () => cancel(id),
    () => cancel(id, {}, other),
  );
  expect(byStatus(answers)).toEqual([[200, expect.any(Object)], stale]);
  expect(await saldo(lot)).toEqual(["100", "0", "100", "100"]);
  expect(await history(lot)).toHaveLength(2);
});

test("F20 CA5 • a venda não conta como movimento do dia: a gestão ainda confere o café sem movimento", async () => {
  const lot = await addLot("100");
  const { id } = await sell(bagsOf(lot, "20", await addOffer()));
  done(await cancel(id), 200);
  const check = (outcome: string) =>
    manager.command("/api/days/checks", {
      day,
      expectedVersion: 1,
      action: { type: "check_activity", activity: "coffee", outcome },
    });
  await refused(() => check("movement"), invalidState);
  done(await check("no_activity"), 200);
});

test("F20 CA6 e CA9 • o campo recebe 403 nas 4 rotas, com venda que existe ou não, e a reserva fica em 20", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const { id } = await sell(bagsOf(lot, "20", offerId));
  const body = bagsOf(await lotNow(lot.id), "20", offerId);
  const visitor = farm.browser();
  for (const [who, expected] of [
    [lia, forbidden],
    [farm.signedIn("beto").browser, forbidden],
    [visitor, unauthenticated],
  ] as const) {
    await refused(() => confirm(body, who), expected);
    await refused(() => confirm({}, who), expected);
    await refused(() => search({}, who), expected);
    for (const target of [id, randomUUID(), "x"]) {
      await refused(() => who.send("GET", `/api/sales/${target}`), expected, target);
      await refused(() => cancel(target, {}, who), expected, target);
    }
  }
  expect(await saldo(lot)).toEqual(["100", "20", "80", "80"]);
});

test("F20 CA9 • quem perdeu a função e repete a chave recebe 0 recibos", async () => {
  const lot = await addLot("100");
  const key = randomUUID();
  const body = bagsOf(lot, "20", await addOffer());
  const { id } = done(await confirm(body, manager, key), 201);
  const role = (name: string) =>
    pool.query("UPDATE users SET role = $1 WHERE identifier = 'gestao'", [name]);
  try {
    // A troca de função chega enquanto o pedido, já admitido, espera para gravar.
    const before = await snapshot();
    for (const send of [
      () => confirm(body, manager, key),
      () => confirm({ ...body, subject: { ...body.subject, lotVersion: 2 } }),
      () => cancel(id),
    ]) {
      await role("manager");
      const [answer] = await whileHeld(
        "UPDATE users SET role = 'field' WHERE identifier = 'gestao'",
        [],
        send,
      );
      expect(said(answer as Answer)).toEqual(forbidden);
    }
    expect(await snapshot()).toEqual(before);
    await refused(() => confirm(body, manager, key), forbidden);
    await refused(() => cancel(id), forbidden);
  } finally {
    await role("manager");
  }
});

test("F20 CA10 • a mesma coleta em 2 abas com chaves distintas: 1 compromisso, 0 reservas e 20 L no tanque", async () => {
  const collection = await resolved();
  const offerId = await settling();
  const other = await otherTab();
  const lot = await lotNow(collection.lotId);
  const body = acceptedOf(collection, offerId);
  const answers = await whileHeld(
    "SELECT FROM collections WHERE id = $1 FOR UPDATE",
    [collection.id],
    () => confirm(body),
    () => confirm(body, other),
  );
  expect(byStatus(answers)).toEqual([[201, expect.any(Object)], stale]);
  expect((await list()).items).toHaveLength(1);
  expect(await collectionsOf(lot.id)).toHaveLength(1);
  expect(await lotNow(lot.id)).toEqual({ ...lot, asOf: expect.any(String) });
  expect(await saldo(lot)).toEqual(["20", "0", "20", "20"]);
});

test("F20 CA6 • falha no meio não deixa venda, reserva nem recibo, e a mesma chave funciona depois", async () => {
  const lot = await addLot("100");
  const collection = await resolved();
  const [bags, litres] = [
    bagsOf(lot, "20", await addOffer()),
    acceptedOf(collection, await settling()),
  ];
  const keys = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;
  for (const table of ["commands", "sales", "lots", "stock_moves"]) {
    await failing(table, () => refused(() => confirm(bags, manager, keys[0]), unavailable, table));
  }
  for (const table of ["sales", "collections"]) {
    await failing(table, () =>
      refused(() => confirm(litres, manager, keys[1]), unavailable, table),
    );
  }
  const first = done(await confirm(bags, manager, keys[0]), 201);
  const second = done(await confirm(litres, manager, keys[1]), 201);
  for (const table of ["commands", "sales", "lots", "stock_moves"]) {
    await failing(table, () =>
      refused(() => cancel(first.id, {}, manager, keys[2]), unavailable, table),
    );
  }
  for (const table of ["sales", "collections"]) {
    await failing(table, () =>
      refused(() => cancel(second.id, {}, manager, keys[3]), unavailable, table),
    );
  }
  done(await cancel(first.id, {}, manager, keys[2]), 200);
  done(await cancel(second.id, {}, manager, keys[3]), 200);
  expect(await saldo(lot)).toEqual(["100", "0", "100", "100"]);
});

test("F20 CA5 • a lista vai da mais nova à mais antiga, em páginas, por período e por lote", async () => {
  expect(await list()).toEqual({ items: [], nextCursor: null });
  const [lot, other] = [await addLot("100"), await addLot("100")];
  const offerId = await addOffer();
  const add = async (target: Lot, on: string) =>
    (await sell(bagsOf(await lotNow(target.id), "1", offerId, { day: on }))).id;
  const [a, b, c, d] = [
    await add(lot, day),
    await add(other, yesterday),
    await add(lot, yesterday),
    await add(lot, day),
  ];
  const ids = ({ items }: Page<Sale>) => items.map(({ id }) => id);
  expect(ids(await list())).toEqual([d, a, c, b]);
  expect(ids(await list({ lotId: other.id }))).toEqual([b]);
  expect(ids(await list({ lotId: randomUUID() }))).toEqual([]);
  expect(ids(await list({ from: yesterday, to: yesterday }))).toEqual([c, b]);
  const pages: string[][] = [];
  let cursor: string | null = null;
  do {
    const page: Page<Sale> = await list({ limit: 1, ...(cursor && { cursor }) });
    pages.push(ids(page));
    cursor = page.nextCursor;
  } while (cursor);
  expect(pages).toEqual([[d], [a], [c], [b]]);

  const { nextCursor } = await list({ limit: 1 });
  for (const body of [
    { cursor: nextCursor, lotId: lot.id },
    { cursor: nextCursor, to: day },
    { cursor: "x" },
    { from: day, to: yesterday },
    { from: "2026-02-30" },
    { limit: 0 },
    { limit: 51 },
    { lotId: "x" },
    { state: "reserved" },
  ]) {
    await refused(() => search(body), invalidInput, JSON.stringify(body));
  }
  await refused(() => search({ cursor: nextCursor }, lia), forbidden);
});

test("F20 CA3 • pedido fora do formato é 400, e a chave é obrigatória", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const right = bagsOf(lot, "20", offerId);
  const payments = (item: object) => ({
    expectedPayments: [{ ...right.expectedPayments[0], ...item }],
  });
  const { day: _, ...undated } = right;
  const over = agreed(1).expectedPayments;
  for (const body of [
    undated,
    { ...right, agreedNetCents: 0, expectedPayments: over },
    { ...right, agreedNetCents: "1650000" },
    { ...right, agreedNetCents: 1650000.5 },
    { ...right, agreedNetCents: Number.MAX_SAFE_INTEGER + 1 },
    { ...right, day: "08/06/2026" },
    { ...right, day: "2026-02-30" },
    { ...right, expectedPayments: [] },
    { ...right, agreedNetCents: 121, expectedPayments: Array(121).fill(over[0]) },
    { ...right, ...payments({ amountCents: 0 }) },
    { ...right, ...payments({ note: "x" }) },
    { ...right, candidate: {} },
    { ...right, candidate: { offerId: "x" } },
    { ...right, candidate: { offerId, unitPriceCents: 1 } },
    { ...right, subject: { ...right.subject, bags: "0" } },
    { ...right, subject: { ...right.subject, bags: 20 } },
    { ...right, subject: { ...right.subject, heads: 1 } },
    { ...right, state: "paid" },
    { ...right, quantity: "20" },
  ]) {
    await refused(() => confirm(body), invalidInput, JSON.stringify(body).slice(0, 300));
  }
  const bare = () => manager.send("POST", "/api/sales", { body: right });
  await refused(bare, invalidKey);
});

test("F20 021 • desfazer a migração devolve as reservas, e refazer aceita de novo o motivo novo", async () => {
  const lot = await addLot("100");
  const offerId = await addOffer();
  const { id } = await sell(bagsOf(lot, "30", offerId));
  done(await cancel(id, { reason: "buyer_withdrew" }), 200);
  await sell(bagsOf(await lotNow(lot.id), "20", offerId));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const applied = async () =>
      (await client.query("SELECT FROM schema_migrations WHERE name = '021_f20'")).rowCount;
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await migrate(client, "down");
    const { rows } = await client.query(
      `SELECT trim_scale(l.reserved)::text AS reserved, m.kind, to_regclass('sales') AS sales
       FROM lots l JOIN stock_moves m ON m.lot_id = l.id`,
    );
    expect(rows).toEqual([{ reserved: "0", kind: "opening", sales: null }]);
    await migrate(client, "up");
    expect((await client.query("SELECT FROM sales")).rowCount).toBe(0);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
