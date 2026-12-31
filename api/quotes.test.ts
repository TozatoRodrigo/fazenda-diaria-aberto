import { randomUUID } from "node:crypto";
import { Socket } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm, startApi } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Page = Schemas["QuotePage"];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const invalid = [400, { code: "INVALID_INPUT" }];
const incompatible = [422, { code: "INCOMPATIBLE_UNIT" }];
const day = "2026-06-08";
const june = { from: "2026-06-01", to: "2026-06-30" };

const coffee = (unitPriceCents: unknown, unit = "bag60kg") => ({
  product: "coffee",
  unit,
  unitPriceCents,
});
const shares = (...parts: number[]) =>
  parts.map((shareBps, index) => ({ dueOn: `2026-0${index + 7}-08`, shareBps }));
const reference = (more: object = {}) => ({
  kind: "reference",
  source: "Referência fictícia ES",
  market: "Interior do ES",
  quotedOn: day,
  validThrough: "2026-06-15",
  category: "Conilon beneficiado",
  price: coffee(83000),
  conditions: "Tipo 7, umidade de 12%",
  quality: "Tipo A",
  ...more,
});
const offer = (buyerAlias: unknown, more: object = {}) => ({
  ...reference({ source: "Oferta fictícia", price: coffee(84000) }),
  kind: "offer",
  buyerAlias,
  paymentSchedule: shares(10000),
  freight: { status: "included" },
  commission: { status: "none" },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
  ...more,
});
const without = (body: object, field: string) =>
  Object.fromEntries(Object.entries(body).filter(([name]) => name !== field));

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;
const config = isolatedConfig(12);

