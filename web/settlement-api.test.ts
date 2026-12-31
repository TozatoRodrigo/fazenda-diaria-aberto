import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import { rowsOf } from "./expense-plan.js";
import type { Line } from "./finance-api.js";
import { money, readCents } from "./numbers.js";
import { parseRoute } from "./route.js";
import { isSale, type Sale } from "./sales-api.js";
import { cancelled, coffeeSale, milkSale } from "./sales-testing.js";
import {
  canSettle,
  findSale,
  monthsOf,
  placeOfReceipt,
  placeOfSettlement,
  readInstallments,
  readStatement,
  type Statement,
  settle,
  tellDelta,
  tellUndelivered,
} from "./settlement-api.js";
import { id, reply, serve, session } from "./testing.js";
import type { Fields } from "./work-draft.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-21T02:59:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const manager = () =>
  connect(
    { ...session, role: "manager" },
    new AbortController().signal,
    () => {},
    () => {},
  );
const milk: Sale = {
  ...milkSale,
  original: {
    ...milkSale.original,
    netCents: 126_200,
    expected: [{ dueOn: "2026-07-10", amountCents: 126_200 }],
  },
};
const input: Fields = {
  day: "2026-07-02",
  month: "2026-06",
  litres: "495,00",
  amount: "1.250",
  reason: "mismatch",
  extra: "1,2",
  "due-1-on": "2026-07-10",
  "due-2-on": "2026-07-20",
  "due-1-amount": "750",
  "due-2-amount": "500",
};
const june: Statement = {
  amountCents: 125_000,
  day: "2026-07-02",
  referenceMonth: "2026-06",
  acceptedLitres: "495",
  reason: "mismatch",
  installments: [
    { dueOn: "2026-07-10", amountCents: 75_000 },
    { dueOn: "2026-07-20", amountCents: 50_000 },
  ],
};
const posted = { ...june, expectedVersion: 1 };
const sale: Sale = {
  ...milk,
  version: 2,
  state: "settled",
  settlement: posted,
  settledCents: 125_000,
  settlementId: id(10),
  settlementDeltaCents: -1200,
};
const lines: Line[] = june.installments.map(({ dueOn, amountCents }, i) => ({
  id: id(100 + i),
  originId: id(10),
  kind: "receivable",
  version: 1,
  day: june.day,
  activity: "milk",
  category: "Acerto de leite",
  dueOn,
  amountCents,
  remainingCents: amountCents,
}));
const page = (items: Line[], nextCursor: string | null = null) =>
  reply(200, {
    items,
    nextCursor,
    asOf: "2026-07-02T10:00:00.000Z",
    expensesByCategory: [],
    costs: { milkCents: 0, coffeeCents: 0, beefCents: 0, generalCents: 0, totalCents: 0 },
    payableCents: 0,
    paidCents: 0,
    receivableCents: 125_000,
    receivedCents: 0,
    investmentCents: 0,
  });
const read = (changes: Fields) => {
  const fields = { ...input, ...changes };
  return readStatement(fields, rowsOf(fields, null), milk);
};

test("F22-CA1 • mês da coleta, litros aceitos, declaração, versão e chave enviados juntos", async () => {
  expect(monthsOf({ ...milk, day: "2026-07-01" })).toEqual(["2026-06", "2026-07"]);
  expect(read({})).toEqual({ statement: june });
  const receipt = { id: milk.id, version: 2, receivedAt: "2026-07-02T15:00:00.000Z" };
  const calls = serve(reply(201, receipt));
  expect(await settle(manager(), milk, june, id(909))).toEqual(receipt);
  expect(calls[0]?.path).toBe(`/api/sales/${milk.id}/settlements`);
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual(posted);
  expect(new Headers(calls[0]?.init.headers).get("Idempotency-Key")).toBe(id(909));
});

test("F22-CA3 • sem entrega não há acerto, com o restante encerrado fica a estimativa original", () => {
  expect(canSettle(coffeeSale)).toBe(false);
  expect(canSettle(cancelled(milk, "0"))).toBe(false);
  expect(canSettle(sale)).toBe(false);
  const sold: Sale = {
    ...coffeeSale,
    state: "delivered",
    reservedRemaining: "0",
    delivered: "18",
    ended: {
      kind: "closure",
      quantity: "2",
      reason: "buyer_withdrew",
      actor: session.person,
      at: "2026-06-12T14:30:00Z",
    },
  };
  expect(canSettle(sold)).toBe(true);
  expect(tellUndelivered(sold)).toBe("2\u00a0sacas de 60\u00a0kg");
  const fields = { ...input, amount: "16.500", extra: "1" };
  expect(readStatement(fields, rowsOf(fields, null), sold)).toEqual({
    statement: {
      day: june.day,
      amountCents: 1_650_000,
      installments: [{ dueOn: "2026-07-10", amountCents: 1_650_000 }],
    },
  });
  expect([0, -1200, 1].map(tellDelta)).toEqual([
    "R$\u00a00, igual à estimativa",
    "R$\u00a012 a menos que a estimativa",
    "R$\u00a00,01 a mais que a estimativa",
  ]);
});

