import type { Estimate } from "./comparison-gap.js";
import type { Lot } from "./lots-api.js";
import type { Offer, Quote, QuoteInput } from "./quotes-api.js";
import { id } from "./testing-id.js";

// Peças dos testes da comparação, com dados inventados. Fora do que vai para o navegador.

const now = "2026-06-08T19:35:00.000Z";
export const asOf = "2026-06-08";

/** 100 sacas com 20 reservadas. */
export const coffee = (order = 3, more: Partial<Lot> = {}): Lot => ({
  id: id(300 + order),
  version: 2,
  label: `Conilon ${order}`,
  definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
  opening: { day: "2026-06-01", quantity: "100", unit: "bag60kg" },
  physical: "100",
  reserved: "20",
  free: "80",
  availableToSell: "80",
  market: "Interior do ES",
  asOf: now,
  ...more,
});
export const unopened = { opening: null, physical: null, free: null, availableToSell: null };

const common = {
  market: "Interior do ES",
  quotedOn: asOf,
  validThrough: "2026-06-10",
  category: "Conilon beneficiado",
  conditions: "Lote A, mesma qualidade",
  quality: "Tipo A",
} as const;
const bag = (unitPriceCents: number) =>
  ({ product: "coffee", unit: "bag60kg", unitPriceCents }) as const;

export const reference: QuoteInput = {
  ...common,
  kind: "reference",
  source: "Referência fictícia ES",
  validThrough: asOf,
  price: bag(83_000),
};
/** R$ 840, com frete de R$ 1.600 e comissão de 1%, para 8 de julho. */
export const offerA: Offer = {
  ...common,
  kind: "offer",
  source: "Telefone",
  buyerAlias: "A",
  price: bag(84_000),
  paymentSchedule: [{ dueOn: "2026-07-08", shareBps: 10_000 }],
  freight: { status: "extra", amountCents: 160_000 },
  commission: { status: "extra", rateBps: 100 },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
};
/** R$ 825 na fazenda, sem nada por fora, para 10 de junho. */
export const offerB: Offer = {
  ...offerA,
  source: "Visita à fazenda",
  buyerAlias: "B",
  price: bag(82_500),
  paymentSchedule: [{ dueOn: "2026-06-10", shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
};
export const quote = (order: number, data: QuoteInput, state: Quote["state"] = "valid"): Quote => ({
  id: id(700 + order),
  data,
  state,
  consultedAt: now,
});

/** As duas contas de 80 sacas, como o servidor responde. */
export const estimateA: Estimate = {
  offerId: id(701),
  status: "estimate",
  pricedQuantity: "80",
  unit: "bag60kg",
  grossCents: 6_720_000,
  bonusCents: 0,
  freightCents: 160_000,
  commissionCents: 67_200,
  discountCents: 0,
  netCents: 6_492_800,
  expected: [{ dueOn: "2026-07-08", amountCents: 6_492_800 }],
  missing: [],
};
export const estimateB: Estimate = {
  ...estimateA,
  offerId: id(702),
  grossCents: 6_600_000,
  freightCents: 0,
  commissionCents: 0,
  netCents: 6_600_000,
  expected: [{ dueOn: "2026-06-10", amountCents: 6_600_000 }],
};
/** A mesma conta sem o que falta: o líquido fica em aberto. */
export const incomplete = (
  missing: Estimate["missing"],
  more: Partial<Estimate> = {},
): Estimate => ({
  ...estimateA,
  status: "incomplete",
  netCents: null,
  expected: [],
  missing,
  ...more,
});
export const noValues = {
  pricedQuantity: null,
  grossCents: null,
  bonusCents: null,
  freightCents: null,
  commissionCents: null,
  discountCents: null,
} as const;