beforeAll(async () => {
  farm = await openFarm(config);
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("quotes");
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
const save = (body: object, key?: string) => manager.command("/api/quotes", body, key);
async function add(body: object) {
  const created = await save(body);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Schemas["Receipt"]>().id;
}
const ask = (body: object = june, who = manager) =>
  who.send("POST", "/api/quotes/search", { body });
async function search(body: object = {}) {
  const response = await ask({ ...june, ...body });
  expect([response.body, response.statusCode]).toEqual([response.body, 200]);
  return response.json<Page>();
}
const ids = async (body: object) => (await search(body)).items.map(({ id }) => id);
async function refuseAll(cases: Record<string, object>, expected: unknown[] = invalid) {
  const before = await census();
  for (const [name, body] of Object.entries(cases)) {
    const refused = await save(body);
    expect([name, refused.statusCode, refused.json()]).toEqual([name, ...expected]);
  }
  expect(await census()).toEqual(before);
}

test("F16 CA1 • sem preços cadastrados a busca vem vazia, com a hora da consulta", async () => {
  const page = await search();
  expect(page).toEqual({ items: [], nextCursor: null, asOf: expect.stringMatching(instant) });
  expect(Math.abs(Date.parse(page.asOf) - Date.now())).toBeLessThan(5000);
});

test("F16 CA2 • R$ 830 por saca em 08/06 é 1 referência sem comprador e sem venda", async () => {
  const created = await save(reference());
  expect(created.statusCode).toBe(201);
  const receipt = created.json<Schemas["Receipt"]>();
  expect(receipt).toEqual({
    id: expect.stringMatching(uuid),
    version: 1,
    receivedAt: expect.stringMatching(instant),
  });
  // Sem hora da consulta, vale a da chegada, separada do dia do preço.
  expect((await search()).items).toEqual([
    { id: receipt.id, data: reference(), state: "expired", consultedAt: receipt.receivedAt },
  ]);
  expect(await census()).toEqual({ commands: 1, quotes: 1 });
});

test("F16 CA2 • a hora da consulta informada volta em UTC e não muda a data do preço", async () => {
  await add(reference({ consultedAt: "2026-06-09T22:30:00-03:00" }));
  const consultedAt = "2026-06-10T01:30:00.000Z";
  expect((await search()).items).toMatchObject([
    { consultedAt, data: { quotedOn: day, consultedAt } },
  ]);
  await refuseAll({
    "sem fuso": reference({ consultedAt: "2026-06-09T22:30:00" }),
    "hora que não existe": reference({ consultedAt: "2026-06-09T25:30:00Z" }),
  });
});

test("F16 CA2 • a consulta vai até hoje na fazenda, comparada por dia, e a recusa não gasta a chave", async () => {
  const [key, lateKey] = [randomUUID(), randomUUID()];
  const today = reference({ consultedAt: "2026-06-10T02:59:59.999Z" });
  const tomorrow = offer("A", { consultedAt: "2026-06-10T03:00:00.000Z" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Fim do dia 08 na fazenda: o dia 09 ainda é amanhã.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    const early = await save(today, key);
    expect([early.statusCode, early.json()]).toEqual([422, { code: "FUTURE_DAY" }]);
    expect(await census()).toEqual({});

    // Começo do dia 09: vale qualquer hora dele, e o dia 10 é recusado.
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    const accepted = await save(today, key);
    expect(accepted.statusCode).toBe(201);
    const refused = await save(tomorrow, lateKey);
    expect([refused.statusCode, refused.json()]).toEqual([422, { code: "FUTURE_DAY" }]);
    expect(await census()).toEqual({ commands: 1, quotes: 1 });

    vi.setSystemTime("2026-06-10T03:00:00.000Z");
    expect((await save(tomorrow, lateKey)).statusCode).toBe(201);

    // O pedido já aceito devolve o recibo antes da regra, mesmo que o relógio volte.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    const repeated = await save(today, key);
    expect([repeated.statusCode, repeated.json()]).toEqual([200, accepted.json()]);
    expect(await census()).toEqual({ commands: 2, quotes: 2 });

    // Preço futuro, consultado antes do dia dele, continua aceito.
    await add(reference({ quotedOn: "2026-06-12", consultedAt: "2026-06-08T12:00:00Z" }));
  } finally {
    vi.useRealTimers();
  }
});

test("F16 CA3 • produto, período e comprador A trazem só A, e a nova oferta preserva a anterior", async () => {
  const first = await add(offer("A"));
  await add(offer("B", { price: coffee(82500) }));
  await add(offer("Antônio"));
  await add(reference());
  const milk = await add(
    offer("A", { price: { product: "milk", unit: "litre", unitPriceCents: 210 } }),
  );
  const filter = { product: "coffee", buyerAlias: "A" };
  const [before, ...others] = (await search(filter)).items;
  expect([before?.id, others]).toEqual([first, []]);
  const second = await add(offer("A", { price: coffee(85000) }));
  const { items } = await search(filter);
  expect(items.map(({ id }) => id)).toEqual([second, first]);
  expect(items[1]).toEqual(before);
  expect(items[0]?.data.price.unitPriceCents).toBe(85000);
  expect(await ids({ product: "milk" })).toEqual([milk]);
  expect(await ids({ product: "beef" })).toEqual([]);
  expect(await ids({ buyerAlias: "A" })).toEqual([second, milk, first]);
});

test("F16 CA3 • o apelido casa inteiro, sem distinguir maiúsculas nem a forma do acento", async () => {
  // A comparação do banco é byte a byte, então o idioma dele não ajuda nem atrapalha.
  const { rows } = await pool.query(
    `SELECT collation_name FROM information_schema.columns
     WHERE table_name = 'quotes' AND column_name = 'buyer_key'`,
  );
  expect(rows).toEqual([{ collation_name: "C" }]);
  const id = await add(offer("Élio Conceição"));
  for (const buyerAlias of [
    "Élio Conceição",
    "élio conceição",
    "ÉLIO CONCEIÇÃO",
    "ÉLIO CONCEIÇÃO".normalize("NFD"),
    " Élio Conceição ",
  ]) {
    expect([buyerAlias, await ids({ buyerAlias })]).toEqual([buyerAlias, [id]]);
  }
  for (const buyerAlias of ["Élio", "É", "Conceição", "Elio Conceicao", "%", "Élio_Conceição"]) {
    expect([buyerAlias, await ids({ buyerAlias })]).toEqual([buyerAlias, []]);
  }
  // O apelido volta como foi escrito.
  expect((await search()).items).toMatchObject([{ data: { buyerAlias: "Élio Conceição" } }]);
});

test("F16 CA3 • o período usa a data do preço, com o primeiro e o último dia incluídos", async () => {
  // A consulta de todos é no mesmo dia: filtrar por ela traria todos ou nenhum.
  for (const quotedOn of ["2026-06-07", day, "2026-06-10", "2026-06-11", day]) {
    await add(offer("A", { quotedOn, consultedAt: "2026-06-12T12:00:00Z" }));
  }
  const days = async (from: string, to: string) =>
    (await search({ from, to })).items.map(({ data }) => data.quotedOn);
  expect(await days(day, "2026-06-10")).toEqual(["2026-06-10", day, day]);
  expect(await days("2026-06-11", "2026-06-11")).toEqual(["2026-06-11"]);
  expect(await days("2026-06-09", "2026-06-09")).toEqual([]);
  expect(await days("2026-06-12", "2026-06-12")).toEqual([]);
  const reversed = await ask({ from: "2026-06-10", to: day });
  expect([reversed.statusCode, reversed.json()]).toEqual(invalid);
});

test("F16 CA3 • a paginação mantém a ordem, sem repetir nem pular, e o cursor só serve ao mesmo filtro", async () => {
  for (const quotedOn of [day, "2026-06-10", day, "2026-06-09", day]) {
    await add(offer("A", { quotedOn }));
  }
  const filter = { ...june, product: "coffee", buyerAlias: "A" };
  const all = await search(filter);
  expect(all.nextCursor).toBeNull();
  const found: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await search({ ...filter, limit: 2, ...(cursor && { cursor }) });
    found.push(...page.items.map(({ id }) => id));
    sizes.push(page.items.length);
    cursor = page.nextCursor;
  } while (cursor && sizes.length < 5);
  expect(sizes).toEqual([2, 2, 1]);
  expect(found).toEqual(all.items.map(({ id }) => id));
  expect(all.items.map(({ data }) => data.quotedOn)).toEqual([
    "2026-06-10",
    "2026-06-09",
    day,
    day,
    day,
  ]);

  const { nextCursor } = await search({ ...filter, limit: 2 });
  if (!nextCursor) throw new Error("Cursor ausente.");
  expect((await search({ ...filter, buyerAlias: "a", cursor: nextCursor })).items).toHaveLength(3);
  for (const other of [
    { from: "2026-06-02" },
    { to: "2026-06-29" },
    { product: "beef" },
    { buyerAlias: "B" },
    { cursor: "nao-existe" },
  ]) {
    const refused = await ask({ ...filter, cursor: nextCursor, ...other });
    expect([other, refused.statusCode, refused.json()]).toEqual([other, ...invalid]);
  }
});

test("F16 CA3 • incluído, nenhum, extra e desconhecido voltam como foram informados", async () => {
  const discount = (charge: object) => [{ label: "Umidade", charge }];
  for (const terms of [
    ...(["included", "none"] as const).map((status) => ({
      freight: { status },
      commission: { status },
      bonusCents: 0,
      bonusStatus: status,
      discounts: discount({ status }),
    })),
    {
      freight: { status: "extra", amountCents: 160000 },
      commission: { status: "extra", rateBps: 100 },
      bonusCents: Number.MAX_SAFE_INTEGER,
      bonusStatus: "extra",
      discounts: discount({ status: "extra", amountCents: 1200 }),
    },
    {
      freight: { status: "unknown" },
      commission: { status: "unknown" },
      bonusCents: null,
      bonusStatus: "unknown",
      discounts: discount({ status: "unknown" }),
    },
  ]) {
    const body = offer("A", { ...terms, paymentSchedule: shares(3333, 3333, 3334) });
    const id = await add(body);
    expect((await search({ limit: 1 })).items).toMatchObject([{ id, data: body }]);
  }
  const plain = without(offer("A", { bonusCents: 500 }), "bonusStatus");
  await add(plain);
  expect((await search({ limit: 1 })).items[0]?.data).toEqual(plain);

  await refuseAll({
    "valor sem dizer extra": offer("A", { freight: { status: "included", amountCents: 100 } }),
    "extra sem valor": offer("A", { freight: { status: "extra" } }),
    "extra de zero": offer("A", { freight: { status: "extra", amountCents: 0 } }),
    "comissão extra sem taxa": offer("A", { commission: { status: "extra" } }),
    "comissão acima de 100%": offer("A", { commission: { status: "extra", rateBps: 10001 } }),
    "desconto extra sem valor": offer("A", { discounts: discount({ status: "extra" }) }),
    "bônus com valor e nenhum": offer("A", { bonusCents: 5000 }),
    "bônus com valor e incluído": offer("A", { bonusCents: 5000, bonusStatus: "included" }),
    "bônus zero e extra": offer("A", { bonusStatus: "extra" }),
    "bônus vazio e extra": offer("A", { bonusCents: null, bonusStatus: "extra" }),
    "bônus vazio e incluído": offer("A", { bonusCents: null, bonusStatus: "included" }),
    "bônus zero e desconhecido": offer("A", { bonusStatus: "unknown" }),
  });
});

test("F16 CA4 • 99%, preço negativo, litro para conilon e validade anterior gravam 0", async () => {
  await refuseAll({
    "60% e 39%": offer("A", { paymentSchedule: shares(6000, 3900) }),
    "60% e 41%": offer("A", { paymentSchedule: shares(6000, 4100) }),
    "99,99%": offer("A", { paymentSchedule: shares(9999) }),
    "oferta negativa": offer("A", { price: coffee(-1) }),
    "referência negativa": reference({ price: coffee(-1) }),
    "preço zero": reference({ price: coffee(0) }),
    "oferta com validade anterior": offer("A", { validThrough: "2026-06-07" }),
    "referência com validade anterior": reference({ validThrough: "2026-06-07" }),
  });
  await refuseAll(
    {
      "oferta em litro": offer("A", { price: coffee(83000, "litre") }),
      "referência em litro": reference({ price: coffee(83000, "litre") }),
    },
    incompatible,
  );
  await add(reference({ validThrough: day }));
});

test("F16 CA4 • parcela que vence na véspera do preço grava 0, e no mesmo dia é aceita", async () => {
  const schedule = (...days: string[]) =>
    offer("A", { paymentSchedule: days.map((dueOn) => ({ dueOn, shareBps: 5000 })) });
  await refuseAll({
    "primeira na véspera": schedule("2026-06-07", "2026-07-08"),
    "segunda na véspera": schedule(day, "2026-06-07"),
  });
  await add(schedule(day, day));
});

test("F16 CA4 • unidade que não serve ao produto é regra, depois do formato e da chave", async () => {
  const price = (product: string, unit: string) =>
    reference({ price: { product, unit, unitPriceCents: 100 } });
  const units = {
    coffee: ["kgHarvest", "head", "kgLive", "arroba", "litre"],
    beef: ["kgHarvest", "bag60kg", "litre"],
    milk: ["kgHarvest", "bag60kg", "head", "kgLive", "arroba"],
  };
  await refuseAll(
    Object.fromEntries(
      Object.entries(units).flatMap(([product, wrong]) =>
        wrong.map((unit) => [`${product} ${unit}`, price(product, unit)]),
      ),
    ),
    incompatible,
  );
  await refuseAll({
    "unidade que não existe": price("coffee", "sack"),
    "produto que não existe": price("soy", "bag60kg"),
    "formato antes da regra": reference({
      price: coffee(83000, "litre"),
      validThrough: "2026-06-07",
    }),
  });

  const key = randomUUID();
  const wrong = reference({ price: coffee(83000, "litre") });
  const refused = await save(wrong, key);
  expect([refused.statusCode, refused.json()]).toEqual(incompatible);
  expect((await save(reference(), key)).statusCode).toBe(201);
  const conflict = await save(wrong, key);
  expect([conflict.statusCode, conflict.json()]).toEqual([409, { code: "KEY_CONFLICT" }]);
  expect(await census()).toEqual({ commands: 1, quotes: 1 });
});

test("F16 CA4 • corrigir para 60% e 40% e salvar duas vezes resulta em 1 proposta", async () => {
  const key = randomUUID();
  const fixed = offer("A", { paymentSchedule: shares(6000, 4000) });
  const refused = await save(offer("A", { paymentSchedule: shares(6000, 3900) }), key);
  expect(refused.statusCode).toBe(400);
  // A recusa não gasta a chave.
  const both = await Promise.all([save(fixed, key), save(fixed, key)]);
  expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([200, 201]);
  expect(both[0]?.json()).toEqual(both[1]?.json());
  const reordered = await save(Object.fromEntries(Object.entries(fixed).reverse()), key);
  expect([reordered.statusCode, reordered.json()]).toEqual([200, both[0]?.json()]);
  const other = await save(offer("A", { price: coffee(90000) }), key);
  expect([other.statusCode, other.json()]).toEqual([409, { code: "KEY_CONFLICT" }]);
  expect(await census()).toEqual({ commands: 1, quotes: 1 });
  expect((await search()).items).toMatchObject([{ data: fixed }]);
});

test("F16 CA5 • válido, vencido, futuro e sem validade ficam separados pelo dia da fazenda", async () => {
  const quote = (quotedOn: string, validThrough: string | null) =>
    add(offer("A", { quotedOn, validThrough }));
  const oneDay = await quote(day, day);
  const later = await quote("2026-06-09", "2026-06-10");
  const old = await quote("2026-06-01", null);
  const upcoming = await quote("2026-06-20", null);
  const states = async () =>
    Object.fromEntries((await search()).items.map(({ id, state }) => [id, state]));
  const unverified = { [old]: "unverified", [upcoming]: "unverified" };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const [now, first, second] of [
      ["2026-06-08T02:59:59.999Z", "future", "future"],
      ["2026-06-08T03:00:00.000Z", "valid", "future"],
      ["2026-06-09T02:59:59.999Z", "valid", "future"],
      ["2026-06-09T03:00:00.000Z", "expired", "valid"],
      ["2026-06-11T03:00:00.000Z", "expired", "expired"],
    ] as const) {
      vi.setSystemTime(now);
      expect([now, await states()]).toEqual([
        now,
        { [oneDay]: first, [later]: second, ...unverified },
      ]);
      expect((await search()).asOf).toBe(now);
    }
  } finally {
    vi.useRealTimers();
  }
});

