import { useSyncExternalStore } from "react";
import { isDay, isId } from "./api.js";
import type { Filter } from "./finance-api.js";

export type Route =
  | { screen: "home" | "today" | "start" | "write" | "records" | "account" | "weather" }
  | { screen: "diary"; note: string | null }
  | { screen: "entries"; entry: string | null }
  | { screen: "work"; form: WorkName }
  | { screen: "lots"; at: LotsPlace }
  | { screen: "reviews"; at: ReviewsPlace }
  | { screen: "quotes"; at: QuotesPlace }
  | { screen: "finance"; entry: string | null; use?: true; installment?: string; filter?: Filter }
  | { screen: "collections"; collection: string | null; simulate?: true }
  | { screen: "sales"; at: SalesPlace }
  /** Sem dia, é o de hoje na fazenda. */
  | { screen: "day"; day: string | null };

/** Os formulários de lançamento. Cada um tem o seu rascunho. */
export type WorkName =
  "milk" | "milk-out" | "harvest" | "processing" | "cattle" | "weighing" | "expense" | "absence";
export const workPlace: Record<WorkName, string> = {
  milk: "#/anotar/leite",
  "milk-out": "#/anotar/leite/saida",
  harvest: "#/anotar/cafe",
  processing: "#/anotar/cafe/beneficiamento",
  cattle: "#/anotar/gado",
  weighing: "#/anotar/gado/pesagem",
  expense: "#/anotar/gasto",
  absence: "#/anotar/sem-movimento",
};
const works = (Object.keys(workPlace) as WorkName[]).map((form): [string, Route] => [
  workPlace[form],
  { screen: "work", form },
]);

/**
 * Onde a pessoa está em Lotes: na lista, abrindo um lote, lendo um, informando o saldo dele,
 * registrando um movimento ou mudando a praça e a qualidade (`data`).
 */
export type LotsPlace =
  | { task: "list" | "new"; lot: null }
  | { task: "read" | "balance" | "sale" | "move" | "simulate" | "data"; lot: string };

/** Onde a pessoa está em Pendências: na lista, conferindo um registro ou informando um saldo por ele. */
export type ReviewsPlace =
  | { task: "list"; entry: null }
  | { task: "read"; entry: string }
  | { task: "balance"; entry: string; lot: string };

/** Onde a pessoa está em Preços: na consulta ou guardando uma referência ou uma oferta. */
export type QuotesPlace = "list" | "reference" | "offer";

/**
 * Onde a pessoa está em Vendas: na lista, lendo uma, conferindo o acerto dela ou confirmando a que ela
 * simulou. Ao confirmar, o `id` é o do lote ou, no leite já retirado, “coleta/” e o da coleta.
 */
export type SalesPlace =
  | { task: "list"; id: null }
  | { task: "read" | "confirm" | "settle"; id: string }
  /** Registrar o que entrou de uma parcela do acerto. */
  | { task: "receive"; id: string; installment: string };

/** O que cada número de Hoje abre em Gastos: a mesma conta, com o período e a escolha já feitos. */
const accounts = {
  custos: { activity: null, kind: "cost" },
  cafe: { activity: "coffee", kind: "cost" },
  corte: { activity: "beef", kind: "cost" },
  leite: { activity: "milk", kind: "cost" },
  geral: { activity: "general", kind: "cost" },
  pagos: { activity: null, kind: "cash" },
  vencimentos: { activity: null, kind: "due" },
} as const satisfies Record<string, Pick<Filter, "activity" | "kind">>;
type Account = keyof typeof accounts;
export const placeOfAccount = (account: Account, from: string, to: string) =>
  `#/gastos/${account}/${from}/${to}`;

const home: Route = { screen: "home" };
const fixed: Record<string, Route> = {
  "#/hoje": { screen: "today" },
  "#/anotar": { screen: "start" },
  "#/anotar/livre": { screen: "write" },
  ...Object.fromEntries(works),
  "#/registros": { screen: "records" },
  "#/lancamentos": { screen: "entries", entry: null },
  "#/pendencias": { screen: "reviews", at: { task: "list", entry: null } },
  "#/conta": { screen: "account" },
  "#/tempo": { screen: "weather" },
  "#/lotes": { screen: "lots", at: { task: "list", lot: null } },
  "#/lotes/novo": { screen: "lots", at: { task: "new", lot: null } },
  "#/gastos": { screen: "finance", entry: null },
  "#/precos": { screen: "quotes", at: "list" },
  "#/precos/referencia": { screen: "quotes", at: "reference" },
  "#/precos/oferta": { screen: "quotes", at: "offer" },
  "#/coletas": { screen: "collections", collection: null },
  "#/vendas": { screen: "sales", at: { task: "list", id: null } },
  "#/dia": { screen: "day", day: null },
};

