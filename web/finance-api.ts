import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isRecord,
  isText,
  isWhole,
  type Problem,
  problemOf,
} from "./api.js";
import { type Center, isCenter, textWrong } from "./expense-fields.js";
import { words } from "./finance-api.text.js";
import { createStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";

// As contas da gestão. Quem soma é o servidor, e a tela só mostra o que ele devolveu.

type Schemas = components["schemas"];
export type Line = Schemas["BalanceLine"];
type FinancePage = Schemas["FinancePage"];
export type Kind = NonNullable<Schemas["FinanceQuery"]["kind"]>;

/** O que a lista mostra. Os totais não mudam com esta escolha. */
export const kinds = (): Readonly<Record<Kind | "all", string>> => words().kinds;

export type Filter = {
  from: string;
  to: string;
  activity: Center | null;
  category: string;
  /** `category` é o nome que a tela dá à parcela a receber deste produto. */
  settled?: Product | undefined;
  kind: Kind | "all";
};

const plain = (category: string) =>
  category.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
/** “Diesel” e “diesel” são a mesma categoria. A regra é a do servidor, a mesma do aviso de repetido. */
export const sameCategory = (one: string, other: string) => plain(one) === plain(other);

/** O que se vende e se acerta. */
export type Product = Exclude<Center, "general">;
/** O nome que o servidor dá à parcela a receber. A consulta só a encontra por ele. */
const stored: Record<Product, string> = {
  coffee: "Acerto de café",
  beef: "Acerto de gado",
  milk: "Acerto de leite",
};
/**
 * O nome da parcela a receber e do que entrou dela, no idioma da tela. Nas outras linhas o nome é a
 * categoria que uma pessoa escreveu, mesmo que ela seja “Acerto de leite”: a resposta é nula.
 */
export const settledName = ({ kind, activity }: Pick<Line, "kind" | "activity">) =>
  (kind === "receivable" || kind === "received") && activity && activity !== "general"
    ? words().settled[activity]
    : null;

/** De que produto é a parcela a receber que a pessoa procura pelo nome que a tela mostra. */
export function settledIn(category: string) {
  const { settled } = words();
  return (Object.keys(stored) as Product[]).find((one) => sameCategory(settled[one], category));
}
/** A categoria da consulta, como o servidor a guarda. */
export const askedCategory = ({ category, settled }: Pick<Filter, "category" | "settled">) =>
  settled ? stored[settled] : category.trim();
/** E como a pessoa a escreveu. Trocado o idioma, o nome que a tela dá troca junto. */
export function shownCategory({ category, settled }: Pick<Filter, "category" | "settled">) {
  const name = settled && words().settled[settled];
  return name && !sameCategory(name, category) ? name : category.trim();
}

/** Do começo do mês até hoje, na hora da fazenda. */
export const firstFilter = (today = dayKey()): Filter => ({
  from: `${today.slice(0, 8)}01`,
  to: today,
  activity: null,
  category: "",
  kind: "all",
});

export function filterWrong({ from, to, category }: Filter) {
  const t = words();
  const wrong: Partial<Record<"from" | "to" | "category", string>> = {};
  const check = (day: string, missing: string) =>
    !day ? missing : isDay(day) ? null : t.noSuchDay;
  const first = check(from, t.pickFirst);
  const last = check(to, t.pickLast);
  const text = category.trim() && textWrong(category, "");
  if (first) wrong.from = first;
  if (last) wrong.to = last;
  else if (!first && to < from) wrong.to = t.lastBefore(nameDay(from));
  if (text) wrong.category = text;
  return wrong;
}

const lineKinds: Record<Line["kind"], true> = {
  cost: true,
  purchase: true,
  investment: true,
  use: true,
  payable: true,
  receivable: true,
  paid: true,
  received: true,
};
const isCents = (value: unknown): value is number => isWhole(value, 0);
const isLine = (value: unknown): value is Line =>
  isRecord(value) &&
  isId(value.id) &&
  isWhole(value.version, 1) &&
  isId(value.originId) &&
  isDay(value.day) &&
  typeof value.kind === "string" &&
  Object.hasOwn(lineKinds, value.kind) &&
  isCents(value.amountCents) &&
  (value.activity === null || isCenter(value.activity)) &&
  isText(value.category) &&
  (value.dueOn === null || isDay(value.dueOn)) &&
  (value.remainingCents === null || isCents(value.remainingCents));

export const isFinancePage = (value: unknown): value is FinancePage => {
  if (!isRecord(value) || !isRecord(value.costs)) return false;
  const { costs } = value;
  return (
    Array.isArray(value.items) &&
    value.items.every(isLine) &&
    (value.nextCursor === null || isText(value.nextCursor)) &&
    ["coffeeCents", "beefCents", "milkCents", "generalCents", "totalCents"].every((name) =>
      isCents(costs[name]),
    ) &&
    Array.isArray(value.expensesByCategory) &&
    value.expensesByCategory.every(
      (item) => isRecord(item) && isText(item.category) && isCents(item.amountCents),
    ) &&
    ["paidCents", "receivedCents", "payableCents", "receivableCents", "investmentCents"].every(
      (name) => isCents(value[name]),
    ) &&
    isInstant(value.asOf)
  );
};

type Search = Omit<Schemas["FinanceQuery"], "cursor" | "limit">;

/** As contas, página por página. A mesma continuação de novo é resposta errada. */
async function* pagesOf(farm: Pick<Farm, "post">, query: Search): AsyncGenerator<Line[]> {
  let cursor: string | null = null;
  do {
    const page: FinancePage = await farm.post(
      "/api/finance/search",
      { ...query, limit: 50, ...(cursor && { cursor }) },
      (value): value is FinancePage =>
        isFinancePage(value) && (value.nextCursor === null || value.nextCursor !== cursor),
    );
    yield page.items;
    cursor = page.nextCursor;
  } while (cursor);
}

/** Procura uma linha nas contas e para na página em que ela está. */
export async function findLine<Found extends Line>(
  farm: Pick<Farm, "post">,
  query: Search,
  isIt: (line: Line) => line is Found,
): Promise<Found | null> {
  for await (const lines of pagesOf(farm, query)) {
    const found = lines.find(isIt);
    if (found) return found;
  }
  return null;
}

/** Todas as linhas que servem, até a última página. */
export async function findLines<Found extends Line>(
  farm: Pick<Farm, "post">,
  query: Search,
  isIt: (line: Line) => line is Found,
): Promise<Found[]> {
  const found: Found[] = [];
  for await (const lines of pagesOf(farm, query)) found.push(...lines.filter(isIt));
  return found;
}

type Totals = Omit<FinancePage, "items" | "nextCursor">;
export type Shown = Totals & {
  /** A consulta que trouxe o que está na tela. */
  filter: Filter;
  lines: Line[];
  next: string | null;
  /** O mesmo período e categoria sem o filtro de atividade. */
  every: Totals;
};
type Step = "search" | "more";
export type Accounts = {
  shown: Shown | null;
  busy: Step | null;
  failed: { what: Step; problem: Problem } | null;
};

/**
 * A consulta das contas. Resposta que falha não apaga a anterior, salvo por perda de acesso. De duas
 * consultas seguidas, só a última aparece.
 */
export function createAccounts(farm: Pick<Farm, "post">, first: Filter) {
  const accounts = createStore<Accounts>({ shown: null, busy: "search", failed: null });
  let asked = first;
  let turn = 0;

  function ask(filter: Filter, limit: number, cursor?: string) {
    const { from, to, activity, kind } = filter;
    const category = askedCategory(filter);
    return farm.post(
      "/api/finance/search",
      {
        from,
        to,
        limit,
        ...(activity && { activity }),
        ...(category && { category }),
        ...(kind !== "all" && { kind }),
        ...(cursor && { cursor }),
      },
      isFinancePage,
    );
  }

  /** `least` é quantas linhas a pessoa já tinha na tela. Reler não encurta a lista dela. */
  async function read(filter: Filter, before: Shown | null, least = 0): Promise<Shown> {
    const [{ items, nextCursor: next, ...totals }, every] = await Promise.all([
      ask(filter, 20, before?.next ?? undefined),
      filter.activity && !before ? ask({ ...filter, activity: null }, 1) : null,
    ]);
    const lines = new Map([...(before?.lines ?? []), ...items].map((line) => [line.id, line]));
    const shown = {
      ...totals,
      filter,
      lines: [...lines.values()],
      next,
      every: every ?? before?.every ?? totals,
    };
    return next && lines.size < least ? read(filter, shown, least) : shown;
  }

  /** Devolve se a resposta chegou à tela. */
  async function run(what: Step, least?: number): Promise<boolean> {
    turn += 1;
    const mine = turn;
    const { shown: before } = accounts.read();
    accounts.put({ shown: before, busy: what, failed: null });
    const answer = await (what === "more" && before
      ? read(before.filter, before)
      : read(asked, null, least)
    ).catch(problemOf);
    if (mine !== turn) return false;
    if (typeof answer === "string") {
      const shown = answer === "FORBIDDEN" ? null : before;
      accounts.put({ shown, busy: null, failed: { what, problem: answer } });
      return false;
    }
    accounts.put({ shown: answer, busy: null, failed: null });
    return true;
  }

  return {
    read: accounts.read,
    subscribe: accounts.subscribe,
    asked: () => asked,
    /** Repete a última consulta. */
    load: () => run("search", accounts.read().shown?.lines.length),
    search(filter: Filter) {
      asked = filter;
      return run("search");
    },
    async loadMore() {
      const { shown, busy } = accounts.read();
      if (shown?.next && !busy) await run("more");
    },
  };
}
export type AccountsControl = ReturnType<typeof createAccounts>;

/**
 * O lançamento que uma linha abre. O pagamento aponta para a parcela, e só ela sabe o gasto. Sem a
 * parcela na tela, quem procura é `findSpent`.
 */
export function originOf(line: Line, lines: readonly Line[]): string | null {
  if (line.kind !== "paid" && line.kind !== "received") return line.originId;
  return lines.find(({ id }) => id === line.originId)?.originId ?? null;
}
