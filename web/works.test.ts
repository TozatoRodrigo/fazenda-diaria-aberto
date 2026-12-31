import { expect, test } from "vitest";
import { isKnown, offered, placeOf, seek, tellOffers, tradeFor, tradeOf } from "./works.js";

const tank = "00000000-0000-4000-8000-000000000301";
const milk = {
  kind: "milk_production",
  lotId: tank,
  quantity: "520",
  unit: "litre",
  measurement: { mode: "day" },
} as const;

test("F05-CA1 • Anotar oferece só o que tem formulário, com o que se anota em cada área", () => {
  const areas = offered();
  for (const area of areas) {
    expect(area.forms.length, area.name).toBeGreaterThan(0);
    expect(tellOffers(area)).toMatch(/^\p{Lu}/u);
    for (const { form, trade } of area.forms) expect(tradeFor(form)).toBe(trade);
  }
  const [first] = areas;
  expect(first?.name).toBe("Leite");
  expect(first?.forms[0]?.trade.form().offers).toContain("ordenha");
});

test("F05-CA5 • o tipo que esta versão não conhece não vira outro nem derruba a tela", () => {
  expect(isKnown(milk)).toBe(true);
  expect(isKnown({ ...milk, quantity: "-1" })).toBe(false);
  for (const kind of ["honey", "", null, undefined, "toString"])
    expect(isKnown({ ...milk, kind }), String(kind)).toBe(false);
  expect(seek({ kind: "honey" as "milk_production" })).toBeNull();
  expect(() => tradeOf({ kind: "honey" as "milk_production" })).toThrow("honey");
});

test("F05-CA1 • o destino só tem nome quando todos os lotes dele têm", () => {
  expect(placeOf(milk, () => "Tanque 1")).toBe("Tanque 1");
  expect(placeOf(milk, () => null)).toBeNull();
  expect(placeOf({ ...milk, lotId: null }, () => "Tanque 1")).toBeNull();
});
