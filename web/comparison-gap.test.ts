import { describe, expect, it } from "vitest";
import { type Comparison, type Estimate, gapBetween, subtotalOf } from "./comparison-gap.js";
import { id } from "./testing.js";

const asOf = "2026-06-08";

/** Uma conta completa, só com o que a diferença lê. */
const estimate = (offer: number, netCents: number, ...due: string[]): Estimate => ({
  offerId: id(offer),
  status: "estimate",
  pricedQuantity: "80",
  unit: "bag60kg",
  grossCents: 6_720_000,
  bonusCents: 0,
  freightCents: 0,
  commissionCents: 0,
  discountCents: 0,
  netCents,
  expected: due.map((dueOn) => ({ dueOn, amountCents: 1 })),
  missing: [],
});
const a = estimate(1, 6_492_800, "2026-07-08");
const b = estimate(2, 6_600_000, "2026-06-10");

const gap = (one: Estimate, other: Estimate, bags = "80") => {
  const found = gapBetween(one, other, bags);
  return found && { ...found, lead: found.lead.offerId };
};

describe("diferença entre duas ofertas", () => {
  it("F17-CA3 • em 80 sacas, B deixa R$ 1.072 a mais, R$ 13,40 por saca e 28 dias antes", () => {
    const expected = {
      lead: b.offerId,
      cents: 107_200,
      perUnitCents: 1_340,
      days: -28,
      parts: false,
    };
    expect(gap(a, b)).toEqual(expected);
    expect(gap(b, a), "a ordem das ofertas não muda a conta").toEqual(expected);
  });

  it("F17-CA3 • em 40 sacas com o mesmo frete de R$ 1.600, são R$ 1.336 e R$ 33,40 por saca", () => {
    const half = [
      estimate(1, 3_166_400, "2026-07-08"),
      estimate(2, 3_300_000, "2026-06-10"),
    ] as const;
    expect(gap(...half, "40")).toMatchObject({ cents: 133_600, perUnitCents: 3_340, days: -28 });
  });

  it("F17-CA3 • o valor por saca vai ao centavo, com meio centavo para cima", () => {
    const cent = estimate(3, 6_600_001, "2026-06-10");
    expect(gap(b, cent, "2")).toMatchObject({ cents: 1, perUnitCents: 1 });
    expect(gap(b, cent, "2.001"), "menos de meio centavo").toMatchObject({ perUnitCents: 0 });
    // 1.072 reais em 80,5 sacas são 13,3167….
    expect(gap(a, b, "80.5")).toMatchObject({ perUnitCents: 1_332 });
    expect(gap(a, b, "0.001"), "um milésimo de saca").toMatchObject({ perUnitCents: 107_200_000 });
  });

  it("F17-CA3 • com parcelas fora de ordem, vale o último dia de cada oferta", () => {
    const parts = estimate(1, 6_492_800, "2026-08-07", "2026-06-20", "2026-07-08");
    expect(gap(parts, b)).toMatchObject({ days: -58, parts: true });
  });

  it("F17-CA3 • quem deixa mais pode receber no mesmo dia ou depois", () => {
    expect(gap(a, estimate(2, 6_600_000, "2026-07-08"))).toMatchObject({ days: 0 });
    expect(gap(estimate(1, 6_492_800, "2026-06-10"), estimate(2, 6_600_000, "2026-07-08"))).toEqual(
      { lead: b.offerId, cents: 107_200, perUnitCents: 1_340, days: 28, parts: false },
    );
  });

  it("F17-CA3 • líquidos iguais não têm valor por saca", () => {
    expect(gap(a, estimate(2, 6_492_800, "2026-06-10"))).toEqual({
      lead: a.offerId,
      cents: 0,
      perUnitCents: null,
      days: 28,
      parts: false,
    });
  });

  it("F17-CA3 • líquido negativo ou zero entra na diferença e não tem dia para receber", () => {
    expect(gap(estimate(1, -50_000), b)).toEqual({
      lead: b.offerId,
      cents: 6_650_000,
      perUnitCents: 83_125,
      days: null,
      parts: false,
    });
    expect(gap(estimate(1, 0), b)).toMatchObject({ cents: 6_600_000, days: null });
  });

  it("F17-CA4 • conta em aberto ou hipótese não tem diferença", () => {
    expect(gap({ ...a, status: "incomplete", netCents: null, missing: ["freight"] }, b)).toBeNull();
    expect(gap(a, { ...b, status: "hypothesis", missing: ["validity"] })).toBeNull();
  });
});

/** A referência de R$ 830 por saca em um lote. */
const answer = (
  lot: number,
  bags: string,
  grossCents: number | null,
  { version = 1, day = asOf } = {},
): Comparison => {
  const missing = grossCents === null ? (["quality"] as const) : [];
  return {
    subject: { product: "coffee", lotId: id(lot), lotVersion: version, bags },
    reference: {
      referenceId: id(9),
      grossCents,
      asOf: day,
      status: grossCents === null ? "incompatible" : "current",
      missing: [...missing],
    },
    // O líquido das ofertas nunca entra na soma.
    alternatives: [a, b],
    computedAt: "2026-06-08T19:35:00.000Z",
    coverage: { calculated: grossCents !== null, excluded: [...missing] },
  };
};
const first = answer(1, "80", 6_640_000);
const second = answer(2, "10", 830_000);
const other = answer(3, "15", null);

describe("soma de lotes pela referência", () => {
  it("F17-CA5 • 80 e 10 sacas a R$ 830 somam R$ 74.700, em 2 de 3 lotes", () => {
    expect(subtotalOf([first, second, other])).toEqual({ cents: 7_470_000, calculated: 2, of: 3 });
  });

  it("F17-CA10 • consultar o primeiro lote de novo não conta duas vezes", () => {
    expect(subtotalOf([first, other, first])).toEqual({ cents: 6_640_000, calculated: 1, of: 2 });
  });

  it("F17-CA5 • só com lote de fora não há soma, nem de zero", () => {
    expect(subtotalOf([other])).toEqual({ cents: null, calculated: 0, of: 1 });
  });

  it("F17-CA10 • lote em duas versões ou quantidades, outro dia ou resposta sem referência não somam", () => {
    expect(subtotalOf([first, answer(1, "80", 6_640_000, { version: 2 })])).toBeNull();
    expect(subtotalOf([first, answer(1, "40", 3_320_000)])).toBeNull();
    expect(subtotalOf([first, answer(2, "10", 830_000, { day: "2026-06-07" })])).toBeNull();
    expect(subtotalOf([first, { ...second, reference: null }])).toBeNull();
    expect(subtotalOf([])).toBeNull();
  });
});
