import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";

type Schemas = components["schemas"];
type Result = Schemas["ComparisonResult"];
type Lot = Schemas["Lot"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const unauthenticated = refusal(401, "UNAUTHENTICATED");
const forbidden = refusal(403, "FORBIDDEN");
const versionConflict = refusal(409, "VERSION_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const futureDay = refusal(422, "FUTURE_DAY");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const largest = Number.MAX_SAFE_INTEGER;
const day = "2026-06-08";

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("quotes", "lots");
  manager = farm.signedIn("gestao").browser;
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
const followsContract = ajv.compile({ $ref: "contrato#/components/schemas/ComparisonResult" });

const conilon = { product: "coffee", unit: "bag60kg", quality: "Tipo A" };
const market = "Interior do ES";
const lotNow = async (id: string) =>
  (await manager.send("GET", `/api/lots/${id}`)).json<Schemas["Lot"]>();
async function addLot(quantity: string | null, more: object = {}): Promise<Lot> {
  const lot = { label: `Lote ${randomUUID()}`, market, definition: conilon, ...more };
  const { unit } = lot.definition;
  const opening = quantity !== null && { opening: { day: "2026-06-01", quantity, unit } };
  const answer = await manager.command("/api/lots", { ...lot, ...opening });
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 201]);
  return lotNow(answer.json<Schemas["Receipt"]>().id);
}
// A venda que reserva é da F20. Até lá, a reserva entra direto no banco de teste.
async function reserve({ id }: Lot, quantity: number) {
  await pool.query(
    "UPDATE lots SET reserved = reserved + $2, version = version + 1 WHERE id = $1",
    [id, quantity],
  );
  return lotNow(id);
}
const hundred = async () => reserve(await addLot("100"), 20);

const coffee = (unitPriceCents: number) => ({ product: "coffee", unit: "bag60kg", unitPriceCents });
const litres = { product: "milk", unit: "litre", unitPriceCents: 250 };
async function addQuote(body: object) {
  const answer = await manager.command("/api/quotes", body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 201]);
  return answer.json<Schemas["Receipt"]>().id;
}
const quote = (unitPriceCents: number, more: object) => ({
  source: "Fonte fictícia",
  market,
  quotedOn: day,
  validThrough: day,
  category: "Conilon beneficiado",
  price: coffee(unitPriceCents),
  conditions: "Exemplo de teste",
  quality: "Tipo A",
  ...more,
});
const addReference = (more: object = {}) => addQuote(quote(83000, { kind: "reference", ...more }));
const addOffer = (unitPriceCents: number, more: object = {}) =>
  addQuote(
    quote(unitPriceCents, {
      kind: "offer",
      buyerAlias: "Comprador fictício",
      paymentSchedule: [{ dueOn: "2026-06-10", shareBps: 10000 }],
      freight: { status: "none" },
      commission: { status: "none" },
      bonusCents: 0,
      discounts: [],
      ...more,
    }),
  );
const extra = (amountCents: number) => ({ status: "extra", amountCents });
const offerA = () =>
  addOffer(84000, {
    freight: extra(160000),
    commission: { status: "extra", rateBps: 100 },
    paymentSchedule: [{ dueOn: "2026-07-08", shareBps: 10000 }],
  });
const offerB = () => addOffer(82500);

const request = ({ id, version }: Lot, bags: string, offers: string[], more: object = {}) => ({
  subject: { product: "coffee", lotId: id, lotVersion: version, bags },
  asOf: day,
  offers: offers.map((offerId) => ({ offerId })),
  ...more,
});

// Novilhas: 12 cabeças, todas elegíveis, e as três propostas da fatia.
const category = "Novilha";
const heifers = { product: "beef", unit: "head", category, eligibleHeads: 12, weight: null };
const addHerd = (quantity: string | null = "12", more: object = {}) =>
  addLot(quantity, { definition: { ...heifers, ...more } });
const weighed = (kg: string, basis = "total_live", weighedOn = day) => ({ basis, kg, weighedOn });
const beef = (unit: string, unitPriceCents: number) => ({
  category,
  price: { product: "beef", unit, unitPriceCents },
});
const byHead = (more: object = {}) => addOffer(0, { ...beef("head", 525000), ...more });
const byKilo = (more: object = {}) => addOffer(0, { ...beef("kgLive", 1170), ...more });
const byArroba = (more: object = {}) => addOffer(0, { ...beef("arroba", 34000), ...more });
const yielding = (offerId: string, yieldBps: unknown = 5200) => ({ offerId, yieldBps });
const herdRequest = (
  { id, version }: Lot,
  heads: unknown,
  offers: (string | object)[],
  scale: object = {},
  more: object = {},
) => ({
  subject: { product: "beef", lotId: id, lotVersion: version, heads, ...scale },
  asOf: day,
  offers: offers.map((offer) => (typeof offer === "string" ? { offerId: offer } : offer)),
  ...more,
});

// Leite: o tanque e a coleta que saiu dele.
const milk = (unitPriceCents: number, more: object = {}) =>
  addOffer(0, {
    category: "Leite cru",
    price: { ...litres, unitPriceCents },
    ...more,
  });
const tankOf = (quantity: string | null, more: object = {}) =>
  addLot(quantity, { definition: { product: "milk", unit: "litre" }, ...more });