test("F16 CA5 • as ofertas digitadas permanecem quando o aplicativo abre de novo", async () => {
  await add(offer("A"));
  const { items } = await search();
  const reopened = await startApi(farm.db, config);
  try {
    const response = await reopened.inject({
      method: "POST",
      url: "/api/quotes/search",
      headers: {
        host: new URL(config.origin).host,
        origin: config.origin,
        cookie: manager.cookieHeader(),
        "x-csrf-token": manager.csrf,
      },
      payload: june,
    });
    expect(response.json<Page>().items).toEqual(items);
  } finally {
    await reopened.close();
  }
});

test("F16 CA6 e CA8 • a equipe recebe 403 sem valor, apelido ou contagem, sem o corpo ser lido", async () => {
  await add(offer("A"));
  await add(offer("B"));
  const before = await census();
  for (const person of ["lia", "beto"] as const) {
    const { browser } = farm.signedIn(person);
    for (const [url, body] of [
      ["/api/quotes", offer("C")],
      ["/api/quotes", reference()],
      ["/api/quotes/search", { ...june, buyerAlias: "A" }],
      ["/api/quotes/search", { ...june, buyerAlias: "Ninguém" }],
    ] as const) {
      for (const payload of [JSON.stringify(body), "{", "{}"]) {
        const refused = await browser.send("POST", url, {
          headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
          body: payload,
        });
        expect([person, url, payload, refused.statusCode, refused.body]).toEqual([
          person,
          url,
          payload,
          403,
          '{"code":"FORBIDDEN"}',
        ]);
      }
    }
  }
  expect(await census()).toEqual(before);
  expect((await search()).items).toHaveLength(2);
});

