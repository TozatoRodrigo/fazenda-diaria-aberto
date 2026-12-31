import { type Farm, people } from "./farm.js";
import { collectionId, taking } from "./farm-collections.js";
import { lots } from "./farm-lots.js";
import type { Offer, QuoteInput } from "./farm-quotes.js";

// A história do leite para vender, com dados inventados: 520 L contados, uma coleta de 500 L em 8 de
// junho e 20 L livres no tanque.

const market = "Norte do ES";
export const tankSheet = `#/lotes/${lots.tank1}`;
export const collectionSheet = `#/coletas/${collectionId(1)}`;

const dairy = {
  source: "Telefone",
  market,
  quotedOn: "2026-06-08",
  validThrough: "2026-06-10",
  category: "Leite resfriado",
  conditions: "Coleta na fazenda",
} as const;
const litre = (unitPriceCents: number) =>
  ({ product: "milk", unit: "litre", unitPriceCents }) as const;

/** R$ 2,50 por litro, publicado em 8 de junho. */
export const milkReference: QuoteInput = {
  ...dairy,
  kind: "reference",
  source: "Referência fictícia do leite",
  price: litre(250),
};
/** R$ 2,50 por litro para 10 de julho, sem nada por fora. */
export const milkA: Offer = {
  ...dairy,
  kind: "offer",
  buyerAlias: "A",
  price: litre(250),
  paymentSchedule: [{ dueOn: "2026-07-10", shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
};
/** O mesmo prazo, a R$ 2,40. */
export const milkB: Offer = { ...milkA, buyerAlias: "B", price: litre(240) };
/** O acerto: R$ 2,50 por litro, com bônus de R$ 49,50 e desconto de R$ 25. */
export const agreed: Offer = {
  ...milkA,
  buyerAlias: "Laticínio da serra",
  bonusCents: 4_950,
  bonusStatus: "extra",
  discounts: [{ label: "Desconto adicional", charge: { status: "extra", amountCents: 2_500 } }],
};

export function tankOf(farm: Farm) {
  const lot = farm.lots.items.find(({ id }) => id === lots.tank1);
  if (!lot) throw new Error("O Tanque 1 não está na fazenda simulada.");
  return lot;
}

/** Ficam 20 L no tanque, e a coleta de 500 L ainda está sem aceite. Devolve os preços guardados. */
export function tellMilk(farm: Farm, ...prices: QuoteInput[]) {
  const tank = tankOf(farm);
  farm.lots.open(tank, { day: "2026-06-01", quantity: "520", unit: "litre" });
  Object.assign(tank, { market });
  farm.entries.add(people.lia.person, "06-08T16:20", {
    operation: taking("milk_collection", "500"),
    state: "reviewed",
  });
  return farm.quotes.keep(...prices);
}