const tankRequest = (
  { id, version }: Lot,
  wanted: unknown,
  offers: string[],
  more: object = {},
) => ({
  subject: { product: "milk", source: "tank", lotId: id, lotVersion: version, litres: wanted },
  asOf: day,
  offers: offers.map((offerId) => ({ offerId })),
  ...more,
});
const acceptedRequest = (
  { id, version }: { id: string; version: number },
  offers: string[],
  more: object = {},
) => ({
  subject: { product: "milk", source: "accepted", collectionId: id, collectionVersion: version },
  asOf: day,
  offers: offers.map((offerId) => ({ offerId })),
  ...more,
});
async function collectionOf(lotId: string) {
  const search = { from: "2026-01-01", to: "2026-12-31", lotId };
  const answer = await manager.send("POST", "/api/collections/search", { body: search });
  const [collection, ...others] = answer.json<{ items: Schemas["Collection"][] }>().items;
  if (!collection || others.length) throw new Error("Era para haver 1 coleta.");
  return collection;
}
async function withdraw(lotId: string, quantity: string, on = day) {
  const lia = farm.signedIn("lia").browser;
  const added = await lia.command("/api/entries", {
    occurredAt: "2026-06-08T18:10:00-03:00",
    day: on,
    operation: { kind: "milk_collection", lotId, quantity, unit: "litre" },
  });
  expect([added.body, added.statusCode]).toEqual([added.body, 201]);
  return added.json<Schemas["Receipt"]>().id;
}
// Lia anota a retirada e a gestão confere. Ainda sem aceite.
async function collect(lotId: string, on = day) {
  const id = await withdraw(lotId, "500", on);
  const approval = { expectedVersion: 1, decision: "approve" };
  const reviewed = await manager.command(`/api/entries/${id}/reviews`, approval);
  expect([reviewed.body, reviewed.statusCode]).toEqual([reviewed.body, 200]);
  return { ...(await collectionOf(lotId)), entryId: id };
}
async function accept(
  { id, lotId, version }: Schemas["Collection"],
  acceptedLitres: string,
  decision = "dispute",
) {
  const body = { expectedVersion: version, acceptedLitres, decision, reason: "mismatch" };
  const answer = await manager.command(`/api/collections/${id}/acceptance`, body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return collectionOf(lotId);
}
// 520 L no tanque, 500 L retirados e 20 L livres.
async function delivered() {
  const { id } = await tankOf("520");
  const collection = await collect(id);
  return { tank: await lotNow(id), collection };
}
const settled = (more: object = {}) =>
  milk(250, {
    bonusCents: 4950,
    discounts: [{ label: "Desconto adicional", charge: extra(2500) }],
    paymentSchedule: [{ dueOn: "2026-07-10", shareBps: 10000 }],
    ...more,
  });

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
// Todo pedido deste arquivo passa aqui: comparar muda 0 linhas, com sucesso ou recusa.
async function ask(body: object, who = manager) {
  const before = await snapshot();
  const answer = await who.send("POST", "/api/comparisons", { body });
  expect(await snapshot()).toEqual(before);
  return answer;
}
async function compare(body: object) {
  const answer = await ask(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  const result = answer.json<Result>();
  followsContract(result);
  expect([answer.body, followsContract.errors]).toEqual([answer.body, null]);
  return result;
}
async function refused(body: object, expected: unknown[], name = "", who = manager) {
  const answer = await ask(body, who);
  expect([name, answer.statusCode, answer.json()]).toEqual([name, ...expected]);
}
const only = async (lot: Lot, bags: string, offer: string, more: object = {}) =>
  (await compare(request(lot, bags, [offer], more))).alternatives[0];
const valued = async (lot: Lot, bags: string, referenceId: string, more: object = {}) => {
  const { reference, coverage } = await compare(request(lot, bags, [], { referenceId, ...more }));
  expect(coverage).toEqual({
    calculated: reference?.status === "current",
    excluded: reference?.missing,
  });
  return reference;
};

const estimated = (offerId: string, grossCents: number, more: object = {}) => ({
  offerId,
  status: "estimate",
  pricedQuantity: "80",
  unit: "bag60kg",
  grossCents,
  bonusCents: 0,
  freightCents: 0,
  commissionCents: 0,
  discountCents: 0,
  netCents: grossCents,
  expected: [{ dueOn: "2026-06-10", amountCents: grossCents }],
  missing: [],
  ...more,
});
const blank = {
  pricedQuantity: null,
  grossCents: null,
  bonusCents: null,
  freightCents: null,
  commissionCents: null,
  discountCents: null,
  netCents: null,
  expected: [],
};

test("F17 CA1 e CA9 • 100 sacas com 20 reservadas direto no banco: 80 livres e R$ 66.400 de referência", async () => {
  const lot = await hundred();
  expect(lot).toMatchObject({ physical: "100", reserved: "20", availableToSell: "80" });
  const referenceId = await addReference();
  const body = request(lot, "80", [], { referenceId });
  expect(await compare(body)).toEqual({
    subject: body.subject,
    reference: { referenceId, grossCents: 6640000, asOf: day, status: "current", missing: [] },
    alternatives: [],
    computedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
    coverage: { calculated: true, excluded: [] },
  });
  await refused(request(lot, "80", []), invalidInput);
});

test("F17 CA2 • A dá R$ 64.928 líquidos em 08/07 e B dá R$ 66.000 em 10/06, com a referência à parte", async () => {
  const lot = await hundred();
  const [a, b, referenceId] = [await offerA(), await offerB(), await addReference()];
  const first = estimated(a, 6720000, {
    freightCents: 160000,
    commissionCents: 67200,
    netCents: 6492800,
    expected: [{ dueOn: "2026-07-08", amountCents: 6492800 }],
  });
  const second = estimated(b, 6600000);
  const both = await compare(request(lot, "80", [a, b], { referenceId }));
  expect(both.alternatives).toEqual([first, second]);
  expect(both.reference?.grossCents).toBe(6640000);
  // Na ordem do pedido. Sem referência, não há cobertura.
  const alone = await compare(request(lot, "80", [b, a]));
  expect(alone.alternatives).toEqual([second, first]);
  expect([alone.reference, "coverage" in alone]).toEqual([null, false]);
});

test("F17 CA3 • B deixa R$ 1.072 a mais, R$ 13,40 por saca e 28 dias antes, e 40 sacas valem para as duas", async () => {
  const lot = await hundred();
  const offers = [await offerA(), await offerB()];
  const [a, b] = (await compare(request(lot, "80", offers))).alternatives;
  const more = (b?.netCents ?? 0) - (a?.netCents ?? 0);
  const due = (item = a) => Date.parse(item?.expected[0]?.dueOn ?? "");
  expect([more, more / 80, (due(a) - due(b)) / 86400000]).toEqual([107200, 1340, 28]);

  const half = request(lot, "40", offers);
  const click = () => manager.send("POST", "/api/comparisons", { body: half });
  const before = await snapshot();
  const clicks = await Promise.all([click(), click()]);
  expect(await snapshot()).toEqual(before);
  for (const answer of clicks) {
    expect(answer.json<Result>().alternatives).toMatchObject([
      { pricedQuantity: "40", grossCents: 3360000, commissionCents: 33600, netCents: 3166400 },
      { pricedQuantity: "40", grossCents: 3300000, netCents: 3300000 },
    ]);
  }
  expect(await lotNow(lot.id)).toMatchObject({ version: lot.version, availableToSell: "80" });
});

test("F17 CA4 • cada encargo nos quatro estados: só o cobrado à parte muda a conta, e só o desconhecido a deixa aberta", async () => {
  const lot = await addLot("80");
  const gross = 6600000;
  const discount = (...charges: object[]) => ({
    discounts: charges.map((charge) => ({ label: "Secagem", charge })),
  });
  const [none, included, unknown] = ["none", "included", "unknown"].map((status) => ({ status }));
  const cases: [string, object, object][] = [];
  const states = (
    field: string,
    gap: string,
    make: (charge: object) => object,
    charged: object,
    value: number,
    sign = -1,
  ) => {
    for (const charge of [none, included]) cases.push([field, make(charge as object), {}]);
    const netCents = gross + sign * value;
    const expected = [{ dueOn: "2026-06-10", amountCents: netCents }];
    cases.push([field, make(charged), { [field]: value, netCents, expected }]);
    const open = { status: "incomplete", [field]: null, netCents: null, expected: [] };
    cases.push([field, make(unknown as object), { ...open, missing: [gap] }]);
  };
  states("freightCents", "freight", (freight) => ({ freight }), extra(160000), 160000);
  const rate = { status: "extra", rateBps: 150 };
  states("commissionCents", "commission", (commission) => ({ commission }), rate, 99000);
  states("discountCents", "discount", discount, extra(2500), 2500);
  const bonus = (charge: object) => {
    const { status, amountCents = 0 } = charge as { status: string; amountCents?: number };
    return { bonusStatus: status, bonusCents: status === "unknown" ? null : amountCents };
  };
  states("bonusCents", "bonus", bonus, extra(4950), 4950, 1);
  // Sem o estado do bônus, vale o valor.
  cases.push(["bônus sem estado", { bonusCents: null }, cases.at(-1)?.[2] ?? {}]);

  // Vários descontos somam, e um só desconhecido deixa a soma em aberto, citada uma vez.
  const sum = { discountCents: 3000, netCents: gross - 3000 };
  const paid = { ...sum, expected: [{ dueOn: "2026-06-10", amountCents: gross - 3000 }] };
  const charges = [extra(2500), included as object, extra(500)];
  cases.push(["descontos", discount(...charges), paid]);
  const open = { status: "incomplete", discountCents: null, netCents: null, expected: [] };
  const twice = discount(extra(2500), unknown as object, unknown as object);
  cases.push(["descontos", twice, { ...open, missing: ["discount"] }]);
  const all = { freight: unknown, commission: unknown, ...twice, bonusCents: null };
  const nothing = { bonusCents: null, freightCents: null, commissionCents: null };
  const missing = ["freight", "commission", "discount", "bonus"];
  cases.push(["todos", all, { ...open, ...nothing, missing }]);

  expect(cases).toHaveLength(20);
  for (const [name, more, expected] of cases) {
    const offer = await addOffer(82500, more);
    expect([name, more, await only(lot, "80", offer)]).toEqual([
      name,
      more,
      estimated(offer, gross, expected),
    ]);
  }
});

test("F17 CA4 • fora da validade em asOf, a oferta é hipótese com os números, e a referência fica sem bruto", async () => {
  const lot = await addLot("80");
  const gap = { freight: { status: "unknown" } };
  for (const [validThrough, asOf, state] of [
    [day, day, null],
    ["2026-06-20", "2026-06-20", null],
    ["2026-06-20", "2026-06-21", "expired"],
    [day, "2026-06-07", "future"],
    [null, day, "unverified"],
    [null, "2026-06-07", "unverified"],
  ] as const) {
    const missing = state ? ["validity"] : [];
    const status = state ? "hypothesis" : "estimate";
    const offer = await addOffer(82500, { validThrough });
    expect([asOf, await only(lot, "80", offer, { asOf })]).toEqual([
      asOf,
      estimated(offer, 6600000, { status, missing }),
    ]);
    // A lacuna vale mais, e a validade a acompanha.
    const open = await addOffer(82500, { validThrough, ...gap });
    expect(await only(lot, "80", open, { asOf })).toEqual(
      estimated(open, 6600000, {
        status: "incomplete",
        freightCents: null,
        netCents: null,
        expected: [],
        missing: ["freight", ...missing],
      }),
    );
    const referenceId = await addReference({ validThrough });
    expect(await valued(lot, "80", referenceId, { asOf })).toEqual({
      referenceId,
      grossCents: state ? null : 6640000,
      asOf,
      status: state ?? "current",
      missing,
    });
  }
});

test("F17 CA4 • consulta de ontem e de hoje é aceita, e a de amanhã é recusada, pelo dia da fazenda", async () => {
  const lot = await addLot("80");
  const offer = await addOffer(82500, { quotedOn: "2026-06-07", validThrough: "2026-06-09" });
  const on = (asOf: string) => request(lot, "80", [offer], { asOf });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Em UTC já é dia 09. Na fazenda ainda é dia 08.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    await compare(on("2026-06-07"));
    expect((await compare(on(day))).computedAt).toBe("2026-06-09T02:59:59.999Z");
    for (const asOf of ["2026-06-09", "9999-12-31"]) await refused(on(asOf), futureDay, asOf);
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    await compare(on("2026-06-09"));
    await refused(on("2026-06-10"), futureDay);
  } finally {
    vi.useRealTimers();
  }
});

test("F17 CA5 • lote e cotação que não combinam, ou lote sem abertura: tudo nulo, com todos os motivos", async () => {
  const { quality: _, ...unclassified } = conilon;
  const harvest = { definition: { ...conilon, unit: "kgHarvest" } };
  const late = { validThrough: null };
  // Lote, saldo, cotação, motivos na ordem da resposta e estado da referência.
  for (const [lot, quantity, more, missing, status] of [
    [{}, "80", { quality: "Tipo B" }, ["quality"], "incompatible"],
    [{}, "80", { quality: undefined }, ["quality"], "incompatible"],
    [{ definition: unclassified }, "80", {}, ["quality"], "incompatible"],
    [{ definition: unclassified }, "80", { quality: undefined }, ["quality"], "incompatible"],
    [{}, "80", { market: "Sul da Bahia" }, ["market"], "incompatible"],
    [{ market: undefined }, "80", {}, ["market"], "incompatible"],
    [{}, "80", { price: litres }, ["product", "unit"], "incompatible"],
    [harvest, "600", {}, ["unit"], "incompatible"],
    [harvest, null, {}, ["unit", "opening"], "incompatible"],
    [{}, null, {}, ["opening"], "incomplete"],
    [{}, null, late, ["opening", "validity"], "unverified"],
    [{}, "80", { quality: "Tipo B", ...late }, ["quality", "validity"], "incompatible"],
    [
      {},
      null,
      { market: "Sul da Bahia", quality: "Tipo B", price: litres, ...late },
      ["product", "unit", "market", "quality", "opening", "validity"],
      "incompatible",
    ],
  ] as const) {
    const subject = await addLot(quantity, lot);
    const referenceId = await addReference(more);
    expect(await valued(subject, "10", referenceId)).toEqual({
      referenceId,
      grossCents: null,
      asOf: day,
      status,
      missing,
    });
    const offer = await addOffer(82500, { ...more, freight: extra(100) });
    const unit = "price" in more ? "litre" : "bag60kg";
    const closed = { offerId: offer, status: "incomplete", unit, ...blank, missing };
    expect(await only(subject, "10", offer)).toEqual(closed);
  }
  // Encargo desconhecido também aparece, junto do que impede a conta.
  const open = await addOffer(82500, { quality: "Tipo B", freight: { status: "unknown" } });
  expect(await only(await addLot("80"), "10", open)).toMatchObject({
    ...blank,
    missing: ["quality", "freight"],
  });
});

test("F17 CA5 • categoria não se compara no café", async () => {
  const lot = await addLot("80");
  const category = "Outra categoria";
  expect(await valued(lot, "80", await addReference({ category }))).toMatchObject({
    status: "current",
  });
  expect(await only(lot, "80", await addOffer(82500, { category }))).toMatchObject({
    status: "estimate",
  });
});

test("F17 CA5 • praça e qualidade são iguais exatamente quando dois nomes de lote seriam", async () => {
  const spaces = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code))
    .filter((character) => /\s/.test(character))
    .join("");
  for (const [written, other, same] of [
    ["São João", " SÃO  joão\n", true],
    ["São João", "são joão".normalize("NFD"), true],
    ["São João", `${spaces}São João${spaces}`, true],
    ["São João", `São${spaces}João`, true],
    ["São João", "Sao Joao", false],
    ["São João", "SãoJoão", false],
    ["Tipo 7", "Tipo 7/8", false],
  ] as const) {
    const lot = await addLot("80", {
      label: written,
      market: written,
      definition: { ...conilon, quality: written },
    });
    const twin = { label: other, definition: conilon };
    const { statusCode } = await manager.command("/api/lots", twin);
    expect([other, statusCode]).toEqual([other, same ? 409 : 201]);
    const referenceId = await addReference({ market: other, quality: other });
    expect([other, (await valued(lot, "80", referenceId))?.missing]).toEqual([
      other,
      same ? [] : ["market", "quality"],
    ]);
    await farm.reset("quotes", "lots");
  }
});