test("F22-CA4 • o mês, os litros, o motivo, a data e o último centavo de cada parcela", () => {
  for (const [field, value] of [
    ["month", ""],
    ["litres", ""],
    ["litres", "0,0001"],
    ["day", "2026-07-21"],
    ["reason", ""],
    ["amount", "0"],
  ] as const)
    expect(read({ [field]: value })).toHaveProperty(`errors.${field}`);
  expect(read({ day: milk.day })).toHaveProperty("statement.day", milk.day);
  expect(read({ day: "2026-06-07" })).toHaveProperty(
    "errors.day",
    "A venda é de 8 de junho. O acerto não pode ser antes dela.",
  );
  expect(read({ "due-2-amount": "499,99" })).toHaveProperty(
    "errors.dues",
    expect.stringContaining("0,01"),
  );
  expect(read({ extra: "" })).toHaveProperty("errors.dues");
  expect(read({ litres: "0" })).toHaveProperty("statement.acceptedLitres", "0");
  expect(money(Number.MAX_SAFE_INTEGER)).toBe("R$\u00a090.071.992.547.409,91");
  expect(readCents(money(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  expect(readCents("90.071.992.547.409,92")).toBeNull();
});

test("F22-CA7 • recusa resposta sem estimativa, mês, litros, motivo ou vínculo completo", () => {
  expect(isSale(sale)).toBe(true);
  for (const patch of [
    { settlement: null },
    { settlementId: null },
    { receivedCents: 125_001 },
    { settlementDeltaCents: null },
    { settledCents: 1 },
    { state: "delivered" },
  ])
    expect(isSale({ ...sale, ...patch })).toBe(false);
  for (const name of ["referenceMonth", "acceptedLitres", "reason", "installments", "day"])
    expect(isSale({ ...sale, settlement: { ...posted, [name]: undefined } })).toBe(false);
  expect(isSale({ ...sale, original: { ...sale.original, netCents: null } })).toBe(false);
});

test("F22-CA2 e CA8 • acompanha a continuação, confere o acerto e só então oferece os recebimentos", async () => {
  const first = lines[0];
  if (!first) throw new Error("Falta a primeira parcela.");
  const other = { ...first, id: id(212), originId: id(222) };
  const calls = serve(page([other, ...lines.slice(1)], "mais"), page([first]));
  expect(await readInstallments(manager(), sale)).toEqual(lines);
  expect(JSON.parse(String(calls[1]?.init.body))).toMatchObject({
    from: june.day,
    to: june.day,
    activity: "milk",
    cursor: "mais",
  });
  for (const incomplete of [[first], [first, first], [...lines, { ...first, id: id(123) }]]) {
    serve(page(incomplete));
    await expect(readInstallments(manager(), sale)).rejects.toThrow("Parcelas diferentes");
  }
  serve(page([other]));
  expect(await readInstallments(manager(), sale)).toEqual([]);
  const cash: Line = {
    ...first,
    kind: "received",
    originId: first.id,
    id: id(345),
    day: "2026-07-11",
  };
  serve(
    page([first]),
    reply(200, { items: [coffeeSale], nextCursor: "mais" }),
    reply(200, { items: [sale], nextCursor: null }),
  );
  expect(await findSale(manager(), cash)).toBe(sale.id);
});

test("F22-B1 • com a mesma quantidade de parcelas, valor, vencimento ou código diferente do acerto é recusado", async () => {
  const [first, second] = lines;
  if (!first || !second) throw new Error("Faltam as duas parcelas.");
  const different: Record<string, Line[]> = {
    "um centavo a menos": [{ ...first, amountCents: first.amountCents - 1 }, second],
    "um dia depois": [first, { ...second, dueOn: "2026-07-21" }],
    "valores trocados entre as datas": [
      { ...first, amountCents: second.amountCents },
      { ...second, amountCents: first.amountCents },
    ],
    "o mesmo código nas duas": [first, { ...second, id: first.id }],
  };
  for (const [how, found] of Object.entries(different)) {
    serve(page(found));
    await expect(readInstallments(manager(), sale), how).rejects.toThrow("Parcelas diferentes");
  }
  // A ordem em que elas chegam não é diferença.
  serve(page([second, first]));
  expect(await readInstallments(manager(), sale)).toEqual(lines);
});

test("F22-CA5 • a parcela é sempre aberta dentro da venda", () => {
  expect(parseRoute(placeOfSettlement(sale.id))).toEqual({
    screen: "sales",
    at: { task: "settle", id: sale.id },
  });
  expect(parseRoute(placeOfReceipt(sale.id, id(300)))).toEqual({
    screen: "sales",
    at: { task: "receive", id: sale.id, installment: id(300) },
  });
  expect(parseRoute(placeOfReceipt(sale.id, ""))).toEqual({ screen: "home" });
});
