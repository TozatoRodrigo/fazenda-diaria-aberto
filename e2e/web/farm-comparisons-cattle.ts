import type { components } from "../../contrato/generated.js";
import type { Offer, QuoteInput } from "./farm-quotes.js";

// O que é só do gado na comparação do servidor de mentira, com as contas e as recusas da API da F18,
// e o lote e os preços inventados que os testes usam.

type Schemas = components["schemas"];
type Beef = Extract<Schemas["Subject"], { product: "beef" }>;
/** Milésimos da unidade do preço, em fração exata: numerador e denominador. */
export type Fraction = [value: bigint, per: bigint];

/** O pedido que se contradiz: rendimento com carcaça já pesada ou cabeças que não cabem na pesagem. */
export function isCoherentHerd(
  { heads, weight, weighedHeads }: Beef,
  yields: (number | undefined)[],
) {
  const given = yields.flatMap((share) => (share === undefined ? [] : [share]));
  const whole = weight?.basis === "total_live" || weight?.basis === "carcass";
  return (
    Number.isInteger(heads) &&
    heads > 0 &&
    given.every((share) => Number.isInteger(share) && share > 0 && share <= 10_000) &&
    (given.length === 0 || weight?.basis !== "carcass") &&
    (weighedHeads === undefined || (whole && weighedHeads >= heads))
  );
}

/** Os animais na unidade do preço, ou o que falta para saber. */
export function herdQuantity(
  { heads, weight, weighedHeads = heads }: Beef,
  unit: Schemas["Unit"],
  yieldBps?: number,
): Fraction | "weight" | "yield" {
  if (unit !== "kgLive" && unit !== "arroba") return [BigInt(heads) * 1000n, 1n];
  if (!weight) return "weight";
  const kg = BigInt(Math.round(Number(weight.kg) * 1000));
  if (weight.basis === "carcass")
    return unit === "kgLive" || weighedHeads > heads ? "weight" : [kg, 15n];
  const live = kg * BigInt(heads);
  const herds = weight.basis === "total_live" ? BigInt(weighedHeads) : 1n;
  if (unit === "kgLive") return [live, herds];
  return yieldBps === undefined ? "yield" : [live * BigInt(yieldBps), herds * 10_000n * 15n];
}

/** O peso das escolhidas depois do rendimento. Só há um peso se o pedido traz um rendimento só. */
export function estimatedCarcass(
  { heads, weight, weighedHeads = heads }: Beef,
  yields: (number | undefined)[],
): Pick<Schemas["ComparisonResult"], "estimatedCarcassKg"> {
  const [share, ...others] = new Set(yields.filter((one) => one !== undefined));
  if (!weight || weight.basis === "carcass" || share === undefined || others.length > 0) return {};
  const live = BigInt(Math.round(Number(weight.kg) * 1000)) * BigInt(heads) * BigInt(share);
  const per = 10_000n * (weight.basis === "total_live" ? BigInt(weighedHeads) : 1n);
  return { estimatedCarcassKg: String(Number((2n * live + per) / (2n * per)) / 1000) };
}

/** Doze garrotes livres e aptos, com média de 450 kg pesada em 5 de junho. */
export const herd = {
  label: "Garrotes da venda",
  definition: {
    product: "beef",
    unit: "head",
    category: "Garrotes",
    eligibleHeads: 12,
    weight: { basis: "average", kg: "450", weighedOn: "2026-06-05" },
  },
  opening: { day: "2026-06-01", quantity: "12", unit: "head" },
  market: "Interior do ES",
} as const satisfies Schemas["LotInput"];

const cattle = {
  market: "Interior do ES",
  quotedOn: "2026-06-08",
  validThrough: "2026-06-10",
  category: "Garrotes",
  conditions: "Na fazenda",
} as const;
const beef = (unit: "head" | "kgLive" | "arroba", unitPriceCents: number) =>
  ({ product: "beef", unit, unitPriceCents }) as const;

/** R$ 5.250 por cabeça, à vista e sem nada por fora. */
export const byHead: Offer = {
  ...cattle,
  kind: "offer",
  source: "Telefone",
  buyerAlias: "Recria do vale",
  price: beef("head", 525_000),
  paymentSchedule: [{ dueOn: "2026-06-10", shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
};
/** R$ 11,70 por kg vivo. */
export const byKg: Offer = {
  ...byHead,
  buyerAlias: "Leilão da serra",
  price: beef("kgLive", 1170),
};
/** R$ 340 por arroba, com R$ 600 de frete por fora e pagamento em 30 dias. */
export const byArroba: Offer = {
  ...byHead,
  buyerAlias: "Frigorífico do norte",
  price: beef("arroba", 34_000),
  paymentSchedule: [{ dueOn: "2026-07-08", shareBps: 10_000 }],
  freight: { status: "extra", amountCents: 60_000 },
};
/** R$ 330 por arroba, só para saber quanto vale. */
export const boardPrice: QuoteInput = {
  ...cattle,
  kind: "reference",
  source: "Boletim fictício do gado",
  price: beef("arroba", 33_000),
};
