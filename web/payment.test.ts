import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import type { Line } from "./finance-api.js";
import { language, languages } from "./language.js";
import {
  findSpent,
  type Installment,
  type Payment,
  pay,
  placeOfPayment,
  readInstallment,
  readPayment,
  tellPayment,
} from "./payment.js";
import { receiving } from "./payment-words.js";
import { parseRoute } from "./route.js";
import { id, reply, serve, session } from "./testing.js";
import type { Of } from "./trade.js";
import { spending } from "./trade-expense.js";
import type { Fields } from "./work-draft.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-09T02:55:00Z") }));
afterEach(() => {
  language.put("pt-BR");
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
const noted: Of<"expense"> = {
  kind: "expense",
  category: "diesel",
  amountCents: 68_000,
  activity: null,
};
const entry = {
  id: id(701),
  version: 2,
  author: session.person,
  occurredAt: "2026-06-08T10:40:00.000Z",
  receivedAt: "2026-06-08T10:47:00.000Z",
  day: "2026-06-08",
  operation: noted,
  state: "reviewed",
  reason: null,
};
/** A segunda parcela do diesel, com R$ 150 a pagar dos R$ 200. */
const second: Installment = {
  id: id(802),
  version: 2,
  originId: entry.id,
  day: entry.day,
  kind: "payable",
  category: "diesel",
  amountCents: 20_000,
  activity: null,
  dueOn: "2026-06-08",
  remainingCents: 15_000,
};
const page = (items: Line[], nextCursor: string | null = null) => ({
  items,
  costs: { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 0 },
  expensesByCategory: [],
  investmentCents: 0,
  payableCents: 15_000,
  paidCents: 53_000,
  receivedCents: 0,
  receivableCents: 0,
  nextCursor,
  asOf: "2026-06-08T19:35:00.000Z",
});
const plain = (text: string) => text.replaceAll("\u00a0", " ");
const asked = (calls: ReturnType<typeof serve>) =>
  calls.map(({ init }) => JSON.parse(String(init.body)));

const typed: Fields = { amount: "150", day: "2026-06-08" };
const paid: Payment = { amountCents: 15_000, day: "2026-06-08" };
/** O que a tela mostra errado, sem o espaço que não quebra. */
const errorsOf = (fields: Fields) => {
  const result = readPayment(fields);
  if (!("errors" in result)) return null;
  return Object.fromEntries(
    Object.entries(result.errors).map(([name, text]) => [name, plain(text ?? "")]),
  );
};

test("F13-CA2 • cada parcela tem o endereço dela, dentro do gasto", () => {
  expect(parseRoute(placeOfPayment(entry.id, second.id))).toEqual({
    screen: "finance",
    entry: entry.id,
    installment: second.id,
  });
  expect(parseRoute(`#/gastos/${entry.id}/parcela/outra`)).toEqual({ screen: "home" });
});

test("F13-CA2 • a parcela é buscada no dia do gasto, página por página, e abre mesmo já paga", async () => {
  const settled = { ...second, remainingCents: 0 };
  const first = { ...second, id: id(801), amountCents: 48_000 };
  const calls = serve(
    reply(200, entry),
    reply(200, page([first], "segunda")),
    reply(200, page([settled])),
  );
  expect(await readInstallment(farm(), entry.id, second.id)).toEqual(settled);
  // Sem `kind`, porque Contas que vencem esconde a parcela já paga.
  const query = { from: "2026-06-08", to: "2026-06-08", limit: 50 };
  expect(asked(calls.slice(1))).toEqual([query, { ...query, cursor: "segunda" }]);
});

test("F13-CA2 • a parcela de outro gasto, ou que saiu na correção, não abre", async () => {
  serve(reply(200, entry), reply(200, page([{ ...second, originId: id(702) }])));
  expect(await readInstallment(farm(), entry.id, second.id)).toBeNull();
  serve(reply(200, entry), reply(200, page([])));
  expect(await readInstallment(farm(), entry.id, second.id)).toBeNull();
});

test("F13-CA3 • o pagamento acha o gasto dele em qualquer dia, pela parcela e pela categoria", async () => {
  const payment: Line = { ...second, id: id(901), kind: "paid", originId: second.id };
  const calls = serve(reply(200, page([payment], "segunda")), reply(200, page([second])));
  expect(await findSpent(farm(), payment)).toBe(entry.id);
  const query = { from: "0001-01-01", to: "9999-12-31", category: "diesel", limit: 50 };
  expect(asked(calls)).toEqual([query, { ...query, cursor: "segunda" }]);
  serve(reply(200, page([])));
  expect(await findSpent(farm(), payment)).toBeNull();
});

test("F13-CA4 • campo vazio, zero ou centavo quebrado para na tela, e o valor acima do que falta fica com o servidor", () => {
  expect(errorsOf({})).toEqual({
    amount: "Escreva o valor pago.",
    day: "Escolha o dia do pagamento.",
  });
  expect(errorsOf({ ...typed, amount: "0" })?.amount).toContain("maior que zero");
  expect(errorsOf({ ...typed, amount: "150,005" })).toHaveProperty("amount");
  expect(readPayment({ ...typed, amount: "150,01" })).toEqual({
    payment: { ...paid, amountCents: 15_001 },
  });
});

test("F13-CA1 • o pagamento vai até hoje na fazenda e pode ser de antes do gasto", () => {
  expect(readPayment(typed)).toEqual({ payment: paid });
  expect(readPayment({ ...typed, day: "2026-05-20" })).toEqual({
    payment: { ...paid, day: "2026-05-20" },
  });
  expect(errorsOf({ ...typed, day: "2026-06-09" })).toEqual({
    day: "Use o dia de hoje ou um dia anterior.",
  });
  expect(errorsOf({ ...typed, day: "impossible" })).toEqual({
    day: "Este dia não existe no calendário. Confira.",
  });
});

test("F13-CA1 • antes de gravar, a tela conta a parcela, o valor e o dia", () => {
  const facts = (installment: Installment) =>
    tellPayment(installment, paid).map(([name, told]) => [name, ...told.map(plain)]);
  expect(facts(second)).toEqual([
    ["Parcela", "diesel", "Parcela de R$ 200", "Vence hoje"],
    ["Valor pago", "R$ 150"],
    ["Dia do pagamento", "8 de junho"],
  ]);
  expect(tellPayment(second, paid)[0]?.[2]).toBe("first");
  expect(facts({ ...second, dueOn: "2026-06-07" })[0]).toContain("Venceu em 7 de junho");
  expect(facts({ ...second, dueOn: "2026-06-09" })[0]).toContain("Vence em 9 de junho");
});

test("F30-Q1 • na conferência, o nome da parcela a receber é da tela, e o da conta a pagar é de quem o escreveu", () => {
  const due: Installment = { ...second, activity: "milk", category: "Acerto de leite" };
  const nameOf = (installment: Installment) => {
    const [[, [name], typed] = ["", []]] = tellPayment(installment, paid, receiving());
    return [name, typed];
  };
  const names = { "pt-BR": "Acerto de leite", en: "Milk settlement", es: "Liquidación de leche" };
  for (const one of languages) {
    language.put(one);
    expect(nameOf({ ...due, kind: "receivable" })).toEqual([names[one], undefined]);
    expect(nameOf(due)).toEqual(["Acerto de leite", "first"]);
  }
});

test("F13-CA7 e CA8 • o pagamento leva só os três campos, com a versão vista, e só vale com o recibo desta parcela", async () => {
  const receipt = { id: second.id, version: 3, receivedAt: "2026-06-08T19:35:00.000Z" };
  const calls = serve(
    reply(201, receipt),
    reply(201, { ...receipt, version: 2 }),
    reply(201, { ...receipt, id: id(801) }),
  );
  const key = "chave-ficticia-do-pagamento";
  await expect(pay(farm(), second, paid, key)).resolves.toEqual(receipt);
  await expect(pay(farm(), second, paid, key)).rejects.toThrow();
  await expect(pay(farm(), second, paid, key)).rejects.toThrow();
  const [first] = calls;
  expect(first?.path).toBe(`/api/installments/${second.id}/payments`);
  expect(first?.init.headers).toMatchObject({ "Idempotency-Key": key });
  expect(asked(calls)[0]).toEqual({ ...paid, expectedVersion: 2 });
});

test("F13 • a recusa do gasto já pago diz o que não pode mudar", () => {
  const why = (task: "correct" | "duplicate") =>
    spending.why?.("INVALID_STATE", noted, null, { task, state: "reviewed", counted: null })?.[1];
  for (const part of ["Se uma parcela já tem pagamento", "ela continua no gasto", "não muda"])
    expect(why("correct")).toContain(part);
  expect(why("duplicate")).toContain("Gasto que já tem pagamento também não");
});
