import { type Farm, id } from "./farm.js";
import type { Operation } from "./farm-trades.js";

// Dois lotes de café e os lançamentos que mexem neles. As regras são as de `farm-trades.ts`,
// `farm-entries.ts` e `farm-lots.ts`: aqui só há dados inventados.

type Of<K extends Operation["kind"]> = Extract<Operation, { kind: K }>;

/** O café colhido, em kg, e o beneficiado, em sacas. O nome é curto para caber na letra maior. */
export const harvested = { id: id(306), label: "Talhão Sul" };
export const bagged = { id: id(307), label: "Conilon 2026" };

/** Uma colheita de 900 kg inventada, para começar a lista ou o corpo de um pedido. */
export const harvest = (part: Partial<Of<"coffee_harvest">> = {}): Operation => ({
  kind: "coffee_harvest",
  lotId: harvested.id,
  quantity: "900",
  unit: "kgHarvest",
  ...part,
});

/** Um beneficiamento de 750 kg em 5 sacas. As duas quantidades foram medidas. */
export const milling = (part: Partial<Of<"coffee_processing">> = {}): Operation => ({
  kind: "coffee_processing",
  lotId: harvested.id,
  consumedKg: "750",
  outputLotId: bagged.id,
  bags: "5",
  unit: "bag60kg",
  ...part,
});

/** O que foi contado em cada lote em 1º de junho. Com `null`, ninguém contou ainda. */
type Counted = { kg?: string | null; bags?: string | null };

/** Põe os dois lotes na fazenda, para a gestão ler e para a equipe escolher. */
export function plant(farm: Farm, { kg = "0", bags = "0" }: Counted = {}) {
  const day = "2026-06-01";
  farm.lots.add(
    {
      label: bagged.label,
      definition: { product: "coffee", unit: "bag60kg", crop: "2026" },
      ...(bags !== null && { opening: { day, quantity: bags, unit: "bag60kg" } }),
    },
    bagged.id,
  );
  farm.lots.add(
    {
      label: harvested.label,
      definition: { product: "coffee", unit: "kgHarvest", plot: "Talhão Sul", crop: "2026" },
      ...(kg !== null && { opening: { day, quantity: kg, unit: "kgHarvest" } }),
    },
    harvested.id,
  );
  farm.entries.places.push(
    { ...harvested, activity: "coffee", unit: "kgHarvest" },
    { ...bagged, activity: "coffee", unit: "bag60kg" },
  );
}

export function lotOf(farm: Farm, { id }: { id: string }) {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot) throw new Error("Falta o lote.");
  return lot;
}

/** Quanto há de café colhido e de sacas livres, como o servidor de mentira conta. */
export const stock = (farm: Farm) => [lotOf(farm, harvested).physical, lotOf(farm, bagged).free];

/** O que os lançamentos mexeram em um lote, do mais novo para o primeiro. */
export const moves = (farm: Farm, { id }: { id: string }) =>
  (farm.lots.history.get(id) ?? [])
    .filter(({ kind }) => kind !== "opening")
    .map(({ direction, quantity }) => `${direction} ${quantity}`);