test("F17 CA5 • 2 de 3 lotes calculados somam R$ 74.700, e o terceiro fica fora com o motivo", async () => {
  const referenceId = await addReference();
  const unverified = await addReference({ validThrough: null });
  const first = await valued(await hundred(), "80", referenceId);
  const second = await valued(await addLot("10"), "10", referenceId);
  const other = await addLot("15", { definition: { ...conilon, quality: "Tipo B" } });
  const thirds = [
    await valued(other, "15", referenceId),
    await valued(await addLot("15"), "15", unverified),
  ];
  expect(thirds.map((third) => third?.missing)).toEqual([["quality"], ["validity"]]);
  for (const third of thirds) {
    const counted = [first, second, third].filter((value) => value?.status === "current");
    const total = counted.reduce((sum, value) => sum + (value?.grossCents ?? 0), 0);
    expect([counted.length, total]).toEqual([2, 7470000]);
  }
});

test("F17 CA5 • 81 sacas com 80 livres é recusa sem saldo, e o lote relido traz a disponibilidade nova", async () => {
  const lot = await hundred();
  const [offer, referenceId] = [await offerB(), await addReference()];
  for (const bags of ["80.001", "81", "100", "999999999999.999"]) {
    await refused(request(lot, bags, [offer]), insufficient, bags);
    await refused(request(lot, bags, [], { referenceId }), insufficient, bags);
  }
  // Mais 5 reservadas direto no banco, porque a venda é da F20.
  const now = await reserve(lot, 5);
  await refused(request(lot, "75", [offer]), versionConflict);
  expect(now.availableToSell).toBe("75");
  await refused(request(now, "80", [offer]), insufficient);
  expect(await only(now, "75", offer)).toMatchObject({ netCents: 6187500 });
  // Saldo conhecido em zero é recusa, não falta de abertura.
  await refused(request(await addLot("0"), "0.001", [offer]), insufficient);
});

test("F17 CA7 e CA9 • o campo recebe só 403, com pedido certo ou errado, e sem sessão é 401", async () => {
  const lot = await hundred();
  const referenceId = await addReference();
  const right = request(lot, "80", [await offerA(), await offerB()], { referenceId });
  for (const body of [right, request(lot, "81", [], { referenceId }), { subject: 1 }, {}]) {
    for (const person of ["lia", "beto"] as const) {
      await refused(body, forbidden, person, farm.signedIn(person).browser);
    }
    await refused(body, unauthenticated, "sem sessão", farm.browser());
  }
});

test("F17 CA10 • repetir não muda a conta, e mudar a versão do lote pede nova leitura", async () => {
  const lot = await hundred();
  const referenceId = await addReference();
  const body = request(lot, "80", [], { referenceId });
  for (let time = 0; time < 2; time++) {
    expect((await compare(body)).reference?.grossCents).toBe(6640000);
  }
  const loss = { day, kind: "loss", quantity: "1", unit: "bag60kg", reason: "wrong_quantity" };
  const moved = { expectedVersion: lot.version, ...loss };
  expect((await manager.command(`/api/lots/${lot.id}/moves`, moved)).statusCode).toBe(201);
  await refused(body, versionConflict);
  const now = await lotNow(lot.id);
  expect(await valued(now, "79", referenceId)).toMatchObject({ grossCents: 6557000 });
  // Versão que ainda não existe também não é a atual.
  await refused(request({ ...now, version: largest }, "79", [], { referenceId }), versionConflict);
});

test("F17 CA10 • gravação em curso não segura a consulta, que vê o lote inteiro de antes ou de depois", async () => {
  const lot = await addLot("80");
  const body = request(lot, "80", [await offerB()]);
  const writer = await pool.connect();
  try {
    await writer.query("BEGIN");
    await writer.query("UPDATE lots SET physical = 10, version = version + 1");
    expect((await compare(body)).alternatives[0]?.netCents).toBe(6600000);
    await writer.query("COMMIT");
  } finally {
    await writer.query("ROLLBACK");
    writer.release();
  }
  await refused(body, versionConflict);
});

test("F17 CA5 • registro que não existe ou é de outro tipo é 422, sem 404", async () => {
  const lot = await addLot("80");
  const [offer, referenceId] = [await offerB(), await addReference()];
  const missing = randomUUID();
  const beef = {
    product: "beef",
    unit: "head",
    category: "Boi",
    eligibleHeads: null,
    weight: null,
  };
  const herd = await addLot("80", { definition: beef });
  const tank = await addLot("80", { definition: { product: "milk", unit: "litre" } });
  for (const [name, body] of Object.entries({
    "lote inexistente": request({ ...lot, id: missing }, "80", [offer]),
    "lote de gado": request(herd, "80", [offer]),
    "tanque de leite": request(tank, "80", [offer]),
    "gado em lote de café": herdRequest(lot, 12, [offer]),
    "gado em tanque": herdRequest(tank, 12, [offer]),
    "leite em lote de café": tankRequest(lot, "20", [offer]),
    "lote no lugar de coleta": acceptedRequest(lot, [offer]),
    "oferta inexistente": request(lot, "80", [offer, missing]),
    "só oferta inexistente": request(lot, "80", [missing]),
    "referência inexistente": request(lot, "80", [offer], { referenceId: missing }),
    "referência no lugar de oferta": request(lot, "80", [offer, referenceId]),
    "oferta no lugar de referência": request(lot, "80", [], { referenceId: offer }),
    "a mesma nos dois lugares": request(lot, "80", [offer], { referenceId: offer }),
  })) {
    await refused(body, invalidState, name);
  }
});

