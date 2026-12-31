import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Place } from "./cipher.js";
import { readExpense } from "./expense-fields.js";
import { readCents, writtenMoney } from "./numbers.js";
import { id } from "./testing.js";
import { spending } from "./trade-expense.js";
import type { Fields } from "./work-draft.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-06-09T02:55:00.000Z") }));
afterEach(() => vi.useRealTimers());

const day = "2026-06-08";
const cattle: Place = { id: id(305), label: "Garrotes", activity: "beef", unit: "head" };
const coffee: Place = { id: id(303), label: "Conilon", activity: "coffee", unit: "bag60kg" };
const places = [cattle, coffee];
const diesel = { day, category: " Diesel ", amount: "", activity: "" };

const read = (fields: Fields, from: Place[] | null = places) =>
  readExpense({ ...diesel, ...fields }, from);
const errorsOf = (fields: Fields, from?: Place[] | null) => {
  const result = read(fields, from);
  return "errors" in result ? result.errors : null;
};
const operationOf = (fields: Fields, from?: Place[] | null) => {
  const result = read(fields, from);
  return "work" in result ? result.work.operation : null;
};
const unknown = { kind: "expense", category: "Diesel", amountCents: null, activity: null } as const;

test("F11-CA1 • sem valor e sem atividade o gasto vai com os dois vazios, mesmo sem a lista", () => {
  for (const list of [places, [], null])
    expect(read({}, list)).toEqual({ work: { day, place: null, operation: unknown } });
});

test("F11-CA1 • o que falta aparece com nome, e nada é presumido", () => {
  expect(spending.missing(unknown)).toEqual(["amount", "activity"]);
  expect(spending.missing({ ...unknown, amountCents: 30_000 })).toEqual(["activity"]);
  expect(spending.missing({ ...unknown, amountCents: 30_000, activity: "general" })).toEqual([]);
  expect(spending.effects(unknown)).toEqual([]);
  const told = JSON.stringify([
    spending.summary(unknown, null),
    spending.facts(unknown, () => ""),
    spending.tell(unknown, () => ""),
  ]);
  expect(told).toContain("Sem valor");
  expect(told).toContain("não informado");
  expect(told).not.toMatch(/R\$|\b0\b/);
});

test("F11-CA9 • o valor escrito vira centavos inteiros, sem conta com vírgula", () => {
  const typed = ["300", "R$ 300,00", "299,99", "0,29", "1.234,5", "100.000.000"];
  expect(typed.map((amount) => operationOf({ amount })?.amountCents)).toEqual([
    30_000, 30_000, 29_999, 29, 123_450, 10_000_000_000,
  ]);
  for (const cents of [1, 29, 29_999, 30_000, 123_450, 10_000_000_000])
    expect(readCents(writtenMoney(cents))).toBe(cents);
});

test("F11-CA9 • fração de centavo, zero, sinal e valor acima do teto não saem do aparelho", () => {
  const wrong = { amount: "Escreva um valor maior que zero, como 300 ou 13,40." };
  for (const amount of ["0", "0,00", "-300", "299,999", "trezentos", "3e2"])
    expect(errorsOf({ amount }), amount).toEqual(wrong);
  expect(errorsOf({ amount: "100.000.000,01" })?.amount).toMatch(/^O valor pode ir até R\$/);
});

test("F11-CA1 • o que foi e o dia são os únicos obrigatórios", () => {
  expect(errorsOf({ category: "  ", day: "" })).toEqual({
    category: "Escreva o que foi, como diesel ou ração.",
    day: "Informe o dia do gasto.",
  });
  expect(errorsOf({ day: "2026-06-09" })).toEqual({
    day: "Use o dia de hoje ou um dia anterior.",
  });
  expect(errorsOf({ category: "🚜".repeat(80) })).toBeNull();
  expect(errorsOf({ category: "🚜".repeat(81) })).toEqual({
    category: "Use até 80 letras. Agora são 81.",
  });
});

test("F11-CA1 • só entra o lote da atividade escolhida", () => {
  expect(read({ activity: "beef", lotId: cattle.id })).toMatchObject({
    work: { place: "Garrotes", operation: { activity: "beef", lotId: cattle.id } },
  });
  const wrong = { lotId: "Escolha um lote da lista ou use Sem lote." };
  expect(errorsOf({ activity: "coffee", lotId: cattle.id })).toEqual(wrong);
  expect(errorsOf({ activity: "general", lotId: cattle.id })).toEqual(wrong);
  expect(errorsOf({ activity: "beef", lotId: cattle.id }, null)).toEqual(wrong);
  expect(operationOf({ activity: "beef" })).not.toHaveProperty("lotId");
});

test("F11-CA9 • gasto com valor quebrado ou campo de outro tipo não chega à tela", () => {
  expect(spending.is(unknown)).toBe(true);
  for (const part of [
    { amountCents: 0 },
    { amountCents: 1.5 },
    { amountCents: "300" },
    { activity: "honey" },
    { category: 1 },
    { lotId: "x" },
  ])
    expect(spending.is({ ...unknown, ...part } as never), JSON.stringify(part)).toBe(false);
});
