import type { Estimate } from "./comparison-gap.js";
import { asOf, estimateA, offerB, quote } from "./comparison-testing.js";
import type { Lot } from "./lots-api.js";
import type { Offer } from "./quotes-api.js";
import { id } from "./testing-id.js";

// Peças do gado nos testes da comparação, com dados inventados. Fora do que vai para o navegador.

type Weight = NonNullable<Extract<Lot["definition"], { product: "beef" }>["weight"]>;
export const weightOf = (kg: string, basis: Weight["basis"] = "average"): Weight => ({
  basis,
  kg,
  weighedOn: "2026-06-05",
});

/** Doze garrotes livres e aptos. Sem outra coisa dita, a média é de 450 kg e as doze foram pesadas. */
export function herd(weight: Weight | null = weightOf("450"), more: Partial<Lot> = {}): Lot {
  const category = "Garrotes";
  return {
    id: id(309),
    version: 4,
    label: "Garrotes da venda",
    definition: { product: "beef", unit: "head", category, eligibleHeads: 12, weight },
    opening: { day: "2026-06-01", quantity: "12", unit: "head" },
    physical: "12",
    reserved: "0",
    free: "12",
    availableToSell: "12",
    market: "Interior do ES",
    asOf: "2026-06-08T19:35:00.000Z",
    ...(weight && { weighedHeads: 12 }),
    ...more,
  };
}

const { quality: _coffee, ...plain } = offerB;
const beef = (unit: "head" | "kgLive" | "arroba", unitPriceCents: number, more = {}): Offer => ({
  ...plain,
  category: "Garrotes",
  buyerAlias: unit,
  price: { product: "beef", unit, unitPriceCents },
  ...more,
});
/** Os mesmos animais por R$ 5.250 a cabeça, R$ 11,70 o kg vivo e R$ 340 a arroba. */
export const byHead = quote(11, beef("head", 525_000));
export const byKg = quote(12, beef("kgLive", 1170));
export const byArroba = quote(
  13,
  beef("arroba", 34_000, { freight: { status: "extra", amountCents: 60_000 } }),
);
export const boardPrice = quote(14, {
  kind: "reference",
  source: "Boletim fictício do gado",
  market: "Interior do ES",
  category: "Garrotes",
  conditions: "Na fazenda",
  quotedOn: asOf,
  validThrough: "2026-06-10",
  price: { product: "beef", unit: "arroba", unitPriceCents: 33_000 },
});

/** As três contas de 12 cabeças, como o servidor responde. */
const estimate = (
  { id: offerId }: { id: string },
  unit: Estimate["unit"],
  pricedQuantity: string,
  grossCents: number,
  freightCents = 0,
  dueOn = "2026-06-10",
): Estimate => {
  const netCents = grossCents - freightCents;
  return {
    ...estimateA,
    offerId,
    unit,
    pricedQuantity,
    grossCents,
    freightCents,
    commissionCents: 0,
    netCents,
    expected: [{ dueOn, amountCents: netCents }],
  };
};
export const headEstimate = estimate(byHead, "head", "12", 6_300_000);
export const kgEstimate = estimate(byKg, "kgLive", "5400", 6_318_000);
export const arrobaEstimate = estimate(
  byArroba,
  "arroba",
  "187.2",
  6_364_800,
  60_000,
  "2026-07-08",
);