test("F17 CA5 • recusas na ordem: formato, registro, versão, dia e quantidade", async () => {
  const lot = await addLot("80");
  const [offer, missing] = [await offerB(), randomUUID()];
  const old = { ...lot, version: 9 };
  const late = { asOf: "9999-12-31" };
  await refused(request(old, "81", [missing, missing], late), invalidInput);
  await refused(request(old, "81", [offer, missing], late), invalidState);
  await refused(request(old, "81", [offer], late), versionConflict);
  await refused(request(lot, "81", [offer], late), futureDay);
  await refused(request(lot, "81", [offer]), insufficient);
  // Oferta que não combina ou que venceu não esconde a falta de saldo.
  const other = await addOffer(82500, { quality: "Tipo B", validThrough: null });
  await refused(request(lot, "81", [other]), insufficient);
});

test("F17 CA3 e CA4 • pedido fora do formato, repetido ou de outra fatia é 400", async () => {
  const lot = await addLot("80");
  const [a, b, c, d] = [await offerA(), await offerB(), await offerB(), await offerB()];
  const good = request(lot, "80", [a, b]);
  const subject = (more: object) => ({ ...good, subject: { ...good.subject, ...more } });
  const { asOf: _, ...undated } = good;
  const cases: Record<string, object> = {
    "sem dia": undated,
    "4 ofertas": request(lot, "80", [a, b, c, d]),
    "oferta repetida": request(lot, "80", [a, b, a]),
    "oferta repetida em outra caixa": request(lot, "80", [a, a.toUpperCase()]),
    "rendimento na oferta": { ...good, offers: [{ offerId: a, yieldBps: 5200 }] },
    "rendimento na referência": { ...good, referenceId: b, referenceYieldBps: 5200 },
    "referência nula": { ...good, referenceId: null },
    "campo a mais": { ...good, netCents: 1 },
    "preço na oferta": { ...good, offers: [{ offerId: a, unitPriceCents: 1 }] },
    "id com prefixo": request(lot, "80", [`urn:uuid:${a}`]),
    "lote sem id": subject({ lotId: "lote-1" }),
    "versão zero": subject({ lotVersion: 0 }),
    "versão em texto": subject({ lotVersion: "1" }),
  };
  for (const bags of ["0", "0.000", "-1", "1.2345", "01", "1,5", "", "1000000000000", 80, null]) {
    cases[`sacas ${JSON.stringify(bags)}`] = subject({ bags });
  }
  for (const asOf of ["2026-06-31", "0000-01-01", "08/06/2026", `${day}T00:00:00Z`, null]) {
    cases[`dia ${asOf}`] = { ...good, asOf };
  }
  for (const [name, body] of Object.entries(cases)) await refused(body, invalidInput, name);
  // Em outra caixa, a mesma oferta e o mesmo lote ainda são encontrados.
  const shouted = request({ ...lot, id: lot.id.toUpperCase() }, "80", [b.toUpperCase()]);
  expect((await compare(shouted)).alternatives).toEqual([estimated(b, 6600000)]);
});

test("F17 CA2 • centavo mais próximo, meio centavo para cima, e comissão tirada do bruto exato", async () => {
  const lot = await addLot("80");
  for (const [price, bags, rateBps, gross, fee] of [
    [1, "0.499", 1, 0, 0],
    [1, "0.5", 10000, 1, 1],
    [1, "2.5", 5000, 3, 1],
    // 36% de 1,4 centavo é 0,504. Sobre o bruto já arredondado daria 0,36.
    [1, "1.4", 3600, 1, 1],
    [83333, "0.333", 100, 27750, 277],
    [82501, "10.500", 333, 866261, 28846],
  ] as const) {
    const offer = await addOffer(price, { commission: { status: "extra", rateBps } });
    expect([bags, await only(lot, bags, offer)]).toMatchObject([
      bags,
      { grossCents: gross, commissionCents: fee, netCents: gross - fee },
    ]);
  }
  expect(await only(lot, "10.500", await offerB())).toMatchObject({ pricedQuantity: "10.5" });
});

test("F17 CA2 • as parcelas somam o líquido centavo a centavo, e líquido zero ou negativo não cria nenhuma", async () => {
  const lot = await addLot("80");
  const parts = async (price: number, shares: number[], more: object = {}) => {
    const paymentSchedule = shares.map((shareBps, index) => ({
      dueOn: `2026-07-${String((index % 30) + 1).padStart(2, "0")}`,
      shareBps,
    }));
    const found = await only(lot, "1", await addOffer(price, { paymentSchedule, ...more }));
    const total = found?.expected.reduce((sum, { amountCents }) => sum + amountCents, 0);
    expect(total).toBe(Math.max(found?.netCents ?? 0, 0));
    return [found?.netCents, found?.expected.map(({ amountCents }) => amountCents)];
  };
  expect(await parts(101, [5000, 5000])).toEqual([101, [51, 50]]);
  expect(await parts(100, [3333, 3333, 3334])).toEqual([100, [33, 34, 33]]);
  // Parcela que não chega a 1 centavo não aparece.
  expect(await parts(1, [3333, 3333, 3334])).toEqual([1, [1]]);
  await parts(82501, [...Array(119).fill(83), 123]);
  await parts(largest, [...Array(119).fill(83), 123]);
  expect(await parts(100, [5000, 5000], { freight: extra(100) })).toEqual([0, []]);
  expect(await parts(100, [5000, 5000], { freight: extra(350) })).toEqual([-250, []]);
});

test("F17 CA2 • até o maior inteiro exato a conta sai inteira, e acima dele é 422", async () => {
  const lot = await addLot("999999999999.999");
  const top = await addOffer(largest);
  const referenceId = await addReference({ price: coffee(largest) });
  expect(await only(lot, "1", top)).toEqual(estimated(top, largest, { pricedQuantity: "1" }));
  expect(await valued(lot, "1", referenceId)).toMatchObject({ grossCents: largest });
  const deep = await addOffer(1, { freight: extra(largest) });
  expect(await only(lot, "1", deep)).toMatchObject({ netCents: 1 - largest, expected: [] });
  expect(await only(lot, "999999999999.999", await addOffer(1))).toMatchObject({
    pricedQuantity: "999999999999.999",
    grossCents: 1e12,
  });

  const discounts = [extra(largest), extra(1)].map((charge) => ({ label: "Desconto", charge }));
  await refused(request(lot, "1.001", [], { referenceId }), invalidState, "referência");
  for (const [name, bags, offer] of [
    ["bruto", "1.001", top],
    ["bruto máximo", "999999999999.999", top],
    ["descontos", "1", await addOffer(largest, { discounts })],
    ["líquido", "1", await addOffer(largest, { bonusCents: 1 })],
    [
      "líquido negativo",
      "1",
      await addOffer(1, {
        freight: extra(largest),
        discounts: [{ label: "Desconto", charge: extra(2) }],
      }),
    ],
  ] as const) {
    await refused(request(lot, bags, [offer]), invalidState, name);
  }
  // Conta que não se mostra não tem limite a passar.
  const other = await addOffer(largest, { quality: "Tipo B" });
  expect(await only(lot, "2", other)).toMatchObject({ ...blank, missing: ["quality"] });
});

test("F18 CA1 • 12 cabeças: R$ 63.000 por cabeça e R$ 63.180 por 5.400 kg vivos, com data e base na resposta", async () => {
  const lot = await addHerd();
  const [head, kilo] = [await byHead(), await byKilo()];
  for (const weight of [
    weighed("5400"),
    weighed("450", "average"),
    weighed("450", "sample_average", "2026-06-01"),
  ]) {
    const body = herdRequest(lot, 12, [head, kilo], { weight });
    const { subject, reference, alternatives } = await compare(body);
    expect([subject, reference]).toEqual([body.subject, null]);
    expect(alternatives).toEqual([
      estimated(head, 6300000, { pricedQuantity: "12", unit: "head" }),
      estimated(kilo, 6318000, { pricedQuantity: "5400", unit: "kgLive" }),
    ]);
  }
});

test("F18 CA2 • 52% de 5.400 kg são 187,2 arrobas, R$ 63.648 brutos e R$ 63.048 líquidos, R$ 132 a menos que kg vivo", async () => {
  const lot = await addHerd();
  const [head, kilo] = [await byHead(), await byKilo()];
  const arroba = await byArroba({ freight: extra(60000) });
  const referenceId = await addReference(beef("arroba", 34000));
  const body = herdRequest(
    lot,
    12,
    [head, kilo, yielding(arroba)],
    { weight: weighed("5400"), weighedHeads: 12 },
    { referenceId, referenceYieldBps: 5200 },
  );
  const { reference, alternatives } = await compare(body);
  expect(reference).toMatchObject({ status: "current", grossCents: 6364800 });
  expect(alternatives.map((item) => item.netCents)).toEqual([6300000, 6318000, 6304800]);
  expect(alternatives[2]).toEqual(
    estimated(arroba, 6364800, {
      pricedQuantity: "187.2",
      unit: "arroba",
      freightCents: 60000,
      netCents: 6304800,
      expected: [{ dueOn: "2026-06-10", amountCents: 6304800 }],
    }),
  );
});

