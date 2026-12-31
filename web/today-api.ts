import type { components } from "../contrato/generated.js";
import { type Farm, isInstant, isNote, isRecord, isWhole, refusalOf } from "./api.js";
import { isWorkDay } from "./days-api.js";
import { type Lot, searchLots } from "./lots-api.js";
import { isQuantity } from "./numbers.js";
import { words } from "./today-api.text.js";

// O painel da gestão em uma resposta só. Totais, parcelas e prazos vêm prontos do servidor. Aqui se
// confere a forma e se descreve a linha do leite.

export type Today = components["schemas"]["Today"];
type Delivery = Today["milkDeliveries"][number];

/** Quantos dias a linha do leite e a conta do prazo alcançam. */
export const span = 14;

const daysBefore = (day: string, count: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10);

const isCosts = (value: unknown): value is Today["costs"] =>
  isRecord(value) &&
  ["coffeeCents", "beefCents", "milkCents", "generalCents", "totalCents"].every((name) =>
    isWhole(value[name], 0),
  );

/** Os dias corridos até o pedido, sem faltar nenhum: dia que some viraria uma linha sem lacuna. */
const isDeliveries = (day: string, value: unknown): value is Delivery[] =>
  Array.isArray(value) &&
  value.length === span &&
  value.every(
    (item, index) =>
      isRecord(item) &&
      item.day === daysBefore(day, span - 1 - index) &&
      (item.litres === null || isQuantity(item.litres)),
  );

/** Só o dia e o período pedidos. */
const isToday =
  (day: string, from: string) =>
  (value: unknown): value is Today =>
    isRecord(value) &&
    isWorkDay(day)(value.workDay) &&
    isInstant(value.asOf) &&
    isWhole(value.paidCents, 0) &&
    isWhole(value.dueTodayCents, 0) &&
    isCosts(value.costs) &&
    value.costFrom === from &&
    isDeliveries(day, value.milkDeliveries) &&
    (value.mostRecentNote === null || isNote(value.mostRecentNote)) &&
    typeof value.trendAvailable === "boolean" &&
    isWhole(value.daysClosedByDeadline, 0) &&
    isWhole(value.daysObserved, value.daysClosedByDeadline) &&
    value.daysObserved <= span;

type Asking = Pick<Farm, "post">;
/** `from` nulo é o dia 1º do mês. */
type Period = { day: string; from: string | null };

function ask(farm: Asking, { day, from }: Period) {
  const start = from && from <= day ? from : `${day.slice(0, 8)}01`;
  return farm.post("/api/today", { day, from: start }, isToday(day, start));
}

/**
 * O dia que vale é o do servidor. Se ele recusa o dia deste aparelho porque ainda não chegou, o
 * relógio daqui está adiantado: vale o último dia confirmado ou, sem nenhum, o de ontem.
 */
export const readToday = (farm: Asking, { day, from }: Period, confirmed: string | null) =>
  ask(farm, { day, from }).catch((error: unknown) => {
    if (refusalOf(error) !== "FUTURE_DAY") throw error;
    return ask(farm, { day: confirmed ?? daysBefore(day, 1), from });
  });

/**
 * O lote de café beneficiado para simular a venda: o primeiro com saca livre. Sem ele, o que ainda
 * espera o saldo. A lista vem em partes, e o lote pode estar em qualquer uma.
 */
export async function findCoffee(farm: Asking): Promise<{ lot: Lot | null }> {
  const isFree = ({ free }: Lot) => Number(free) > 0;
  const coffee: Lot[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof searchLots>> = await searchLots(
      farm,
      50,
      cursor ?? undefined,
    );
    coffee.push(...page.items.filter(({ definition }) => definition.unit === "bag60kg"));
    cursor = page.nextCursor === cursor ? null : page.nextCursor;
  } while (cursor && !coffee.some(isFree));
  return {
    lot: coffee.find(isFree) ?? coffee.find(({ free }) => free === null) ?? coffee[0] ?? null,
  };
}

/** “50%”. A parte que existe nunca vira zero, e sem total não há proporção. */
export function shareOf(cents: number, totalCents: number): string {
  const share = totalCents && Math.round((100 * cents) / totalCents);
  return cents && !share ? words().tiny : `${share}%`;
}

export type Known = { day: string; litres: string };

/** Os trechos da linha. Dia sem informação separa um do outro, e zero confirmado não. */
export function runsOf(days: readonly Delivery[]): Known[][] {
  const runs: Known[][] = [[]];
  for (const { day, litres } of days)
    if (litres === null) runs.push([]);
    else runs.at(-1)?.push({ day, litres });
  return runs.filter((run) => run.length > 0);
}

const thousandths = (litres: string) => Math.round(Number(litres) * 1000);

export type Trend = {
  first: Known;
  last: Known;
  way: "up" | "down" | "same";
  /** Quanto mudou, sempre positivo. */
  litres: string;
};
/** Do primeiro ao último dia do trecho mais novo com base. Quem diz se há base é o servidor. */
export function trendOf({
  trendAvailable,
  milkDeliveries,
}: Pick<Today, "trendAvailable" | "milkDeliveries">): Trend | null {
  const run = runsOf(milkDeliveries).findLast(({ length }) => length >= 3);
  const [first, last] = [run?.[0], run?.at(-1)];
  if (!trendAvailable || !first || !last) return null;
  const change = thousandths(last.litres) - thousandths(first.litres);
  return {
    first,
    last,
    way: change > 0 ? "up" : change < 0 ? "down" : "same",
    litres: String(Math.abs(change) / 1000),
  };
}