test("F16 CA8 • sem sessão ou com ela vencida dá 401, sem CSRF dá 403, e o recibo não volta", async () => {
  const key = randomUUID();
  expect((await save(offer("A"), key)).statusCode).toBe(201);
  const before = await census();
  const attempt = async (who: Browser, headers = {}) => {
    const replies = [];
    for (const [url, body] of [
      ["/api/quotes", offer("A")],
      ["/api/quotes/search", june],
    ] as const) {
      const reply = await who.send("POST", url, {
        body,
        headers: { "idempotency-key": key, ...headers },
      });
      replies.push([reply.statusCode, reply.json()]);
    }
    return replies;
  };
  const twice = (status: number, code: string) => Array(2).fill([status, { code }]);
  expect(await attempt(farm.browser())).toEqual(twice(401, "UNAUTHENTICATED"));
  expect(await attempt(manager, { "x-csrf-token": "x" })).toEqual(twice(403, "FORBIDDEN"));
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  expect(await attempt(manager)).toEqual(twice(401, "UNAUTHENTICATED"));
  expect(await census()).toEqual(before);
});

test("F16 CA9 • origem com cara de endereço volta como texto, com 0 consultas", async () => {
  const request = vi.spyOn(globalThis, "fetch");
  const connect = vi.spyOn(Socket.prototype, "connect");
  try {
    for (const source of [
      "https://precos.invalid/cotacao?fazenda=1&x=<b>2</b>",
      "javascript:alert(1)",
      "//precos.invalid",
    ]) {
      const id = await add(reference({ source }));
      expect((await search({ limit: 1 })).items).toMatchObject([{ id, data: { source } }]);
    }
    expect(request).not.toHaveBeenCalled();
    // Só o próprio banco pode ser procurado.
    for (const [target] of connect.mock.calls) expect(target).toBe(config.databasePort);
  } finally {
    request.mockRestore();
    connect.mockRestore();
  }
});

