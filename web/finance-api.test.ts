import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  askedCategory,
  createAccounts,
  type Filter,
  filterWrong,
  firstFilter,
  isFinancePage,
  kinds,
  type Line,
  originOf,
  settledIn,
  settledName,
  shownCategory,
} from "./finance-api.js";
import { language } from "./language.js";
import { id, open, reply, serve } from "./testing.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-08T19:35:00Z") }));
afterEach(() => {
  language.put("pt-BR");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const month: Filter = {
  from: "2026-06-01",
  to: "2026-06-08",
  activity: null,
  category: "",
  kind: "all",
};
const line = (order: number, part: Partial<Line> = {}): Line => ({
  id: id(800 + order),
  version: 1,
  originId: id(701),
  day: "2026-06-08",
  kind: "cost",
  amountCents: 30_000,
  activity: "general",
  category: "diesel",
  dueOn: null,
  remainingCents: null,
  ...part,
});
const costs = { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 30_000 };
const page = (items: Line[], part: object = {}) => ({
  items,
  costs: { ...costs, totalCents: 30_000 },
  expensesByCategory: [{ category: "diesel", amountCents: 30_000 }],
  investmentCents: 0,
  payableCents: 30_000,
  paidCents: 0,
  receivedCents: 0,
  receivableCents: 0,
  nextCursor: null,
  asOf: "2026-06-08T19:35:00.000Z",
  ...part,
});
const asked = (calls: ReturnType<typeof serve>) =>
  calls.map(({ init }) => JSON.parse(String(init.body)));

test("F11-CA2 • a consulta começa no dia 1 do mês e vai até hoje na fazenda", () => {
  expect(firstFilter()).toEqual(month);
  vi.setSystemTime(new Date("2026-07-01T02:55:00.000Z"));
  expect(firstFilter()).toEqual({ ...month, to: "2026-06-30" });
});

test("F11-CA2 • datas e categoria erradas ficam no campo", () => {
  expect(filterWrong(month)).toEqual({});
  expect(filterWrong({ ...month, from: "", to: "2026-02-30" })).toEqual({
    from: "Escolha o primeiro dia.",
    to: "Este dia não existe no calendário. Confira.",
  });
  expect(filterWrong({ ...month, to: "2026-05-31" })).toEqual({
    to: "O último dia não pode ser antes de 1º de junho.",
  });
  expect(filterWrong({ ...month, category: "a".repeat(81) }).category).toContain("80 letras");
});

test("F11-CA2 • sem filtro, a consulta leva só o período", async () => {
  const calls = serve(reply(200, page([line(1)])));
  const control = createAccounts(open().farm, month);
  await control.load();
  expect(asked(calls)).toEqual([{ from: "2026-06-01", to: "2026-06-08", limit: 20 }]);
  expect(control.read()).toMatchObject({
    busy: null,
    failed: null,
    shown: { lines: [{ id: id(801) }], every: { payableCents: 30_000 } },
  });
});

test("F11-CA3 • com uma atividade, os totais de todas vêm junto para comparar", async () => {
  const calls = serve(
    reply(200, page([], { payableCents: 0 })),
    reply(200, page([line(1)], { nextCursor: "a" })),
  );
  const control = createAccounts(open().farm, month);
  await control.search({ ...month, activity: "coffee", category: " diesel ", kind: "cost" });
  const shared = { from: "2026-06-01", to: "2026-06-08", category: "diesel", kind: "cost" };
  expect(asked(calls)).toEqual([
    { ...shared, activity: "coffee", limit: 20 },
    { ...shared, limit: 1 },
  ]);
  expect(control.read().shown).toMatchObject({
    lines: [],
    next: null,
    payableCents: 0,
    every: { payableCents: 30_000 },
  });
});

test("F11-CA2 • mostrar mais acrescenta sem repetir, e reler não encurta a lista", async () => {
  const calls = serve(
    reply(200, page([line(1), line(2)], { nextCursor: "a" })),
    reply(200, page([line(2), line(3)])),
    reply(200, page([line(1), line(2)], { nextCursor: "b" })),
    reply(200, page([line(3)])),
  );
  const control = createAccounts(open().farm, month);
  await control.load();
  await control.loadMore();
  const ids = () => control.read().shown?.lines.map((one) => one.id);
  expect(ids()).toEqual([id(801), id(802), id(803)]);
  await control.load();
  expect(ids()).toEqual([id(801), id(802), id(803)]);
  expect(asked(calls).map(({ cursor }) => cursor)).toEqual([undefined, "a", undefined, "b"]);
});

test("F11-CA2 • falha guarda o que estava na tela, e a perda de acesso o apaga", async () => {
  serve(reply(200, page([line(1)])), reply(503, { code: "UNAVAILABLE" }));
  const control = createAccounts(open().farm, month);
  await control.load();
  await control.load();
  expect(control.read().shown?.lines).toHaveLength(1);
  expect(control.read().failed?.what).toBe("search");
  serve(reply(403, { code: "FORBIDDEN" }));
  await control.load();
  expect(control.read()).toEqual({
    shown: null,
    busy: null,
    failed: { what: "search", problem: "FORBIDDEN" },
  });
});

test("F11-CA2 • de duas consultas seguidas, só a última aparece", async () => {
  let arrive = (_answer: Response) => {};
  const slow = new Promise<Response>((resolve) => {
    arrive = resolve;
  });
  serve(slow, reply(200, page([line(2)])));
  const control = createAccounts(open().farm, month);
  const first = control.search(month);
  expect(await control.search({ ...month, category: "diesel" })).toBe(true);
  arrive(reply(200, page([line(1)])));
  expect(await first).toBe(false);
  expect(control.read().shown?.lines.map((one) => one.id)).toEqual([id(802)]);
});

test("F11-CA5 • valores pagos e recebidos diferentes de zero também são lidos", () => {
  const paid = line(2, { kind: "paid", originId: id(801) });
  const used = line(3, { kind: "purchase", activity: null, remainingCents: 10_000 });
  expect(isFinancePage(page([paid, used], { paidCents: 30_000, receivedCents: 5 }))).toBe(true);
  expect(isFinancePage(page([line(1)], { paidCents: 0.5 }))).toBe(false);
  expect(isFinancePage(page([line(1)], { paidCents: undefined }))).toBe(false);
  expect(isFinancePage(page([line(1, { amountCents: 300.5 })]))).toBe(false);
  expect(isFinancePage(page([line(1, { kind: "honey" as "cost" })]))).toBe(false);
});

test("F11-CA5 e F13-CA3 • a lista oferece o que as contas já têm, com os pagamentos", () => {
  expect(Object.keys(kinds())).toEqual(["all", "cost", "expense", "purchase", "due", "cash"]);
});

test("F11-CA3 • cada linha abre o gasto, e o pagamento passa pela parcela dele", () => {
  const payable = line(1, { kind: "payable", dueOn: "2026-06-15", remainingCents: 0 });
  const paid = line(2, { kind: "paid", originId: payable.id });
  expect(originOf(payable, [])).toBe(id(701));
  expect(originOf(paid, [paid, payable])).toBe(id(701));
  expect(originOf(paid, [paid])).toBeNull();
});

const settledNames = [
  ["pt-BR", "Acerto de café", "Acerto de gado", "Acerto de leite"],
  ["en", "Coffee settlement", "Cattle settlement", "Milk settlement"],
  ["es", "Liquidación de café", "Liquidación de ganado", "Liquidación de leche"],
] as const;

test.each(settledNames)(
  "F30-Q1 • em %s, a parcela a receber e o que entrou dela têm nome no idioma",
  (one, coffee, beef, milk) => {
    language.put(one);
    for (const kind of ["receivable", "received"] as const) {
      expect(settledName({ kind, activity: "coffee" })).toBe(coffee);
      expect(settledName({ kind, activity: "beef" })).toBe(beef);
      expect(settledName({ kind, activity: "milk" })).toBe(milk);
    }
  },
);

test("F30-Q1 • gasto, compra e conta a pagar ficam com o nome que a pessoa deu, mesmo “Acerto de leite”", () => {
  language.put("en");
  for (const kind of ["cost", "purchase", "investment", "use", "payable", "paid"] as const)
    expect(
      settledName(line(1, { kind, activity: "milk", category: "Acerto de leite" })),
    ).toBeNull();
});

test.each(settledNames)(
  "F30-Q1 • em %s, quem procura pelo nome que vê encontra a parcela: ao servidor vai o português",
  async (one, ...names) => {
    language.put(one);
    const calls = serve(...names.map(() => reply(200, page([]))));
    const control = createAccounts(open().farm, month);
    for (const name of names) {
      const typed = `  ${name.toUpperCase()} `;
      await control.search({ ...month, category: typed, settled: settledIn(typed) });
    }
    expect(asked(calls).map(({ category }) => category)).toEqual(settledNames[0].slice(1));
  },
);

test("F30-Q1 • o que não é o nome inteiro, no idioma em uso, vai como a pessoa escreveu", () => {
  language.put("en");
  for (const typed of ["Acerto de leite", "Liquidación de leche", "Milk", "Milk settlements", ""])
    expect(settledIn(typed)).toBeUndefined();
  expect(askedCategory({ category: " Milk " })).toBe("Milk");
});

test("F30-Q1 • trocado o idioma, a consulta aberta segue a mesma e o nome dela troca", async () => {
  language.put("en");
  const calls = serve(reply(200, page([], { nextCursor: "a" })), reply(200, page([])));
  const control = createAccounts(open().farm, month);
  const category = "milk settlement ";
  await control.search({ ...month, category, settled: settledIn(category) });
  const shown = () => shownCategory(control.read().shown?.filter ?? month);
  expect(shown()).toBe("milk settlement");
  language.put("es");
  expect(shown()).toBe("Liquidación de leche");
  await control.loadMore();
  expect(asked(calls).map(({ category }) => category)).toEqual([
    "Acerto de leite",
    "Acerto de leite",
  ]);
  expect(shownCategory({ category: " diesel " })).toBe("diesel");
});
