import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isInstant,
  isReceipt,
  isRecord,
  isWhole,
  type Problem,
  problemOf,
  type Receipt,
} from "./api.js";
import { type Collection, readDayCollections } from "./collections-api.js";
import { words } from "./days-api.text.js";
import type { RecordEntry } from "./entries-api.js";
import { type Activity, activities, fronts } from "./lots-api.js";
import { listOf } from "./numbers.js";
import { readDayEntries } from "./review-api.js";
import { createStore } from "./store.js";

// O dia da fazenda, só da gestão: o que já se sabe, o que falta e as três decisões. Quem diz se o dia
// pode fechar é o servidor. Aqui só se lê o que falta, para mostrar o caminho.

type Schemas = components["schemas"];
export type WorkDay = Schemas["WorkDay"];
type Check = Schemas["Check"];
export type Outcome = Exclude<Check, "unknown">;
export type Action = Schemas["DayCommand"]["action"];

/** `unknown`: ninguém conferiu a atividade no dia. Isso não é zero nem dia parado. */
export const outcomes = (): Record<Check, string> => words().outcomes;

const checks: Record<Check, true> = { unknown: true, movement: true, no_activity: true };
const isCheck = (value: unknown) => typeof value === "string" && Object.hasOwn(checks, value);
const isMoment = (value: unknown) => value === null || isInstant(value);

/** Só o dia pedido. Fechado e hora de fechamento andam juntos: um sem o outro não se mostra. */
export const isWorkDay =
  (day: string) =>
  (value: unknown): value is WorkDay =>
    isRecord(value) &&
    value.day === day &&
    isDay(value.day) &&
    isWhole(value.version, 1) &&
    (value.status === "open" || value.status === "closed" || value.status === "reopened") &&
    fronts.every((activity) => isCheck(value[activity])) &&
    typeof value.expensesChecked === "boolean" &&
    isWhole(value.unresolved, 0) &&
    isMoment(value.lastReceivedAt) &&
    isMoment(value.closedAt) &&
    (value.status === "closed") === (value.closedAt !== null) &&
    (value.checkedAt === undefined || isInstant(value.checkedAt));

type Asking = Pick<Farm, "post">;

export const readDay = (farm: Asking, day: string) =>
  farm.post("/api/days/status", { day }, isWorkDay(day));

export type WholeDay = {
  now: WorkDay;
  /** O que impede de fechar: por conferir, devolvidos sem solução e litros em discussão. */
  waiting: RecordEntry[];
  returned: RecordEntry[];
  disputed: Collection[];
  /** Coletas sem aceite. Aparecem e não impedem. */
  unaccepted: Collection[];
};

/**
 * A situação primeiro e as listas depois: o que chegar no meio muda a versão, e o servidor recusa a
 * decisão tomada sem ver. Sem nada por resolver as listas nem são pedidas, então um dia fechado nunca
 * aparece com pendência. `known` é a situação que outra resposta já trouxe.
 */
export async function readWholeDay(farm: Farm, day: string, known?: WorkDay): Promise<WholeDay> {
  const now = known ?? (await readDay(farm, day));
  const open = now.unresolved > 0;
  const [waiting, returned, collections] = await Promise.all([
    open ? readDayEntries(farm, day, "pending") : [],
    open ? readDayEntries(farm, day, "returned") : [],
    readDayCollections(farm, day),
  ]);
  return {
    now,
    waiting,
    // A atividade conferida já respondeu a ausência devolvida.
    returned: returned.filter(
      ({ operation }) => operation.kind !== "no_activity" || now[operation.activity] === "unknown",
    ),
    disputed: open ? collections.filter(({ status }) => status === "disputed") : [],
    unaccepted: collections.filter(({ status }) => status === "pending"),
  };
}

/** O recibo vale para a versão que a pessoa estava vendo e traz uma mais nova. */
export const decide = (
  farm: Asking,
  { day, version }: Pick<WorkDay, "day" | "version">,
  action: Action,
  key: string,
) =>
  farm.post(
    "/api/days/checks",
    { day, expectedVersion: version, action } satisfies Schemas["DayCommand"],
    (value): value is Receipt => isReceipt(value) && value.version > version,
    key,
  );

export type View<T> =
  | { state: "loading" }
  | { state: "failed"; problem: Problem }
  | { state: "ready"; value: T; readAt: number; busy: boolean; failed: Problem | null };

/**
 * Leitura que guarda a última que deu certo. Vale sempre o último pedido: o que foi feito depois de
 * uma decisão não pode perder para outro que já estava a caminho.
 */
export function createView<T extends object>(ask: () => Promise<T>) {
  const view = createStore<View<T>>({ state: "loading" });
  let last = 0;
  return {
    read: view.read,
    subscribe: view.subscribe,
    async load() {
      last += 1;
      const mine = last;
      const before = view.read();
      const kept = before.state === "ready" ? before : null;
      view.put(kept ? { ...kept, busy: true } : { state: "loading" });
      const answer = await ask().catch(problemOf);
      if (mine !== last) return;
      if (typeof answer !== "string")
        view.put({ state: "ready", value: answer, readAt: Date.now(), busy: false, failed: null });
      else if (kept && answer !== "FORBIDDEN" && answer !== "UNAUTHENTICATED")
        view.put({ ...kept, busy: false, failed: answer });
      else view.put({ state: "failed", problem: answer });
    },
  };
}

/** Nada chegou e nada foi decidido neste dia: qualquer fato ou decisão passa da versão 1. */
export const isBlank = ({ version }: WorkDay) => version === 1;

/** O que ainda pede decisão, em uma linha: “Café, Leite e os gastos”. Vazio: nada. */
export function tellMissing(now: Pick<WorkDay, Activity | "expensesChecked" | "unresolved">) {
  const missing = fronts.filter((activity) => now[activity] === "unknown").map(nameOf);
  if (!now.expensesChecked) missing.push(words().expenses);
  if (now.unresolved > 0) missing.push(words().unresolved);
  return listOf(missing);
}
const nameOf = (activity: Activity) => activities()[activity];
export const tellFronts = (some: readonly Activity[]) => listOf(some.map(nameOf));