test("F18 CA1 e CA2 • parte de um lote pesado inteiro usa kg × cabeças ÷ pesadas, sem arredondar antes do dinheiro", async () => {
  const lot = await addHerd();
  const [head, kilo, arroba] = [await byHead(), await byKilo(), await byArroba()];
  const half = { weight: weighed("5400"), weighedHeads: 12 };
  const six = await compare(herdRequest(lot, 6, [head, kilo, yielding(arroba)], half));
  expect(six.alternatives).toMatchObject([
    { status: "estimate", pricedQuantity: "6", grossCents: 3150000 },
    { status: "estimate", pricedQuantity: "2700", grossCents: 3159000 },
    { status: "estimate", pricedQuantity: "93.6", grossCents: 3182400 },
  ]);
  // Sem a contagem, o peso é o das cabeças escolhidas.
  const whole = await compare(herdRequest(lot, 6, [kilo], { weight: weighed("5400") }));
  expect(whole.alternatives).toMatchObject([{ pricedQuantity: "5400", grossCents: 6318000 }]);
  // 1.000 ÷ 3 kg. Com 333,333 kg já arredondados daria 333333999 centavos.
  const dear = await addOffer(0, {
    ...beef("kgLive", 1000003),
    commission: { status: "extra", rateBps: 100 },
  });
  const third = { weight: weighed("1000"), weighedHeads: 3 };
  expect((await compare(herdRequest(lot, 1, [dear], third))).alternatives).toMatchObject([
    { pricedQuantity: "333.333", grossCents: 333334333, commissionCents: 3333343 },
  ]);
});

test("F18 CA3 e CA9 • 2.808 kg de carcaça são 187,2 arrobas sem rendimento, e com ele o pedido é 400", async () => {
  const lot = await addHerd();
  const [head, kilo, arroba] = [await byHead(), await byKilo(), await byArroba()];
  const referenceId = await addReference(beef("arroba", 34000));
  const scale = { weight: weighed("2808", "carcass") };
  const body = herdRequest(lot, 12, [head, kilo, arroba], scale, { referenceId });
  const { reference, alternatives } = await compare(body);
  expect(reference?.grossCents).toBe(6364800);
  expect(alternatives).toEqual([
    estimated(head, 6300000, { pricedQuantity: "12", unit: "head" }),
    // Carcaça não diz o peso vivo.
    { offerId: kilo, status: "incomplete", unit: "kgLive", ...blank, missing: ["weight"] },
    estimated(arroba, 6364800, { pricedQuantity: "187.2", unit: "arroba" }),
  ]);
  for (const offer of [head, kilo, arroba]) {
    await refused(herdRequest(lot, 12, [yielding(offer)], scale), invalidInput);
  }
  await refused({ ...body, referenceYieldBps: 5200 }, invalidInput);

  // Pesada em conjunto, não se divide: só a conta por cabeça fica.
  const joint = { ...scale, weighedHeads: 12 };
  expect((await compare(herdRequest(lot, 12, [arroba], joint))).alternatives).toMatchObject([
    { pricedQuantity: "187.2", grossCents: 6364800 },
  ]);
  const part = await compare(herdRequest(lot, 6, [head, kilo, arroba], joint, { referenceId }));
  expect(part.reference).toMatchObject({ status: "incomplete", missing: ["weight"] });
  expect(part.alternatives).toMatchObject([
    { status: "estimate", grossCents: 3150000 },
    { status: "incomplete", ...blank, missing: ["weight"] },
    { status: "incomplete", ...blank, missing: ["weight"] },
  ]);
});

test("F18 CA2 • a carcaça estimada são 2.808 kg das 12 cabeças e 1.404 kg de 6, também só com a referência por arroba", async () => {
  const lot = await addHerd();
  const [kilo, arroba, again] = [await byKilo(), await byArroba(), await byArroba()];
  const referenceId = await addReference(beef("arroba", 34000));
  const byReference = { referenceId, referenceYieldBps: 5200 };
  const scale = { weight: weighed("5400"), weighedHeads: 12 };
  const carcass = async (...asked: Parameters<typeof herdRequest>) =>
    (await compare(herdRequest(...asked))).estimatedCarcassKg;
  expect(await carcass(lot, 12, [yielding(arroba)], scale)).toBe("2808");
  expect(await carcass(lot, 12, [], scale, byReference)).toBe("2808");
  expect(await carcass(lot, 12, [kilo], scale, byReference)).toBe("2808");
  // O mesmo rendimento repetido é um só, e a oferta por arroba sem ele não atrapalha.
  const same = [yielding(arroba), yielding(again)];
  expect(await carcass(lot, 12, same, scale, byReference)).toBe("2808");
  expect(await carcass(lot, 12, [arroba, yielding(again)], scale)).toBe("2808");
  expect(await carcass(lot, 6, [yielding(arroba)], scale)).toBe("1404");
  for (const basis of ["average", "sample_average"]) {
    const each = { weight: weighed("450", basis) };
    expect([basis, await carcass(lot, 6, [yielding(arroba)], each)]).toEqual([basis, "1404"]);
  }
  // 1.000 ÷ 3 × 50,75%. Pelas arrobas já arredondadas daria 169.17, e pelo peso vivo arredondado, 169.166.
  const third = { weight: weighed("1000"), weighedHeads: 3 };
  expect(await carcass(lot, 1, [yielding(arroba, 5075)], third)).toBe("169.167");
});

test("F18 CA2 • a carcaça estimada não depende da situação dos preços", async () => {
  const lot = await addHerd();
  const scale = { weight: weighed("5400") };
  for (const [status, more] of [
    ["hypothesis", { validThrough: null }],
    ["incomplete", { freight: { status: "unknown" } }],
    ["incomplete", { category: "Boi" }],
  ] as const) {
    const body = herdRequest(lot, 12, [yielding(await byArroba(more))], scale);
    const { alternatives, estimatedCarcassKg } = await compare(body);
    expect([alternatives[0]?.status, estimatedCarcassKg]).toEqual([status, "2808"]);
  }
  const referenceId = await addReference({ ...beef("arroba", 34000), validThrough: null });
  const more = { referenceId, referenceYieldBps: 5200 };
  const { reference, estimatedCarcassKg } = await compare(herdRequest(lot, 12, [], scale, more));
  expect([reference?.status, estimatedCarcassKg]).toEqual(["unverified", "2808"]);
});

test("F18 CA3 e CA9 • sem um peso vivo e um rendimento só, a carcaça estimada falta, e nunca vem nula", async () => {
  const lot = await addHerd();
  const [arroba, other] = [await byArroba(), await byArroba()];
  const referenceId = await addReference(beef("arroba", 34000));
  const live = { weight: weighed("5400") };
  const reference = { referenceId, referenceYieldBps: 5300 };
  const tank = await tankOf("20");
  for (const [name, body] of [
    ["sem rendimento", herdRequest(lot, 12, [arroba], live, { referenceId })],
    ["sem pesagem", herdRequest(lot, 12, [yielding(arroba)])],
    ["carcaça pesada", herdRequest(lot, 12, [arroba], { weight: weighed("2808", "carcass") })],
    ["ofertas diferentes", herdRequest(lot, 12, [yielding(arroba), yielding(other, 5300)], live)],
    ["referência diferente", herdRequest(lot, 12, [yielding(arroba)], live, reference)],
    ["café", request(await addLot("80"), "80", [await offerB()])],
    ["leite", tankRequest(tank, "20", [await milk(250)])],
  ] as const) {
    expect([name, "estimatedCarcassKg" in (await compare(body))]).toEqual([name, false]);
  }
});

test("F18 CA3 • sem rendimento só a arroba fica em aberto, e sem pesagem resta a conta por cabeça", async () => {
  const lot = await addHerd();
  const offers = [await byHead(), await byKilo(), await byArroba()] as const;
  const [head, kilo, arroba] = offers;
  const referenceId = await addReference(beef("arroba", 34000));
  const open = (offerId: string, unit: string, gap: string) => ({
    offerId,
    status: "incomplete",
    unit,
    ...blank,
    missing: [gap],
  });
  const scale = { weight: weighed("450", "average") };
  const live = await compare(herdRequest(lot, 12, [...offers], scale, { referenceId }));
  expect(live.reference).toMatchObject({ status: "incomplete", missing: ["yield"] });
  expect(live.alternatives).toEqual([
    estimated(head, 6300000, { pricedQuantity: "12", unit: "head" }),
    estimated(kilo, 6318000, { pricedQuantity: "5400", unit: "kgLive" }),
    open(arroba, "arroba", "yield"),
  ]);
  for (const last of [arroba, yielding(arroba)]) {
    const bare = await compare(herdRequest(lot, 12, [head, kilo, last], {}, { referenceId }));
    expect(bare.reference).toMatchObject({ status: "incomplete", missing: ["weight"] });
    expect(bare.alternatives).toEqual([
      estimated(head, 6300000, { pricedQuantity: "12", unit: "head" }),
      open(kilo, "kgLive", "weight"),
      open(arroba, "arroba", "weight"),
    ]);
  }
});