/** Endereço desconhecido abre o início de quem entrou. */
export function parseRoute(hash: string): Route {
  const diary = /^#\/diario(?:\/([^/]*))?$/.exec(hash);
  if (diary) return { screen: "diary", note: isId(diary[1]) ? diary[1].toLowerCase() : null };
  const [, entry] = /^#\/lancamentos\/([^/]*)$/.exec(hash) ?? [];
  if (isId(entry)) return { screen: "entries", entry: entry.toLowerCase() };
  const [, spent] = /^#\/gastos\/([^/]*)$/.exec(hash) ?? [];
  if (isId(spent)) return { screen: "finance", entry: spent.toLowerCase() };
  const [, bought] = /^#\/gastos\/([^/]*)\/uso$/.exec(hash) ?? [];
  if (isId(bought)) return { screen: "finance", entry: bought.toLowerCase(), use: true };
  const [, owed, installment] =
    /^#\/gastos\/([^/]*)\/parcela\/([^/]*)$/.exec(hash.toLowerCase()) ?? [];
  if (isId(owed) && isId(installment)) return { screen: "finance", entry: owed, installment };
  const [, account = "", from, to] = /^#\/gastos\/([a-z]+)\/([^/]*)\/([^/]*)$/.exec(hash) ?? [];
  if (Object.hasOwn(accounts, account) && isDay(from) && isDay(to) && from <= to) {
    const filter: Filter = { ...accounts[account as Account], category: "", from, to };
    return { screen: "finance", entry: null, filter };
  }
  const [, lot, task] = /^#\/lotes\/([^/]*)(?:\/(saldo|venda|simular))?$/.exec(hash) ?? [];
  if (isId(lot)) {
    const screen =
      task === "simular" ? "simulate" : task === "venda" ? "sale" : task ? "balance" : "read";
    const at: LotsPlace = { task: screen, lot: lot.toLowerCase() };
    return { screen: "lots", at };
  }
  const [, moved] = /^#\/lotes\/([^/]*)\/movimento$/.exec(hash) ?? [];
  if (isId(moved)) return { screen: "lots", at: { task: "move", lot: moved.toLowerCase() } };
  const [, edited] = /^#\/lotes\/([^/]*)\/dados$/.exec(hash) ?? [];
  if (isId(edited)) return { screen: "lots", at: { task: "data", lot: edited.toLowerCase() } };
  const [, review, tank] =
    /^#\/pendencias\/([^/]*)(?:\/saldo\/([^/]*))?$/.exec(hash.toLowerCase()) ?? [];
  if (isId(review)) {
    if (tank === undefined) return { screen: "reviews", at: { task: "read", entry: review } };
    if (isId(tank)) return { screen: "reviews", at: { task: "balance", entry: review, lot: tank } };
  }
  const [, collection] = /^#\/coletas\/([^/]*)$/.exec(hash) ?? [];
  if (isId(collection)) return { screen: "collections", collection: collection.toLowerCase() };
  const [, taken] = /^#\/coletas\/([^/]*)\/simular$/.exec(hash) ?? [];
  if (isId(taken))
    return { screen: "collections", collection: taken.toLowerCase(), simulate: true };
  const [, fresh, collected = "", sale] =
    /^#\/vendas\/(nova\/(coleta\/)?)?([^/]*)$/.exec(hash) ?? [];
  if (isId(sale))
    return {
      screen: "sales",
      at: { task: fresh ? "confirm" : "read", id: collected + sale.toLowerCase() },
    };
  const [, settled, due] =
    /^#\/vendas\/([^/]*)\/(?:acerto|parcela\/([^/]*))$/.exec(hash.toLowerCase()) ?? [];
  if (isId(settled)) {
    if (due === undefined) return { screen: "sales", at: { task: "settle", id: settled } };
    if (isId(due))
      return { screen: "sales", at: { task: "receive", id: settled, installment: due } };
  }
  const [, day] = /^#\/dia\/([^/]*)$/.exec(hash) ?? [];
  if (day !== undefined) return { screen: "day", day: isDay(day) ? day : null };
  return fixed[hash] ?? home;
}

function subscribe(listener: () => void) {
  addEventListener("hashchange", listener);
  return () => removeEventListener("hashchange", listener);
}

export const useRoute = () =>
  parseRoute(
    useSyncExternalStore(
      subscribe,
      () => location.hash,
      () => "",
    ),
  );
