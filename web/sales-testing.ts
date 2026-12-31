import { estimateB, offerB, quote } from "./comparison-testing.js";
import type { Offer, Quote } from "./quotes-api.js";
import type { Sale } from "./sales-api.js";
import { id } from "./testing-id.js";

// Vendas inventadas para os testes. Fora do que vai para o navegador.

const priced = (order: number, data: Offer) => quote(order, data) as Quote & { data: Offer };

/** 20 sacas a R$ 825, sem nada por fora, para receber R$ 16.500 em 10 de junho. */
export const coffeeSale: Sale = {
  id: id(951),
  version: 1,
  day: "2026-06-08",
  subject: { product: "coffee", lotId: id(303), lotVersion: 1, bags: "20" },
  offer: priced(2, offerB),
  original: {
    ...estimateB,
    offerId: priced(2, offerB).id,
    pricedQuantity: "20",
    grossCents: 1_650_000,
    netCents: 1_650_000,
    expected: [{ dueOn: "2026-06-10", amountCents: 1_650_000 }],
  },
  state: "reserved",
  reservedRemaining: "20",
  delivered: "0",
  settledCents: null,
  receivedCents: 0,
  settlement: null,
  settlementDeltaCents: null,
  deliveredCarcassKg: null,
  settlementId: null,
  ended: null,
};

const milk: Offer = {
  ...offerB,
  buyerAlias: "Laticínio fictício",
  category: "Leite",
  price: { product: "milk", unit: "litre", unitPriceCents: 270 },
  paymentSchedule: [{ dueOn: "2026-07-15", shareBps: 10_000 }],
};
/** 495 litros já retirados e aceitos. O tanque não muda e nada fica reservado. */
export const milkSale: Sale = {
  ...coffeeSale,
  id: id(952),
  subject: { product: "milk", source: "accepted", collectionId: id(901), collectionVersion: 3 },
  offer: priced(3, milk),
  original: {
    ...coffeeSale.original,
    offerId: priced(3, milk).id,
    unit: "litre",
    pricedQuantity: "495",
    grossCents: 133_650,
    netCents: 133_650,
    expected: [{ dueOn: "2026-07-15", amountCents: 133_650 }],
    referenceMonth: "2026-06",
  },
  state: "delivered",
  reservedRemaining: "0",
};

/** 3 das 8 cabeças aptas, vendidas por arroba: 24 arrobas a R$ 330. */
export const cattleSale: Sale = {
  ...coffeeSale,
  id: id(953),
  subject: {
    product: "beef",
    lotId: id(305),
    lotVersion: 1,
    heads: 3,
    weight: { basis: "average", kg: "240", weighedOn: "2026-05-28" },
  },
  offer: priced(4, {
    ...offerB,
    buyerAlias: "Frigorífico fictício",
    category: "Garrotes de sobreano",
    price: { product: "beef", unit: "arroba", unitPriceCents: 33_000 },
  }),
  original: {
    ...coffeeSale.original,
    offerId: priced(4, offerB).id,
    unit: "arroba",
    pricedQuantity: "24",
    grossCents: 792_000,
    netCents: 792_000,
    expected: [{ dueOn: "2026-06-10", amountCents: 792_000 }],
  },
  reservedRemaining: "3",
};

/** 5 litros que ainda estão no Tanque 1. */
export const tankSale: Sale = {
  ...milkSale,
  id: id(954),
  subject: { product: "milk", source: "tank", lotId: id(301), lotVersion: 2, litres: "5" },
  original: {
    ...milkSale.original,
    pricedQuantity: "5",
    grossCents: 1350,
    netCents: 1350,
    expected: [{ dueOn: "2026-07-15", amountCents: 1350 }],
  },
  state: "reserved",
  reservedRemaining: "5",
};

export const cancelled = (sale: Sale, quantity: string): Sale => ({
  ...sale,
  version: sale.version + 1,
  state: "cancelled",
  reservedRemaining: "0",
  ended: {
    kind: "cancellation",
    quantity,
    reason: "buyer_withdrew",
    actor: { id: id(2), alias: "Gestão" },
    at: "2026-06-08T19:40:00.000Z",
  },
});
