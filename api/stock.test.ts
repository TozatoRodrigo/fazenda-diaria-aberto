import { expect, test } from "vitest";
import { availability, openingRefusal, type Stock } from "./stock.js";

const stock = (unit: Stock["unit"], physical: string | null, reserved = "0", eligible = 0) =>
  availability({ unit, physical, reserved, eligibleHeads: unit === "head" ? `${eligible}` : null });

test("F04 CA1 • sem saldo conhecido, nada se sabe do livre nem do que pode ser vendido", () => {
  for (const unit of ["litre", "bag60kg", "kgHarvest", "head"] as const) {
    expect(stock(unit, null)).toEqual({ free: null, availableToSell: null });
  }
});

test("F04 CA2 e CA3 • livre é o físico menos o reservado, exato até a terceira casa", () => {
  for (const [physical, reserved, free] of [
    ["0", "0", "0"],
    ["40", "0", "40"],
    ["100.000", "20.000", "80"],
    ["0.3", "0.1", "0.2"],
    ["40.500", "0", "40.5"],
    ["10", "9.999", "0.001"],
    ["20", "20", "0"],
    ["999999999999.999", "0.001", "999999999999.998"],
  ] as const) {
    for (const unit of ["litre", "bag60kg"] as const) {
      expect(stock(unit, physical, reserved)).toEqual({ free, availableToSell: free });
    }
  }
});

test("F04 CA3 • café em processamento tem saldo livre e zero à venda", () => {
  expect(stock("kgHarvest", "900")).toEqual({ free: "900", availableToSell: "0" });
});

test("F04 CA3 • no gado, a venda para nos elegíveis que ainda não foram reservados", () => {
  for (const [physical, reserved, eligible, free, availableToSell] of [
    ["12", "0", 8, "12", "8"],
    ["12", "3", 8, "9", "5"],
    ["12", "8", 8, "4", "0"],
    ["12", "8", 6, "4", "0"],
    ["12", "0", 0, "12", "0"],
    ["5", "0", 8, "5", "5"],
    ["5", "2", 8, "3", "3"],
  ] as const) {
    expect(stock("head", physical, reserved, eligible)).toEqual({ free, availableToSell });
  }
  expect(
    availability({ unit: "head", physical: "12", reserved: "0", eligibleHeads: null }),
  ).toEqual({ free: "12", availableToSell: null });
});

test("F04 CA4 • abertura só no lote sem saldo, na unidade dele e com os elegíveis cabendo nela", () => {
  const day = "2026-06-01";
  const lot = { unit: "head", physical: null, eligibleHeads: "8" } as const;
  const twelve = { day, quantity: "12", unit: "head" } as const;
  expect(openingRefusal(lot, twelve)).toBeUndefined();
  expect(openingRefusal(lot, { ...twelve, quantity: "8" })).toBeUndefined();
  expect(openingRefusal({ ...lot, eligibleHeads: null }, twelve)).toBeUndefined();
  expect(openingRefusal(lot, { ...twelve, quantity: "7" })).toBe("INVALID_STATE");
  expect(openingRefusal({ ...lot, physical: "0" }, twelve)).toBe("INVALID_STATE");
  expect(openingRefusal(lot, { ...twelve, unit: "litre" })).toBe("INCOMPATIBLE_UNIT");
});