test("F18 CA4 • 13 de 12 elegíveis é recusa sem saldo, a reserva sai da conta, e clique duplo não muda nada", async () => {
  const lot = await addHerd("20");
  const offers = [await byHead(), await byKilo(), yielding(await byArroba())];
  const scale = { weight: weighed("450", "average") };
  // Também sem pesagem, e a oferta que não combina não esconde a falta.
  const other = await byHead({ category: "Boi" });
  for (const heads of [13, 20, 999999999999]) {
    await refused(herdRequest(lot, heads, offers, scale), insufficient, `${heads}`);
    await refused(herdRequest(lot, heads, [other]), insufficient, `${heads}`);
  }
  const body = herdRequest(lot, 12, offers, scale);
  const click = () => manager.send("POST", "/api/comparisons", { body });
  const before = await snapshot();
  const clicks = await Promise.all([click(), click()]);
  expect(await snapshot()).toEqual(before);
  for (const answer of clicks) {
    expect(answer.json<Result>().alternatives.map((item) => item.netCents)).toEqual([
      6300000, 6318000, 6364800,
    ]);
  }
  expect(await lotNow(lot.id)).toMatchObject({ version: 1, reserved: "0", physical: "20" });
  const now = await reserve(lot, 4);
  await refused(herdRequest(now, 9, offers, scale), insufficient);
  await compare(herdRequest(now, 8, offers, scale));
});

test("F18 CA5 • 251 kg de carcaça a R$ 340 por arroba: 16,733 arrobas e R$ 5.689,33", async () => {
  const lot = await addHerd("1", { eligibleHeads: 1 });
  const arroba = await byArroba();
  const referenceId = await addReference(beef("arroba", 34000));
  const scale = { weight: weighed("251", "carcass") };
  const found = await compare(herdRequest(lot, 1, [arroba], scale, { referenceId }));
  expect(found.reference?.grossCents).toBe(568933);
  expect(found.alternatives).toEqual([
    estimated(arroba, 568933, { pricedQuantity: "16.733", unit: "arroba" }),
  ]);
  // Meio centavo sobe, e um pouco menos que isso não.
  const cheap = await byArroba(beef("arroba", 1));
  for (const [kg, pricedQuantity, grossCents] of [
    ["7.5", "0.5", 1],
    ["7.499", "0.5", 0],
    ["0.001", "0", 0],
  ] as const) {
    const small = herdRequest(lot, 1, [cheap], { weight: weighed(kg, "carcass") });
    expect((await compare(small)).alternatives).toMatchObject([{ pricedQuantity, grossCents }]);
  }
});

test("F18 CA6 e CA8 • quem anotou a pesagem recebe só 403 nas 3 bases, e a gestão compara sem mudá-la", async () => {
  const { id } = await addHerd();
  const lia = farm.signedIn("lia").browser;
  const weight = weighed("450", "average");
  const operation = { kind: "weighing", lotId: id, heads: 12, unit: "head", weight };
  const entry = { occurredAt: "2026-06-08T17:30:00-03:00", day, operation };
  const added = await lia.command("/api/entries", entry);
  expect(added.statusCode).toBe(201);
  const reviews = `/api/entries/${added.json<Schemas["Receipt"]>().id}/reviews`;
  const approval = { expectedVersion: 1, decision: "approve" };
  expect((await manager.command(reviews, approval)).statusCode).toBe(200);

  const lot = await lotNow(id);
  expect(lot).toMatchObject({ definition: { weight }, weighedHeads: 12 });
  const offers = [await byHead(), await byKilo(), yielding(await byArroba())];
  for (const offer of offers) {
    const right = herdRequest(lot, 12, [offer], { weight });
    for (const body of [right, herdRequest(lot, 13, [offer]), herdRequest(lot, 1.5, [offer])]) {
      for (const person of ["lia", "beto"] as const) {
        await refused(body, forbidden, person, farm.signedIn(person).browser);
      }
    }
    expect((await compare(right)).alternatives).toMatchObject([{ status: "estimate" }]);
  }
});

test("F18 CA9 • elegíveis mudaram: a versão antiga é 409, e a nova só compara até o que sobrou", async () => {
  const lot = await addHerd();
  const head = await byHead();
  const body = herdRequest(lot, 12, [head]);
  await compare(body);
  const change = { day, kind: "eligible", eligibleHeads: 8, reason: "mismatch" };
  const changed = { expectedVersion: lot.version, ...change };
  expect((await manager.command(`/api/lots/${lot.id}/moves`, changed)).statusCode).toBe(201);
  await refused(body, versionConflict);
  await refused(herdRequest(lot, 8, [head]), versionConflict);
  const now = await lotNow(lot.id);
  expect(now.reserved).toBe("0");
  await refused(herdRequest(now, 9, [head]), insufficient);
  expect((await compare(herdRequest(now, 8, [head]))).alternatives).toMatchObject([
    { grossCents: 4200000 },
  ]);
});

test("F18 CA1 • pesagem de ontem e de hoje entra na conta, e a de amanhã é recusada, pelo dia da fazenda", async () => {
  const lot = await addHerd();
  const kilo = await byKilo({ validThrough: "2026-06-30" });
  const on = (weighedOn: string) =>
    herdRequest(lot, 12, [kilo], { weight: weighed("5400", "total_live", weighedOn) });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const weighedOn of ["2026-06-07", day]) await compare(on(weighedOn));
    await refused(on("2026-06-09"), futureDay);
    await refused({ ...on(day), asOf: "2026-06-09" }, futureDay);
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    await compare(on("2026-06-09"));
    await refused(on("2026-06-10"), futureDay);
  } finally {
    vi.useRealTimers();
  }
});

test("F18 CA1 e CA4 • sem abertura, sem elegíveis ou com cotação que não combina: 200, tudo nulo e os motivos", async () => {
  const unknown = { eligibleHeads: null };
  const scale = { weight: weighed("5400") };
  const late = { validThrough: null };
  for (const [quantity, definition, more, missing, status] of [
    [null, {}, {}, ["opening"], "incomplete"],
    ["12", unknown, {}, ["eligible"], "incomplete"],
    [null, unknown, late, ["opening", "eligible", "validity"], "unverified"],
    ["12", {}, { category: "Boi" }, ["category"], "incompatible"],
    ["12", {}, { market: "Sul da Bahia" }, ["market"], "incompatible"],
    ["12", {}, { price: litres }, ["product", "unit"], "incompatible"],
    [
      null,
      unknown,
      { price: litres, market: "Sul da Bahia", category: "Boi", ...late },
      ["product", "unit", "market", "category", "opening", "eligible", "validity"],
      "incompatible",
    ],
  ] as const) {
    const lot = await addHerd(quantity, definition);
    const offer = await byHead({ ...more, freight: extra(100) });
    const referenceId = await addReference({ ...beef("head", 525000), ...more });
    const found = await compare(herdRequest(lot, 6, [offer], scale, { referenceId }));
    const unit = "price" in more ? "litre" : "head";
    expect(found.alternatives).toEqual([
      { offerId: offer, status: "incomplete", unit, ...blank, missing },
    ]);
    expect(found.reference).toEqual({ referenceId, grossCents: null, asOf: day, status, missing });
    expect(found.coverage).toEqual({ calculated: false, excluded: missing });
  }
  // Todos os motivos de uma vez, também o que falta para a unidade do preço.
  const none = await addHerd("12", unknown);
  const arroba = await byArroba({ freight: { status: "unknown" }, ...late });
  expect((await compare(herdRequest(none, 6, [arroba], scale))).alternatives).toMatchObject([
    { ...blank, missing: ["eligible", "yield", "freight", "validity"] },
  ]);
});

test("F18 CA1 • categoria segue a regra do nome do lote, e qualidade não se compara no gado", async () => {
  const lot = await addHerd("12", { category: "Boi São João" });
  for (const [written, missing] of [
    [" BOI  são joão\n", []],
    ["Boi São João".normalize("NFD"), []],
    ["Boi Sao Joao", ["category"]],
  ] as const) {
    const offer = await byHead({ category: written, quality: "Outra" });
    expect((await compare(herdRequest(lot, 1, [offer]))).alternatives).toMatchObject([{ missing }]);
  }
});

