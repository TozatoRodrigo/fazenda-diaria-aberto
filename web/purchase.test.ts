import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import type { Line } from "./finance-api.js";
import { consume, type Purchase, readPurchase, readUse, tellUse, type Use } from "./purchase.js";
import { id, reply, serve, session } from "./testing.js";
import type { Fields } from "./work-draft.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-09T19:35:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const farm = () =>
  connect(
    { ...session, role: "manager", person: { id: id(3), alias: "Gestão" } },
    new AbortController().signal,
    () => {},
    () => {},
  );
const entry = {
  id: id(701),
  version: 2,
  author: session.person,
  occurredAt: "2026-06-08T10:40:00.000Z",
  receivedAt: "2026-06-08T10:47:00.000Z",
  day: "2026-06-08",
  operation: { kind: "expense", category: "ração", amountCents: 100_000, activity: null },
  state: "reviewed",
  reason: null,
};
/** A ração de R$ 1.000, com R$ 700 por usar. */
const purchase: Purchase = {
  id: id(801),
  version: 2,
  originId: entry.id,
  day: entry.day,
  kind: "purchase",
  category: "ração",
  amountCents: 100_000,
  activity: null,
  dueOn: null,
  remainingCents: 70_000,
};
const page = (items: Line[], nextCursor: string | null = null) => ({
  items,
  costs: { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 0 },
  expensesByCategory: [],
  investmentCents: 0,
  payableCents: 100_000,
  paidCents: 0,
  receivedCents: 0,
  receivableCents: 0,
  nextCursor,
  asOf: "2026-06-09T19:35:00.000Z",
});
const plain = (text: string) => text.replaceAll("\u00a0", " ");

const milk: Fields = {
  amount: "300",
  day: "2026-06-09",
  where: "milk",
  criterion: " sacos abertos ",
};
const split: Fields = {
  ...milk,
  amount: "700",
  where: "split",
  "share-coffee": "400",
  "share-milk": "300",
};
const used: Use = {
  day: "2026-06-09",
  amountCents: 30_000,
  split: { criterion: "sacos abertos", parts: [{ activity: "milk", amountCents: 30_000 }] },
};
/** O que a tela mostra errado, sem o espaço que não quebra. */
const errorsOf = (fields: Fields) => {
  const result = readUse(fields, purchase);
  if (!("errors" in result)) return null;
  return Object.fromEntries(
    Object.entries(result.errors).map(([name, text]) => [name, plain(text ?? "")]),
  );
};

test("F12-CA1 • a compra é buscada no dia dela, página por página, e traz o que o servidor diz que falta", async () => {
  const other = { ...purchase, id: id(802), originId: id(702) };
  const calls = serve(
    reply(200, entry),
    reply(200, page([other], "segunda")),
    reply(200, page([purchase])),
  );
  expect(await readPurchase(farm(), entry.id)).toEqual(purchase);
  const query = { from: "2026-06-08", to: "2026-06-08", kind: "purchase", limit: 50 };
  expect(calls.map(({ path }) => path)).toEqual([
    `/api/entries/${entry.id}`,
    "/api/finance/search",
    "/api/finance/search",
  ]);
  expect(calls.slice(1).map(({ init }) => JSON.parse(String(init.body)))).toEqual([
    query,
    { ...query, cursor: "segunda" },
  ]);
});

test("F12-CA7 • o gasto que não é compra guardada não abre o uso", async () => {
  const investment: Line = { ...purchase, kind: "investment", remainingCents: null };
  serve(reply(200, entry), reply(200, page([investment])));
  expect(await readPurchase(farm(), entry.id)).toBeNull();
});

test("F12-CA1 • a página que aponta para ela mesma é recusada, em vez de buscar sem fim", async () => {
  serve(reply(200, entry), reply(200, page([], "mesma")), reply(200, page([], "mesma")));
  await expect(readPurchase(farm(), entry.id)).rejects.toThrow();
});

test("F12-CA2 • o uso vai com valor, dia, lugar e critério, sem os espaços das pontas", () => {
  expect(readUse(milk, purchase)).toEqual({ use: used });
  expect(readUse(split, purchase)).toEqual({
    use: {
      ...used,
      amountCents: 70_000,
      split: {
        criterion: "sacos abertos",
        parts: [
          { activity: "coffee", amountCents: 40_000 },
          { activity: "milk", amountCents: 30_000 },
        ],
      },
    },
  });
});

