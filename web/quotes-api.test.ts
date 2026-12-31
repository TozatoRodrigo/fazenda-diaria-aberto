import { afterEach, expect, test, vi } from "vitest";
import {
  blankDraft,
  createQuoteList,
  type Draft,
  type Filter,
  filterWrong,
  firstFilter,
  gapOf,
  isQuotePage,
  type Payment,
  previousIn,
  type Quote,
  readDraft,
  readShare,
  sumShares,
  widen,
} from "./quotes-api.js";
import { id, open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const today = "2026-06-08";
const month: Filter = { from: "2026-05-09", to: "2026-07-08", product: null, buyer: "" };

const payments = (...shares: string[]): Payment[] =>
  shares.map((share, index) => ({ id: index + 1, dueOn: `2026-07-0${index + 1}`, share }));
/** Oferta do comprador A como a pessoa escreve. */
const written: Draft = {
  ...blankDraft(today),
  buyer: " A ",
  product: "coffee",
  price: "840",
  category: "Conilon beneficiado",
  validThrough: "2026-06-10",
  payments: payments("60", "40"),
  market: "Interior do ES",
  source: "Telefone",
  conditions: "Lote A, mesma qualidade",
};
const wrongOf = (draft: Partial<Draft>) =>
  readDraft("offer", { ...written, ...draft }).wrong.map(({ id, text }) => `${id}: ${text}`);

const { input: offer } = readDraft("offer", written);
const { input: reference } = readDraft("reference", written);
const quote = (order: number, data: unknown = offer, state = "valid") =>
  ({ id: id(700 + order), data, state, consultedAt: "2026-06-08T19:35:00.000Z" }) as Quote;
const page = (items: unknown[], nextCursor: string | null = null) => ({
  items,
  nextCursor,
  asOf: "2026-06-08T19:35:00.000Z",
});

test("F16-CA4 • a porcentagem escrita vira centésimos sem perder nenhum", () => {
  const typed = [
    "60",
    "33,33",
    " 33,3 % ",
    "0,01",
    "100",
    "0",
    "100,01",
    "-60",
    "33,333",
    "12.5",
    "",
  ];
  expect(typed.map(readShare)).toEqual([
    6000,
    3333,
    3330,
    1,
    10_000,
    ...Array.from({ length: 6 }, () => null),
  ]);
  const gaps = [
    ["60", "39"],
    ["60", "40"],
    ["60", "41"],
    ["33,33", "33,33", "33,33"],
  ];
  expect(gaps.map((shares) => gapOf(sumShares(payments(...shares))))).toEqual([
    "Falta 1%.",
    "Fechou 100%.",
    "Passou 1%.",
    "Falta 0,01%.",
  ]);
  const { input } = readDraft("offer", {
    ...written,
    payments: payments("33,33", "33,33", "33,34"),
  });
  expect(input).toMatchObject({
    paymentSchedule: [{ shareBps: 3333 }, { shareBps: 3333 }, { shareBps: 3334 }],
  });
});

test("F16-CA4 • o que não pode ser guardado é barrado na ordem dos campos", () => {
  const empty = readDraft("offer", blankDraft(today));
  expect(empty.input).toBeNull();
  expect(empty.wrong.map(({ id }) => id)).toEqual([
    "buyer",
    "product",
    "price",
    "category",
    "validThrough",
    "due-1",
    "market",
    "source",
    "conditions",
  ]);
  expect(wrongOf({ payments: payments("60", "39") })).toEqual([
    "share-2: As parcelas somam 99%. Falta 1%.",
  ]);
  for (const price of ["-840", "0", "0,00", "840 reais", "12.5"])
    expect(wrongOf({ price })).toEqual([
      "price: Escreva um preço maior que zero, como 830 ou 13,40.",
    ]);
  expect(wrongOf({ validThrough: "2026-06-07" })).toEqual([
    "validThrough: A validade não pode ser antes do dia do preço, 8 de junho.",
  ]);
  // Pagar no dia da oferta é aceito. Antes dela, o aviso fica na parcela certa.
  const paid = (...days: string[]) => ({
    payments: payments("60", "40").map((one, index) => ({ ...one, dueOn: days[index] ?? "" })),
  });
  expect(wrongOf(paid(today, "2026-06-09"))).toEqual([]);
  expect(wrongOf(paid(today, "2026-06-07"))).toEqual([
    "due-2: O pagamento não pode ser antes do dia da oferta, 8 de junho.",
  ]);
  expect(wrongOf({ ...paid(today, today), quotedOn: "2026-06-09" })).toEqual([
    "due-1: O pagamento não pode ser antes do dia da oferta, 9 de junho.",
    "due-2: O pagamento não pode ser antes do dia da oferta, 9 de junho.",
  ]);
  expect(readDraft("reference", { ...written, ...paid("2026-06-07", "") }).wrong).toEqual([]);
  expect(wrongOf({ quotedOn: "impossible" })).toEqual([
    "quotedOn: Esta data não existe. Confira o dia e o mês.",
  ]);
  expect(wrongOf({ product: "beef" })).toEqual(["unit: Escolha a unidade do preço."]);
  expect(wrongOf({ buyer: "a".repeat(61) })).toEqual(["buyer: Ficou comprido. Use até 60 letras."]);
  expect(wrongOf({ freight: { status: "extra", value: "0" } })).toEqual([
    "freight-value: Escreva um valor maior que zero, como 1.600.",
  ]);
});

test("F16-CA4 • a unidade é sempre a do produto, mesmo com outra escolhida antes", () => {
  const priced = (part: Partial<Draft>) => readDraft("offer", { ...written, ...part }).input?.price;
  expect(priced({ product: "coffee", unit: "arroba" })).toEqual({
    product: "coffee",
    unit: "bag60kg",
    unitPriceCents: 84_000,
  });
  expect(priced({ product: "milk", unit: "bag60kg", price: "2,85" })).toEqual({
    product: "milk",
    unit: "litre",
    unitPriceCents: 285,
  });
  expect(priced({ product: "beef", unit: "arroba" })).toMatchObject({ unit: "arroba" });
});

test("F16-CA3 • incluído, nenhum, por fora e não informado são respostas diferentes", () => {
  const terms = (part: Partial<Draft>) => {
    const { input } = readDraft("offer", { ...written, ...part });
    if (input?.kind !== "offer") throw new Error("Era para ser uma oferta.");
    const { freight, commission, bonusCents, bonusStatus, discounts } = input;
    return { freight, commission, bonusCents, bonusStatus, discounts };
  };
  const same = (status: "included" | "none" | "unknown") =>
    terms({
      freight: { status, value: "9" },
      commission: { status, value: "9" },
      bonus: { status, value: "9" },
      discounts: status,
    });
  const unknown = { status: "unknown" };
  // O que ninguém informou nunca vira zero.
  expect(terms({})).toEqual(same("unknown"));
  expect(same("unknown")).toEqual({
    freight: unknown,
    commission: unknown,
    bonusCents: null,
    bonusStatus: "unknown",
    discounts: [{ label: "Descontos", charge: unknown }],
  });
  expect(same("none")).toEqual({
    freight: { status: "none" },
    commission: { status: "none" },
    bonusCents: 0,
    bonusStatus: "none",
    discounts: [],
  });
  expect(same("included")).toMatchObject({
    freight: { status: "included" },
    bonusCents: 0,
    bonusStatus: "included",
    discounts: [{ charge: { status: "included" } }],
  });
  expect(
    terms({
      freight: { status: "extra", value: "1.600" },
      commission: { status: "extra", value: "2,5" },
      bonus: { status: "extra", value: "R$ 100" },
      discounts: "extra",
      discountList: [{ id: 1, label: "Quebra", value: "45,50" }],
    }),
  ).toEqual({
    freight: { status: "extra", amountCents: 160_000 },
    commission: { status: "extra", rateBps: 250 },
    bonusCents: 10_000,
    bonusStatus: "extra",
    discounts: [{ label: "Quebra", charge: { status: "extra", amountCents: 4550 } }],
  });
});

test("F16-CA2 e CA9 • a referência sai sem comprador e com o texto como foi escrito", () => {
  const source = "https://exemplo.invalid/preco?a=1";
  expect(readDraft("reference", { ...written, source, until: "none" }).input).toEqual({
    kind: "reference",
    source,
    market: "Interior do ES",
    quotedOn: today,
    validThrough: null,
    category: "Conilon beneficiado",
    price: { product: "coffee", unit: "bag60kg", unitPriceCents: 84_000 },
    conditions: "Lote A, mesma qualidade",
  });
});

test("F16-CA2 e CA5 • resposta que troca referência por oferta, ou dá validade a quem não tem, é recusada", () => {
  expect(isQuotePage(page([quote(1), quote(2, reference)], "c1"))).toBe(true);
  const { buyerAlias: _alias, ...nameless } = offer as Extract<typeof offer, { kind: "offer" }>;
  const broken = [
    quote(1, { ...reference, buyerAlias: "A" }),
    quote(1, nameless),
    quote(1, { ...offer, validThrough: null }, "valid"),
    quote(1, { ...offer, price: { product: "coffee", unit: "litre", unitPriceCents: 84_000 } }),
    quote(1, { ...offer, paymentSchedule: [{ dueOn: today, shareBps: 9900 }] }),
    quote(1, { ...offer, freight: { status: "unknown", amountCents: 0 } }),
    quote(1, offer, "current"),
  ];
  for (const item of broken) expect(isQuotePage(page([item]))).toBe(false);
});

test("F16-CA3 • o período começa com um mês para cada lado, e o contrário é barrado", () => {
  expect(firstFilter(today)).toEqual(month);
  expect(filterWrong(month)).toEqual([]);
  expect(filterWrong({ ...month, from: today, to: today })).toEqual([]);
  expect(filterWrong({ ...month, from: today, to: "2026-06-07" })).toEqual([
    { id: "to", name: "Último dia", text: "O último dia não pode ser antes de 8 de junho." },
  ]);
  expect(filterWrong({ ...month, from: "", to: "impossible" }).map(({ id }) => id)).toEqual([
    "from",
    "to",
  ]);
});

test("F16-CA5 • preço anterior é o vencido ou o seguido por outro igual, só entre os que estão na tela", () => {
  const old = "2026-06-05";
  const later = quote(1, offer);
  const earlier = (part: object, data: object | null = offer, state = "valid") =>
    quote(2, { ...data, quotedOn: old, ...part }, state);
  const marked = (...quotes: Quote[]) => [...previousIn(quotes)];

  // De outro dia, ainda valendo e sem outro depois: continua o preço que se conhece.
  expect(marked(earlier({}))).toEqual([]);
  expect(marked(earlier({}, offer, "expired"))).toEqual([id(702)]);
  expect(marked(later, earlier({ buyerAlias: "a", category: "CONILON beneficiado " }))).toEqual([
    id(702),
  ]);
  // Do mesmo dia, o servidor manda primeiro o último guardado. O de baixo é o anterior.
  expect(marked(later, earlier({ quotedOn: today }))).toEqual([id(702)]);
  expect(marked(earlier({ quotedOn: today }), later)).toEqual([id(701)]);
  expect(marked(later, earlier({ quotedOn: today, category: "Conilon verde" }))).toEqual([]);
  const price = { product: "beef", unitPriceCents: 33_000 };
  const others = [
    { buyerAlias: "Antônio" },
    { category: "Conilon verde" },
    { price: { product: "milk", unit: "litre", unitPriceCents: 285 } },
  ];
  for (const other of others) expect(marked(later, earlier(other))).toEqual([]);
  expect(
    marked(
      quote(1, { ...offer, price: { ...price, unit: "arroba" } }),
      earlier({ price: { ...price, unit: "head" } }),
    ),
  ).toEqual([]);

  // A referência se segue pela origem e pela praça, e nunca por uma oferta.
  const published = quote(1, reference);
  expect(marked(later, earlier({}, reference))).toEqual([]);
  expect(marked(published, earlier({}, reference))).toEqual([id(702)]);
  for (const other of [{ source: "Boletim" }, { market: "Norte do ES" }])
    expect(marked(published, earlier(other, reference))).toEqual([]);
});

test("F16-CA5 • falha guarda a lista e a consulta, e a perda de permissão tira tudo", async () => {
  const calls = serve(
    reply(200, page([quote(2), quote(1)], "c1")),
    reply(503, { code: "UNAVAILABLE" }),
    reply(200, page([quote(1), quote(0)])),
    reply(400, { code: "INVALID_INPUT" }),
    reply(403, { code: "FORBIDDEN" }),
  );
  const list = createQuoteList(open().farm, month);
  await list.load();
  const { shown } = list.read();
  await list.loadMore();
  expect(list.read()).toEqual({
    shown,
    busy: null,
    failed: { what: "more", problem: "UNAVAILABLE" },
  });
  await Promise.all([list.loadMore(), list.loadMore()]);
  const whole = list.read().shown;
  expect(whole?.quotes.map(({ id }) => id)).toEqual([id(702), id(701), id(700)]);
  expect(await list.search({ ...month, product: "coffee", buyer: " A " })).toBe(false);
  expect(list.read()).toMatchObject({ shown: whole, failed: { problem: "INVALID_INPUT" } });
  await list.load();
  expect(list.read()).toMatchObject({ shown: null, failed: { problem: "FORBIDDEN" } });

  const period = { from: month.from, to: month.to, limit: 20 };
  const chosen = { ...period, product: "coffee", buyerAlias: "A" };
  expect(calls.map(({ init }) => JSON.parse(String(init.body)))).toEqual([
    period,
    { ...period, cursor: "c1" },
    { ...period, cursor: "c1" },
    chosen,
    chosen,
  ]);
});

test("F16-CA3 • de duas buscas seguidas, só a última aparece", async () => {
  let arrive = (_response: Response) => {};
  const late = new Promise<Response>((resolve) => {
    arrive = resolve;
  });
  serve(late, reply(200, page([quote(1)])));
  const list = createQuoteList(open().farm, month);
  const first = list.load();
  expect(await list.search({ ...month, buyer: "A" })).toBe(true);
  arrive(reply(200, page([quote(2), quote(1)])));
  expect(await first).toBe(false);
  expect(list.read()).toMatchObject({
    shown: { filter: { buyer: "A" }, quotes: [{ id: id(701) }] },
    busy: null,
  });
});

test("F16-CA3 • o preço guardado aparece mesmo fora dos filtros e na segunda parte", async () => {
  if (!offer) throw new Error("Falta a oferta.");
  const narrow: Filter = { from: "2026-06-01", to: "2026-06-05", product: "milk", buyer: "B" };
  const wide = { from: "2026-06-01", to: today, product: null, buyer: "" };
  expect(widen(narrow, offer)).toEqual(wide);
  // A consulta que já mostraria o preço continua como estava.
  const fits: Filter = { ...month, product: "coffee", buyer: "a" };
  expect(widen(fits, offer)).toEqual(fits);

  const calls = serve(reply(200, page([quote(2)], "c1")), reply(200, page([quote(1)], "c2")));
  const list = createQuoteList(open().farm, narrow);
  list.expect(id(701), wide);
  await list.load();
  expect(list.read().shown).toMatchObject({
    next: "c2",
    quotes: [{ id: id(702) }, { id: id(701) }],
  });
  expect(calls).toHaveLength(2);
});
