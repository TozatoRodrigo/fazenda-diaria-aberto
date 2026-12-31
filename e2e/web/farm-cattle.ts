import type { components } from "../../contrato/generated.js";
import { type Reply, refuse } from "./farm.js";

// O que é só do gado no servidor de mentira, com as regras da API da F09: quantas cabeças podem ser
// vendidas e a pesagem que vale no lote.

type Schemas = components["schemas"];
type Lot = Schemas["Lot"];
type Entry = Schemas["Entry"];
type Weight = NonNullable<Extract<Schemas["LotDefinition"], { product: "beef" }>["weight"]>;
type Eligible = Extract<Schemas["StockCorrection"], { kind: "eligible" }>;

/** Por que a API não aceita essas cabeças para vender, na ordem dela. */
export function refuseEligible(
  { definition, opening, physical }: Lot,
  { day, eligibleHeads }: Eligible,
  today: string,
): Reply | null {
  if (!Number.isInteger(eligibleHeads) || eligibleHeads < 0) return refuse(400, "INVALID_INPUT");
  if (definition.product !== "beef") return refuse(422, "INCOMPATIBLE_UNIT");
  if (day > today) return refuse(422, "FUTURE_DAY");
  if (!opening) return refuse(422, "INCOMPLETE_DATA");
  if (day < opening.day) return refuse(422, "BEFORE_OPENING");
  return eligibleHeads > Number(physical) ? refuse(422, "INVALID_STATE") : null;
}

/** O peso informado quando o lote foi aberto, que vale enquanto não houver pesagem mais nova. */
const registered = new WeakMap<Lot, Weight | null>();

/**
 * Quantas cabeças tinha a pesagem que vale. No peso do cadastro são as da abertura. Sem saber, o campo
 * não vem, como na API.
 */
export function countWeighed(lot: Lot, heads: number | null = Number(lot.opening?.quantity ?? 0)) {
  if (lot.definition.product === "beef" && lot.definition.weight && heads) lot.weighedHeads = heads;
  else delete lot.weighedHeads;
}

/**
 * Vale a pesagem conferida de data mais recente. Na mesma data, vale a anotada por último. A conta é
 * refeita a cada decisão, porque a pesagem que valia pode ter sido corrigida ou desfeita.
 */
export function weighLots(lots: Lot[], entries: Entry[]) {
  for (const lot of lots) {
    const { definition } = lot;
    if (definition.product !== "beef") continue;
    const first = registered.has(lot) ? registered.get(lot) : definition.weight;
    registered.set(lot, first ?? null);
    const [latest] = entries
      .flatMap(({ id, state, occurredAt, receivedAt, operation }) => {
        if (state !== "reviewed" || operation.kind !== "weighing") return [];
        const { weight, heads } = operation;
        if (operation.lotId !== lot.id || weight.weighedOn < (first?.weighedOn ?? "")) return [];
        return [{ weight, heads, order: [weight.weighedOn, occurredAt, receivedAt, id].join(" ") }];
      })
      .sort((a, b) => b.order.localeCompare(a.order));
    definition.weight = latest?.weight ?? first ?? null;
    countWeighed(lot, latest?.heads);
  }
}
