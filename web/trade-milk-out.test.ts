import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Place } from "./cipher.js";
import { id } from "./testing.js";
import type { Asked } from "./trade.js";
import { milkOut } from "./trade-milk-out.js";
import type { Fields } from "./work-draft.js";
import { areaOf, isKnown, tellOffers, tradeOf } from "./works.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-06-09T02:55:00.000Z") }));
afterEach(() => vi.useRealTimers());

const day = "2026-06-08";
const tank: Place = { id: id(301), label: "Tanque 1", activity: "milk", unit: "litre" };
const coffee: Place = { id: id(303), label: "Conilon", activity: "coffee", unit: "bag60kg" };
const places = [tank, coffee];
const collection = {
  kind: "milk_collection",
  lotId: tank.id,
  quantity: "500",
  unit: "litre",
} as const;

const asked: Asked = { task: "approve", state: "pending", counted: null };

const errorsOf = (fields: Fields, from: Place[] | null = places) => {
  const read = milkOut.read({ kind: "milk_collection", quantity: "500", day, ...fields }, from);
  return "errors" in read ? read.errors : null;
};

test.each([
  ["milk_use", "30"],
  ["milk_discard", "10"],
  ["milk_collection", "500"],
])("F07-CA1 • %s de %s L no Tanque 1 leva só o que a equipe anota", (kind, quantity) => {
  expect(milkOut.read({ kind, quantity, lotId: tank.id, day }, places)).toEqual({
    work: { day, place: "Tanque 1", operation: { kind, lotId: tank.id, quantity, unit: "litre" } },
  });
});

test("F07-CA1 • sem tanque, a saída ainda se anota e fica para conferir", () => {
  const operation = { kind: "milk_use", lotId: null, quantity: "12.5", unit: "litre" };
  for (const list of [places, [], null])
    expect(milkOut.read({ kind: "milk_use", quantity: "12,5", day }, list)).toEqual({
      work: { day, place: null, operation },
    });
});

test("F07-CA3 • sem dizer se foi coleta, consumo ou descarte não há lançamento", () => {
  const missing = { kind: "Escolha coleta, consumo ou descarte." };
  for (const kind of ["", "milk_production", "toString"])
    expect(errorsOf({ kind }), kind).toEqual(missing);
});

test.each(["0", "0,000", "-3", "12.5", "1,2345", "doze", "1e3", "1234567890123"])(
  "F07-CA3 • “%s” não vira quantidade",
  (quantity) => {
    expect(errorsOf({ quantity })).toEqual({
      quantity: "Use um número maior que zero, com até três casas depois da vírgula.",
    });
  },
);

test("F07-CA3 • todos os erros aparecem de uma vez, cada um no seu campo", () => {
  expect(milkOut.read({ quantity: " ", lotId: coffee.id, day: "2026-06-09" }, places)).toEqual({
    errors: {
      kind: "Escolha coleta, consumo ou descarte.",
      quantity: "Informe quantos litros saíram.",
      tank: "Escolha um tanque da lista ou use Conferir depois.",
      day: "Use o dia de hoje ou um dia anterior.",
    },
  });
});

test("F07-CA1 • na correção, o tipo volta inteiro mesmo sem a escolha na tela", () => {
  const read = milkOut.read({ ...milkOut.fieldsOf(collection), quantity: "495", day }, places);
  expect(read).toMatchObject({ work: { operation: { ...collection, quantity: "495" } } });
});

test("F07-CA7 • um registro com aceite ou venda não é uma retirada para esta tela", () => {
  expect(isKnown(collection)).toBe(true);
  expect(isKnown({ ...collection, acceptedLitres: "495" })).toBe(false);
  expect(isKnown({ ...collection, saleId: null })).toBe(false);
  expect(isKnown({ ...collection, quantity: "0" })).toBe(false);
});

test("F07-CA5 • as palavras que a equipe lê não falam de saldo, aceite, venda nem preço", () => {
  const { facts, summary, tell } = milkOut;
  const words = milkOut.words();
  const nameOf = () => "Tanque 1";
  const read = JSON.stringify([
    milkOut.form(),
    words.nothing,
    words.never,
    summary(collection, "Tanque 1"),
    facts(collection, nameOf),
    tell(collection, nameOf),
  ]);
  expect(read).not.toMatch(/saldo|aceit|venda|preço|laticínio|R\$/i);
});

test("F07-CA3 • a recusa por falta de leite manda rever a retirada, sem dizer que gravou", () => {
  const [title, text] = milkOut.why?.("INSUFFICIENT_STOCK", collection, null, asked) ?? [];
  expect(title).toBe("Não há tanto leite no tanque");
  expect(text).toMatch(/^Nada foi gravado\. Revise a quantidade/);
});

test("F07-CA3 • só na coleta a recusa do estado fala do aceite", () => {
  expect(milkOut.why?.("INVALID_STATE", collection, null, asked)?.[1]).toContain("aceite");
  expect(
    milkOut.why?.("INVALID_STATE", { ...collection, kind: "milk_use" }, null, asked),
  ).toBeNull();
});

test("F07-CA1 • a saída fica ao lado da ordenha, em Leite", () => {
  const area = areaOf("milk-out");
  expect(area?.forms.map(({ form }) => form)).toEqual(["milk", "milk-out"]);
  expect(area && tellOffers(area)).toBe("Ordenha, coleta, consumo ou descarte");
  for (const kind of milkOut.kinds) expect(tradeOf({ kind })).toBe(milkOut);
});
