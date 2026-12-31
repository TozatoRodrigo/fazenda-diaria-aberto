import { isNamed } from "./cited.js";
import { listOf } from "./numbers.js";
import type { WorkName } from "./route.js";
import type { NameOf, Operation, Trade } from "./trade.js";
import { absence } from "./trade-absence.js";
import { cattle } from "./trade-cattle.js";
import { spending } from "./trade-expense.js";
import { harvesting } from "./trade-harvest.js";
import { milking } from "./trade-milk.js";
import { milkOut } from "./trade-milk-out.js";
import { processing } from "./trade-processing.js";
import { weighing } from "./trade-weighing.js";
import { words } from "./works.text.js";

// Os tipos de lançamento que o aplicativo conhece. Um formulário novo entra em `trades` e, se a área
// dele ainda não existe, em `areas`. Fora daqui ninguém pergunta qual é o tipo.

/** Lidos só no uso, porque as telas de um tipo também usam o que está aqui. */
const trades: Partial<Record<WorkName, () => Trade>> = {
  milk: () => milking,
  "milk-out": () => milkOut,
  harvest: () => harvesting,
  processing: () => processing,
  cattle: () => cattle,
  weighing: () => weighing,
  expense: () => spending,
  absence: () => absence,
};

/** Nulo: este formulário ainda não existe. */
export const tradeFor = (form: WorkName): Trade | null => trades[form]?.() ?? null;

const find = (kind: unknown) => {
  for (const trade of Object.values(trades))
    if (trade().kinds.some((known) => known === kind)) return trade();
  return null;
};

/** O tipo existe e o conteúdo tem o formato dele. */
export const isKnown = (value: Record<string, unknown>) => find(value.kind)?.is(value) ?? false;

/** Um registro guardado por uma versão mais nova pode ter tipo que esta não conhece. */
export const seek = ({ kind }: Pick<Operation, "kind">): Trade | null => find(kind);

/** Só para o que já passou por `isKnown`. */
export function tradeOf(operation: Pick<Operation, "kind">): Trade {
  const trade = seek(operation);
  if (!trade) throw new Error(`Lançamento sem tela: ${operation.kind}`);
  return trade;
}

/** O que há de gente na linha de um registro: o que se gastou e os lotes com nome, na ordem dela. */
export const citedIn = (operation: Operation, nameOf: NameOf): string[] => [
  ...("category" in operation ? [operation.category] : []),
  ...(seek(operation)?.lots(operation) ?? []).filter((lot) => isNamed(nameOf, lot)).map(nameOf),
];

/** O nome dos lotes de um registro, ou nulo quando algum não tem nome aqui. */
export function placeOf(operation: Operation, nameOf: (lot: string) => string | null) {
  const names = seek(operation)?.lots(operation).map(nameOf) ?? [];
  return names.length && names.every((name) => name !== null) ? names.join(" → ") : null;
}

type AreaId = keyof ReturnType<typeof words>["areas"];
export type Area = {
  id: AreaId;
  image?: string;
  icon?: "price" | "calendar";
  forms: readonly WorkName[];
};
/** As linhas de Anotar, na ordem do desenho. A que ainda não tem formulário não aparece. */
const areas: readonly Area[] = [
  { id: "milk", image: "/milk.svg", forms: ["milk", "milk-out"] },
  { id: "coffee", image: "/coffee.svg", forms: ["harvest", "processing"] },
  { id: "cattle", image: "/beef.svg", forms: ["cattle", "weighing"] },
  { id: "expense", icon: "price", forms: ["expense"] },
  { id: "absence", icon: "calendar", forms: ["absence"] },
];

type Offered = Omit<Area, "forms"> & { name: string; forms: { form: WorkName; trade: Trade }[] };
/** As áreas com o que já se pode anotar em cada uma. */
export const offered = (): Offered[] =>
  areas
    .map(({ forms, ...area }) => ({
      ...area,
      name: words().areas[area.id],
      forms: forms.flatMap((form) => {
        const trade = tradeFor(form);
        return trade ? [{ form, trade }] : [];
      }),
    }))
    .filter(({ forms }) => forms.length > 0);

/** A área de um formulário, para a pessoa passar ao outro sem voltar. */
export const areaOf = (name: WorkName) =>
  offered().find(({ forms }) => forms.some(({ form }) => form === name)) ?? null;

/** “Ordenha, coleta, consumo ou descarte”. */
export function tellOffers({ forms }: Offered) {
  const text = listOf(
    forms.flatMap(({ trade }) => trade.form().offers),
    "or",
  );
  return text.charAt(0).toUpperCase() + text.slice(1);
}