test("F18 CA4 • recusas na ordem: formato, registro e rendimento, versão, dia e quantidade", async () => {
  const lot = await addHerd();
  const [head, kilo, arroba] = [await byHead(), await byKilo(), await byArroba()];
  const old = { ...lot, version: 9 };
  const late = { weight: weighed("5400", "total_live", "9999-12-31") };
  const missing = randomUUID();
  const wide = { ...late, weighedHeads: 1 };
  await refused(herdRequest(old, 13, [missing], wide), invalidInput);
  await refused(herdRequest(old, 13, [missing], late), invalidState);
  // Rendimento é só do preço por arroba.
  for (const offer of [head, kilo]) {
    await refused(herdRequest(old, 13, [yielding(offer)], late), invalidState);
    await refused(herdRequest(lot, 12, [yielding(offer)]), invalidState);
  }
  for (const unit of ["head", "kgLive"]) {
    const referenceId = await addReference(beef(unit, 1170));
    const rated = { referenceId, referenceYieldBps: 5200 };
    await refused(herdRequest(lot, 12, [], {}, rated), invalidState, unit);
  }
  await refused(herdRequest(old, 13, [yielding(arroba)], late), versionConflict);
  await refused(herdRequest(lot, 13, [yielding(arroba)], late), futureDay);
  await refused(herdRequest(lot, 13, [yielding(arroba)]), insufficient);
  // Id que não serve é 422, nunca 404.
  for (const [name, body] of Object.entries({
    "lote inexistente": herdRequest({ ...lot, id: missing }, 12, [head]),
    "lote de café": herdRequest(await addLot("80"), 12, [head]),
    "café em lote de gado": request(lot, "12", [head]),
    "referência no lugar de oferta": herdRequest(lot, 12, [await addReference()]),
  })) {
    await refused(body, invalidState, name);
  }
});

test("F18 CA4 • 1,5 cabeça, rendimento de 101% e pedido fora do formato são 400", async () => {
  const lot = await addHerd();
  const [head, arroba] = [await byHead(), await byArroba()];
  const weight = weighed("5400");
  const good = herdRequest(lot, 6, [head, yielding(arroba)], { weight, weighedHeads: 6 });
  await compare(good);
  const scaled = (scale: object) => herdRequest(lot, 6, [head], scale);
  const cases: Record<string, object> = {
    "contagem menor que as cabeças": scaled({ weight, weighedHeads: 5 }),
    "contagem menor, na carcaça": scaled({ weight: weighed("1", "carcass"), weighedHeads: 5 }),
    "contagem sem peso": scaled({ weighedHeads: 6 }),
    "contagem com média": scaled({ weight: weighed("450", "average"), weighedHeads: 6 }),
    "contagem com amostra": scaled({ weight: weighed("450", "sample_average"), weighedHeads: 6 }),
    "contagem quebrada": scaled({ weight, weighedHeads: 6.5 }),
    "contagem nula": scaled({ weight, weighedHeads: null }),
    "peso nulo": scaled({ weight: null }),
    "peso zero": scaled({ weight: weighed("0") }),
    "base desconhecida": scaled({ weight: weighed("1", "live") }),
    "dia que não existe": scaled({ weight: weighed("1", "total_live", "2026-06-31") }),
    "sacas no gado": scaled({ bags: "6" }),
    "rendimento no assunto": scaled({ yieldBps: 5200 }),
    "rendimento da referência sem referência": { ...good, referenceYieldBps: 5200 },
    "a mesma oferta com dois rendimentos": {
      ...good,
      offers: [yielding(arroba), yielding(arroba, 5400)],
    },
  };
  for (const heads of [0, -1, 1.5, 1e12, "6", null]) {
    cases[`cabeças ${heads}`] = herdRequest(lot, heads, [head]);
  }
  for (const yieldBps of [0, -1, 10001, 10100, 52.5, "5200", null]) {
    cases[`rendimento ${yieldBps}`] = herdRequest(lot, 6, [yielding(arroba, yieldBps)]);
  }
  for (const [name, body] of Object.entries(cases)) await refused(body, invalidInput, name);
});

test("F18 CA5 • acima do maior número do contrato a conta é 422, também só pela quantidade", async () => {
  const most = 999999999999;
  const lot = await addHerd(`${most}`, { eligibleHeads: most });
  const cheap = await byKilo(beef("kgLive", 1));
  const scale = (kg: string) => ({ weight: weighed(kg, "average") });
  expect((await compare(herdRequest(lot, most, [cheap], scale("1")))).alternatives).toMatchObject([
    { pricedQuantity: `${most}`, grossCents: most },
  ]);
  await refused(herdRequest(lot, most, [cheap], scale("2")), invalidState);
  await refused(herdRequest(lot, most, [await byHead()]), invalidState);
  const weight = weighed("999999999999.999");
  const [arroba, small] = [await byArroba(beef("arroba", 1)), { weight, weighedHeads: most }];
  const whole = herdRequest(lot, most, [yielding(arroba, 10000)], small);
  expect((await compare(whole)).alternatives).toMatchObject([
    { pricedQuantity: "66666666666.667", grossCents: 66666666667 },
  ]);
  // As arrobas ainda caberiam, e os quilos de carcaça não.
  await refused(herdRequest(lot, most, [yielding(arroba, 10000)], scale("2")), invalidState);
});

test("F19 CA1 • 20 L livres a R$ 2,50 e R$ 2,40: R$ 50 e R$ 48 sobre o tanque, com R$ 2 de diferença", async () => {
  const { tank } = await delivered();
  expect(tank).toMatchObject({ physical: "20", availableToSell: "20" });
  const [a, b] = [await milk(250), await milk(240)];
  const referenceId = await addReference({ price: litres });
  const body = tankRequest(tank, "20", [a, b], { referenceId });
  const found = await compare(body);
  // Nem mês nem litros em discussão: são da coleta, não do tanque.
  expect(found).toEqual({
    subject: body.subject,
    reference: { referenceId, grossCents: 5000, asOf: day, status: "current", missing: [] },
    alternatives: [
      estimated(a, 5000, { pricedQuantity: "20", unit: "litre" }),
      estimated(b, 4800, { pricedQuantity: "20", unit: "litre" }),
    ],
    computedAt: expect.any(String),
    coverage: { calculated: true, excluded: [] },
  });
  const [first, second] = found.alternatives;
  expect((first?.netCents ?? 0) - (second?.netCents ?? 0)).toBe(200);
});

test("F19 CA2 • 495 L aceitos de 500: R$ 1.237,50 brutos, R$ 1.262 líquidos, junho de 2026, vencimento 10/07 e 5 L à parte", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const [offer, referenceId] = [await settled(), await addReference({ price: litres })];
  const body = acceptedRequest(disputed, [offer], { referenceId });
  const expected = {
    subject: body.subject,
    reference: { referenceId, grossCents: 123750, asOf: day, status: "current", missing: [] },
    alternatives: [
      estimated(offer, 123750, {
        pricedQuantity: "495",
        unit: "litre",
        bonusCents: 4950,
        discountCents: 2500,
        netCents: 126200,
        expected: [{ dueOn: "2026-07-10", amountCents: 126200 }],
        referenceMonth: "2026-06",
      }),
    ],
    computedAt: expect.any(String),
    disputedLitres: "5",
    coverage: { calculated: true, excluded: [] },
  };
  expect(await compare(body)).toEqual(expected);
  // Os 5 L não voltam ao tanque. Resolver zera a discussão e não muda a conta.
  expect(await lotNow(tank.id)).toEqual({ ...tank, asOf: expect.any(String) });
  const resolved = await accept(disputed, "495", "resolve");
  const after = acceptedRequest(resolved, [offer], { referenceId });
  expect(await compare(after)).toEqual({
    ...expected,
    subject: after.subject,
    disputedLitres: "0",
  });
});

test("F19 CA2 • o mês é o da coleta, não o da consulta nem o do vencimento, e aceitar 0 L não cria parcela", async () => {
  const { id } = await tankOf("520");
  const collection = await collect(id, "2026-06-30");
  const july = { validThrough: "2026-07-31" };
  const offer = await milk(250, july);
  const none = await accept(collection, "0");
  const found = await compare(
    acceptedRequest(none, [offer, await settled(july)], { asOf: "2026-07-02" }),
  );
  expect(found.disputedLitres).toBe("500");
  expect(found.alternatives).toMatchObject([
    estimated(offer, 0, {
      pricedQuantity: "0",
      unit: "litre",
      expected: [],
      referenceMonth: "2026-06",
    }),
    { status: "estimate", grossCents: 0, netCents: 2450, referenceMonth: "2026-06" },
  ]);
});

test("F19 CA3 • sem aceite a conta fica em aberto com o motivo, e os 500 L coletados não aparecem", async () => {
  const { collection } = await delivered();
  const referenceId = await addReference({ price: litres });
  const offer = await settled();
  const late = await settled({ freight: { status: "unknown" }, validThrough: null });
  const other = await settled({ market: "Sul da Bahia", quality: "Outra" });
  const body = acceptedRequest(collection, [offer, late, other], { referenceId });
  const open = (offerId: string, ...missing: string[]) => ({
    offerId,
    status: "incomplete",
    unit: "litre",
    ...blank,
    missing,
    referenceMonth: "2026-06",
  });
  const missing = ["acceptance"];
  expect(await compare(body)).toEqual({
    subject: body.subject,
    reference: { referenceId, grossCents: null, asOf: day, status: "incomplete", missing },
    alternatives: [
      open(offer, "acceptance"),
      open(late, "acceptance", "freight", "validity"),
      open(other, "market", "acceptance"),
    ],
    computedAt: expect.any(String),
    coverage: { calculated: false, excluded: missing },
  });
});