test("F16 CA9 • comprador na referência, ou oferta sem comprador, recebe 400 e grava 0", async () => {
  await refuseAll({
    "referência com comprador": reference({ buyerAlias: "A" }),
    "referência com comprador nulo": reference({ buyerAlias: null }),
    "referência com parcelas": reference({ paymentSchedule: shares(10000) }),
    "oferta sem comprador": without(offer("A"), "buyerAlias"),
    "oferta com comprador nulo": offer(null),
    "oferta com comprador vazio": offer(""),
    "oferta com comprador em branco": offer("  "),
  });
});

test("F16 CA4 e CA9 • dado fora do contrato recebe 400 e grava 0, e o limite é aceito", async () => {
  await refuseAll({
    vazio: {},
    "sem praça": without(reference(), "market"),
    "sem validade informada": without(reference(), "validThrough"),
    "campo a mais": reference({ total: 1 }),
    "tipo que não existe": reference({ kind: "sale" }),
    "dia que não existe": reference({ quotedOn: "2026-06-31" }),
    "preço em texto": reference({ price: coffee("83000") }),
    "preço quebrado": reference({ price: coffee(83000.5) }),
    "preço acima do máximo": reference({ price: coffee(2 ** 53) }),
    "origem com 101": reference({ source: "o".repeat(101) }),
    "condições com 301": reference({ conditions: "c".repeat(301) }),
    "caractere nulo": reference({ conditions: "a\0b" }),
    "apelido com 61": offer("a".repeat(61)),
    "sem parcela": offer("A", { paymentSchedule: [] }),
    "parcela de 0%": offer("A", { paymentSchedule: shares(0, 10000) }),
    "121 parcelas": offer("A", {
      paymentSchedule: Array.from({ length: 121 }, () => ({ dueOn: day, shareBps: 1 })),
    }),
    "21 descontos": offer("A", {
      discounts: Array(21).fill({ label: "Umidade", charge: { status: "none" } }),
    }),
  });
  const noKey = await manager.send("POST", "/api/quotes", { body: reference() });
  expect([noKey.statusCode, noKey.json()]).toEqual([400, { code: "INVALID_KEY" }]);
  for (const body of [
    {},
    { from: day },
    { ...june, limit: 0 },
    { ...june, limit: 51 },
    { ...june, product: "soy" },
    { ...june, buyerAlias: " " },
    { ...june, to: "2026-06-31" },
    { ...june, kind: "offer" },
  ]) {
    const refused = await ask(body);
    expect([body, refused.statusCode, refused.json()]).toEqual([body, ...invalid]);
  }
  expect(await census()).toEqual({});

  const largest = offer("ã".repeat(60), {
    source: "🙂".repeat(100),
    market: "ç".repeat(80),
    category: "é".repeat(80),
    conditions: "ô".repeat(300),
    quality: "ü".repeat(80),
    price: coffee(Number.MAX_SAFE_INTEGER),
    paymentSchedule: [
      ...Array.from({ length: 119 }, () => ({ dueOn: day, shareBps: 1 })),
      { dueOn: day, shareBps: 9881 },
    ],
    discounts: Array(20).fill({ label: "õ".repeat(80), charge: { status: "none" } }),
  });
  await add(largest);
  expect((await search()).items[0]?.data).toEqual(largest);
  for (const price of [
    { product: "beef", unit: "head", unitPriceCents: 525000 },
    { product: "beef", unit: "kgLive", unitPriceCents: 1170 },
    { product: "beef", unit: "arroba", unitPriceCents: 34000 },
    { product: "milk", unit: "litre", unitPriceCents: 250 },
  ]) {
    await add(reference({ price }));
  }
});

test("F16 017 • nem a API altera ou apaga uma cotação, e a migração volta e vai", async () => {
  await add(offer("A"));
  for (const sql of ["UPDATE quotes SET product = 'milk'", "DELETE FROM quotes"]) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
  }
  await expect(
    pool.query(
      `INSERT INTO quotes (id, quoted_on, consulted_at, product, buyer_key, data)
       VALUES (gen_random_uuid(), '2026-06-08', now(), 'coffee', 'a', '{"kind":"reference"}')`,
    ),
  ).rejects.toMatchObject({ code: "23514", constraint: "quotes_buyer_only_in_offer" });

  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '017_f16'")).rowCount;
  await run("up");
  expect(await census()).toEqual({ commands: 1, quotes: 1 });
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT relname FROM pg_class WHERE relname ~ '^quotes'");
    expect(rows).toEqual([]);
    expect(await census()).toEqual({ commands: 1 });
  } finally {
    await run("up");
  }
  expect((await search()).items).toEqual([]);
});
