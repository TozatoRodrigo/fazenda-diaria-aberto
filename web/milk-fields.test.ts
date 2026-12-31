import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Place } from "./cipher.js";
import { readMilk } from "./milk-fields.js";
import { id } from "./testing.js";
import type { Fields } from "./work-draft.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-06-09T02:55:00.000Z") }));
afterEach(() => vi.useRealTimers());

const day = "2026-06-08";
const tank: Place = { id: id(301), label: "Tanque 1", activity: "milk", unit: "litre" };
const coffee: Place = { id: id(303), label: "Conilon", activity: "coffee", unit: "bag60kg" };
const places = [tank, coffee];

const errorsOf = (fields: Fields, from: Place[] | null = places) => {
  const read = readMilk({ day, quantity: "520", ...fields }, from);
  return "errors" in read ? read.errors : null;
};

test("F05-CA2 • 520 L no Tanque 1 como total do dia", () => {
  expect(readMilk({ day, quantity: "520", mode: "day", lotId: tank.id }, places)).toEqual({
    work: {
      day,
      place: "Tanque 1",
      operation: {
        kind: "milk_production",
        lotId: tank.id,
        measurement: { mode: "day" },
        quantity: "520",
        unit: "litre",
      },
    },
  });
});

test("F05-CA3 • 12,5 L da manhã sem tanque: o destino vai vazio, mesmo sem a lista", () => {
  const work = {
    day,
    place: null,
    operation: {
      kind: "milk_production",
      lotId: null,
      measurement: { mode: "shift", shift: "morning" },
      quantity: "12.5",
      unit: "litre",
    },
  };
  const fields = { day, quantity: "12,5", mode: "shift", shift: "morning" };
  for (const list of [places, [], null]) expect(readMilk(fields, list)).toEqual({ work });
});

test("F05-CA3 • quem volta a Total do dia não leva o turno que tinha escolhido", () => {
  const read = readMilk({ day, quantity: "520", mode: "day", shift: "night" }, places);
  expect(read).toMatchObject({ work: { operation: { measurement: { mode: "day" } } } });
  expect(JSON.stringify(read)).not.toContain("night");
});

test("F05-CA3 • sem turno não há lançamento", () => {
  const missing = { shift: "Escolha o turno da ordenha." };
  expect(errorsOf({ mode: "shift" })).toEqual(missing);
  expect(errorsOf({ mode: "shift", shift: "madrugada" })).toEqual(missing);
});

test.each(["0", "0,000", "-3", "12.5", "1,2345", "doze", "1e3", "1234567890123"])(
  "F05-CA3 • “%s” não vira quantidade",
  (quantity) => {
    expect(errorsOf({ quantity })).toEqual({
      quantity: "Use um número maior que zero, com até três casas depois da vírgula.",
    });
  },
);

test("F05-CA3 • em branco, a tela pede a quantidade", () => {
  for (const quantity of ["", "  "])
    expect(errorsOf({ quantity })).toEqual({
      quantity: "Informe quantos litros foram tirados.",
    });
});

test("F05-CA2 • dia passado vale e dia depois de hoje não, no relógio da fazenda", () => {
  expect(errorsOf({ day: "2026-06-01" })).toBe(null);
  expect(errorsOf({ day })).toBe(null);
  expect(errorsOf({ day: "2026-06-09" })).toEqual({
    day: "Use o dia de hoje ou um dia anterior.",
  });
  for (const wrong of ["", "impossible", "2026-06-31"])
    expect(errorsOf({ day: wrong })).toEqual({ day: "Informe o dia da ordenha." });
});

test("F05-CA2 • tanque que saiu da lista ou lote de outra atividade não vai no lançamento", () => {
  const wrong = { tank: "Escolha um tanque da lista ou use Conferir depois." };
  expect(errorsOf({ lotId: id(399) })).toEqual(wrong);
  expect(errorsOf({ lotId: coffee.id })).toEqual(wrong);
  expect(errorsOf({ lotId: tank.id }, null)).toEqual(wrong);
});

test("F05 • todos os erros aparecem de uma vez", () => {
  const all = readMilk({ mode: "shift", lotId: id(399) }, places);
  expect(Object.keys("errors" in all ? all.errors : {}).sort()).toEqual([
    "day",
    "quantity",
    "shift",
    "tank",
  ]);
});