test("F19 CA3 e CA8 • 21 L de 20 é recusa sem saldo, e mudar o aceite pede nova leitura da coleta", async () => {
  const { tank, collection } = await delivered();
  const offer = await milk(250);
  for (const wanted of ["20.001", "21", "500"]) {
    await refused(tankRequest(tank, wanted, [offer]), insufficient, wanted);
  }
  await compare(acceptedRequest(collection, [offer]));
  const disputed = await accept(collection, "495");
  await refused(acceptedRequest(collection, [offer]), versionConflict);
  await compare(acceptedRequest(disputed, [offer]));
  const again = await accept(disputed, "490");
  await refused(acceptedRequest(disputed, [offer]), versionConflict);
  expect((await compare(acceptedRequest(again, [offer]))).alternatives).toMatchObject([
    { pricedQuantity: "490", grossCents: 122500 },
  ]);
  // O aceite não mexe no tanque: a leitura dele ainda vale.
  await compare(tankRequest(tank, "20", [offer]));
});

test("F19 CA4 • repetir as duas consultas não muda nada: 20 L no tanque, 1 coleta, 0 reservas", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const [offer, deal] = [await milk(250), await settled()];
  for (let time = 0; time < 2; time++) {
    const free = await compare(tankRequest(tank, "20", [offer]));
    const done = await compare(acceptedRequest(disputed, [deal]));
    // Cada base com a sua conta, sem soma.
    expect([free.alternatives[0]?.netCents, done.alternatives[0]?.netCents]).toEqual([
      5000, 126200,
    ]);
  }
  expect(await lotNow(tank.id)).toMatchObject({
    version: tank.version,
    physical: "20",
    reserved: "0",
  });
  expect(await collectionOf(tank.id)).toEqual(disputed);
});

test("F19 CA5 e CA7 • quem anotou a coleta recebe só 403 no tanque e no aceito, e o registro segue com 500 L", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const offers = [await settled()];
  const right = acceptedRequest(disputed, offers);
  const lia = farm.signedIn("lia").browser;
  for (const body of [
    right,
    acceptedRequest(collection, offers),
    { ...right, subject: { ...right.subject, litres: "500" } },
    tankRequest(tank, "20", offers),
    tankRequest(tank, "21", offers),
  ]) {
    for (const person of ["lia", "beto"] as const) {
      await refused(body, forbidden, person, farm.signedIn(person).browser);
    }
    await refused(body, unauthenticated, "sem sessão", farm.browser());
  }
  const entry = await lia.send("GET", `/api/entries/${collection.entryId}`);
  expect(entry.json()).toMatchObject({ operation: { quantity: "500" } });
});

test("F19 CA8 • litres junto do aceito, rendimento em leite e pedido fora do formato são 400", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const offer = await milk(250);
  const settlement = acceptedRequest(disputed, [offer]);
  const free = tankRequest(tank, "20", [offer]);
  const { litres: _, ...bare } = free.subject;
  const cases: Record<string, object> = {
    "aceito com lote": {
      ...settlement,
      subject: { ...settlement.subject, lotId: tank.id, lotVersion: tank.version },
    },
    "coleta sem versão": {
      ...settlement,
      subject: { product: "milk", source: "accepted", collectionId: disputed.id },
    },
    "coleta com id errado": acceptedRequest({ ...disputed, id: "coleta-1" }, [offer]),
    "tanque sem litros": { ...free, subject: bare },
    "tanque com coleta": { ...free, subject: { ...free.subject, collectionId: disputed.id } },
    "sem fonte": { ...free, subject: { ...free.subject, source: undefined } },
    "fonte desconhecida": { ...free, subject: { ...free.subject, source: "collected" } },
    "rendimento no tanque": { ...free, offers: [yielding(offer)] },
    "rendimento no aceito": { ...settlement, offers: [yielding(offer)] },
    "rendimento na referência": { ...free, referenceId: offer, referenceYieldBps: 5200 },
    "sem oferta nem referência": { ...settlement, offers: [] },
  };
  for (const wanted of ["500", "495", null]) {
    const subject = { ...settlement.subject, litres: wanted };
    cases[`aceito com ${wanted} litros`] = { ...settlement, subject };
  }
  for (const wanted of ["0", "-1", "1.2345", "1,5", 20, null]) {
    cases[`tanque com ${wanted} litros`] = tankRequest(tank, wanted, [offer]);
  }
  for (const [name, body] of Object.entries(cases)) await refused(body, invalidInput, name);
  expect((await compare(settlement)).alternatives).toMatchObject([{ grossCents: 123750 }]);
  // Em outra caixa, a mesma coleta ainda é encontrada.
  await compare(acceptedRequest({ ...disputed, id: disputed.id.toUpperCase() }, [offer]));
});

test("F19 CA3 • recusas na ordem: formato, registro, versão, dia e quantidade", async () => {
  const { tank, collection } = await delivered();
  const [offer, missing] = [await milk(250), randomUUID()];
  const late = { asOf: "9999-12-31" };
  const old = { ...tank, version: largest };
  await refused(tankRequest(old, "21", [missing, missing], late), invalidInput);
  await refused(tankRequest(old, "21", [missing], late), invalidState);
  await refused(tankRequest(old, "21", [offer], late), versionConflict);
  await refused(tankRequest(tank, "21", [offer], late), futureDay);
  await refused(tankRequest(tank, "21", [offer]), insufficient);

  const next = { ...collection, version: largest };
  await refused(acceptedRequest(next, [missing], late), invalidState);
  await refused(acceptedRequest(next, [offer], late), versionConflict);
  await refused(acceptedRequest(collection, [offer], late), futureDay);
  // Id que não serve é 422, nunca 404.
  const referenceId = await addReference({ price: litres });
  const herd = await byHead();
  for (const [name, body] of Object.entries({
    "coleta inexistente": acceptedRequest({ id: missing, version: 1 }, [offer]),
    "tanque no lugar de coleta": acceptedRequest(tank, [offer]),
    "apontamento no lugar de coleta": acceptedRequest({ id: collection.entryId, version: 1 }, [
      offer,
    ]),
    "coleta no lugar de tanque": tankRequest({ ...tank, id: collection.id }, "20", [offer]),
    "tanque inexistente": tankRequest({ ...tank, id: missing }, "20", [offer]),
    "café em tanque": request(tank, "20", [offer]),
    "referência no lugar de oferta": acceptedRequest(collection, [referenceId]),
    "oferta no lugar de referência": acceptedRequest(collection, [], { referenceId: offer }),
  })) {
    await refused(body, invalidState, name);
  }
  // Oferta de outro produto não é recusa: responde sem valores e com o motivo.
  expect((await compare(tankRequest(tank, "20", [herd]))).alternatives).toMatchObject([
    { ...blank, missing: ["product", "unit"] },
  ]);
});

test("F19 CA3 • consulta de hoje é aceita e a de amanhã é recusada, também sobre a coleta", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const offer = await milk(250, { validThrough: "2026-06-30" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const make of [
      (asOf: string) => tankRequest(tank, "20", [offer], { asOf }),
      (asOf: string) => acceptedRequest(disputed, [offer], { asOf }),
    ]) {
      for (const asOf of ["2026-06-07", day]) await compare(make(asOf));
      await refused(make("2026-06-09"), futureDay);
    }
  } finally {
    vi.useRealTimers();
  }
});

test("F19 CA3 • coleta que deixou de valer é 422, e tanque sem abertura responde 200 com o motivo", async () => {
  const { collection } = await delivered();
  const offer = await milk(250);
  // Ligada a outro apontamento, a retirada deixa de contar.
  const originalId = await withdraw(collection.lotId, "10");
  const undo = { expectedVersion: 2, decision: "duplicate", originalId };
  const undone = await manager.command(`/api/entries/${collection.entryId}/reviews`, undo);
  expect([undone.body, undone.statusCode]).toEqual([undone.body, 200]);
  await refused(acceptedRequest(collection, [offer]), invalidState);

  const empty = await tankOf(null);
  expect((await compare(tankRequest(empty, "20", [offer]))).alternatives).toEqual([
    { offerId: offer, status: "incomplete", unit: "litre", ...blank, missing: ["opening"] },
  ]);
});

test("F19 CA1 • no leite, qualidade e categoria não se comparam, e a praça é a do tanque", async () => {
  const { tank, collection } = await delivered();
  const disputed = await accept(collection, "495");
  const same = await milk(250, {
    market: ` ${market.toUpperCase()} `,
    quality: "X",
    category: "Y",
  });
  const away = await milk(250, { market: "Sul da Bahia" });
  for (const body of [
    tankRequest(tank, "20", [same, away]),
    acceptedRequest(disputed, [same, away]),
  ]) {
    expect((await compare(body)).alternatives).toMatchObject([
      { status: "estimate", missing: [] },
      { status: "incomplete", ...blank, missing: ["market"] },
    ]);
  }
});