test("F12-CA2 • o que falta preencher é dito em cada campo", () => {
  expect(errorsOf({})).toEqual({
    amount: "Escreva o valor usado.",
    day: "Escolha o dia do uso.",
    where: "Escolha onde o custo entra.",
    criterion: "Escreva como você chegou a este valor.",
  });
  expect(errorsOf({ ...milk, amount: "0" })?.amount).toContain("maior que zero");
  expect(errorsOf({ ...milk, amount: "300,005" })).toHaveProperty("amount");
  expect(errorsOf({ ...milk, criterion: "a".repeat(81) })?.criterion).toContain("80 letras");
});

test("F12-CA3 • a divisão que não fecha para na tela, e o valor acima do que falta fica com o servidor", () => {
  expect(errorsOf({ ...split, "share-milk": "299,99" })).toEqual({
    shares: "A divisão não fecha. Falta R$ 0,01 para fechar R$ 700.",
  });
  expect(readUse({ ...milk, amount: "700,01" }, purchase)).toMatchObject({
    use: { amountCents: 70_001 },
  });
  expect(errorsOf({ ...milk, amount: "100.000.000,01" })?.amount).toBe(
    "O valor pode ir até R$ 100.000.000.",
  );
});

test("F12 • o uso vai do dia da compra até hoje na fazenda", () => {
  expect(errorsOf({ ...milk, day: "2026-06-08" })).toBeNull();
  expect(errorsOf({ ...milk, day: "2026-06-07" })).toEqual({
    day: "A compra é de 8 de junho. O uso não pode ser antes dela.",
  });
  expect(errorsOf({ ...milk, day: "2026-06-10" })).toEqual({
    day: "Use o dia de hoje ou um dia anterior.",
  });
  expect(errorsOf({ ...milk, day: "impossible" })).toEqual({
    day: "Este dia não existe no calendário. Confira.",
  });
});

test("F12-CA2 • antes de gravar, a tela conta a compra, o valor, o dia, o lugar e o critério", () => {
  const facts = (use: Use) =>
    tellUse(purchase, use).map(([name, told]) => [name, ...told.map(plain)]);
  expect(facts(used)).toEqual([
    ["Compra", "ração", "Comprada em 8 de junho"],
    ["Valor usado", "R$ 300"],
    ["Dia do uso", "9 de junho"],
    ["Atividade", "Leite"],
    ["Critério", "sacos abertos"],
  ]);
  // O leitor de tela não lê como português o que uma pessoa escreveu.
  expect(
    tellUse(purchase, used).flatMap(([name, , typed]) => (typed ? [[name, typed]] : [])),
  ).toEqual([
    ["Compra", "first"],
    ["Critério", "typed"],
  ]);
  const divided = readUse(split, purchase);
  if (!("use" in divided)) throw new Error("A divisão fecha.");
  expect(facts(divided.use)).toContainEqual(["Divisão", "Café: R$ 400", "Leite: R$ 300"]);
});

test("F12-CA4 • o uso leva a versão que a pessoa via e só vale com o recibo desta compra", async () => {
  const receipt = { id: purchase.id, version: 3, receivedAt: "2026-06-09T19:35:00.000Z" };
  const calls = serve(
    reply(201, receipt),
    reply(201, { ...receipt, version: 2 }),
    reply(201, { ...receipt, id: id(802) }),
  );
  const key = "chave-ficticia-do-uso";
  await expect(consume(farm(), purchase, used, key)).resolves.toEqual(receipt);
  await expect(consume(farm(), purchase, used, key)).rejects.toThrow();
  await expect(consume(farm(), purchase, used, key)).rejects.toThrow();
  const [first] = calls;
  expect(first?.path).toBe(`/api/purchases/${purchase.id}/uses`);
  expect(first?.init.headers).toMatchObject({ "Idempotency-Key": key });
  expect(JSON.parse(String(first?.init.body))).toEqual({ ...used, expectedVersion: 2 });
});
