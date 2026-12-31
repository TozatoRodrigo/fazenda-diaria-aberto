import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isRecord,
  isSuspectedDeliveries,
  isText,
  isWhole,
  type Problem,
  problemOf,
  type Session,
} from "./api.js";
import { words } from "./entries-api.text.js";
import { createStore } from "./store.js";
import { isKnown } from "./works.js";

type Schemas = components["schemas"];
export type RecordEntry = Schemas["Entry"];
type State = RecordEntry["state"];
type Role = Pick<Session, "person" | "role">;
const reasons: readonly unknown[] = [
  "wrong_unit",
  "wrong_quantity",
  "wrong_date",
  "wrong_destination",
  "wrong_value",
  "wrong_text",
  "missing_data",
  "duplicate",
  "mismatch",
  "privacy",
  "other",
] satisfies Schemas["Reason"][];

export const states = (): Readonly<Record<State, string>> => words().states;

export const isOperation = (value: unknown): value is RecordEntry["operation"] =>
  isRecord(value) && isKnown(value);

/** Campos reservados à gestão em qualquer leitura de apontamentos, inclusive no histórico. */
export const revealsDecision = (value: Record<string, unknown>) =>
  [
    "relatedEntryId",
    "expensePlan",
    "suspectedDuplicate",
    "distinctConfirmed",
    "sameDeliveryId",
    "suspectedDeliveries",
    "suspectedEntries",
    "distinctConfirmation",
    "delivery",
    "saleId",
    "deliveryId",
    "buyerAlias",
  ].some((name) => name in value);

/** Não mostrar nem a parte válida se a resposta trouxe dados da gestão para a equipe. */
export function isEntry(value: unknown, { person, role }: Role): value is RecordEntry {
  if (
    !isRecord(value) ||
    !isRecord(value.author) ||
    !isId(value.author.id) ||
    !isText(value.author.alias)
  )
    return false;
  if (role === "field" && (value.author.id !== person.id || revealsDecision(value))) return false;
  return (
    isId(value.id) &&
    isWhole(value.version, 1) &&
    isInstant(value.occurredAt) &&
    isInstant(value.receivedAt) &&
    isDay(value.day) &&
    isOperation(value.operation) &&
    typeof value.state === "string" &&
    Object.hasOwn(states(), value.state) &&
    (value.reason === null || reasons.includes(value.reason)) &&
    (!("suspectedDuplicate" in value) || typeof value.suspectedDuplicate === "boolean") &&
    (!("suspectedDeliveries" in value) ||
      (value.state === "pending" &&
        value.operation.kind === "cattle_out" &&
        value.suspectedDuplicate === true &&
        isSuspectedDeliveries(value.suspectedDeliveries))) &&
    (!("relatedEntryId" in value) || isId(value.relatedEntryId))
  );
}

export function getEntry(farm: Farm, id: string) {
  return farm.get(
    `/api/entries/${id}`,
    (value): value is RecordEntry => isEntry(value, farm.session) && value.id === id,
  );
}

function search(farm: Farm, pending: boolean, cursor?: string) {
  const query: Schemas["EntrySearch"] = {
    limit: 20,
    ...(pending && { state: "pending" }),
    ...(cursor && { cursor }),
  };
  return farm.post(
    "/api/entries/search",
    query,
    (value): value is Schemas["EntryPage"] =>
      isRecord(value) &&
      Array.isArray(value.items) &&
      value.items.length <= 20 &&
      value.items.every(
        (entry) => isEntry(entry, farm.session) && (!pending || entry.state === "pending"),
      ) &&
      (value.nextCursor === null || (isText(value.nextCursor) && value.nextCursor !== cursor)),
  );
}

type Step = "refresh" | "more";
export type EntryList = {
  items: RecordEntry[];
  next: string | null;
  busy: Step | null;
  failed: { what: Step; problem: Problem } | null;
  /** Quando a primeira página que está na tela chegou. Nulo: o servidor ainda não respondeu. */
  readAt: number | null;
};

/** Buscar mais não troca o que já está visível. Ao perder acesso, a lista some junto. */
export function createEntryList(farm: Farm, pending = false) {
  const empty: EntryList = { items: [], next: null, busy: null, failed: null, readAt: null };
  const list = createStore<EntryList>({ ...empty, busy: "refresh" });
  let asking = false;
  async function request(what: Step) {
    const before = list.read();
    if (asking || (what === "more" && !before.next)) return;
    asking = true;
    list.put({ ...before, busy: what, failed: null });
    const page = await search(
      farm,
      pending,
      what === "more" ? (before.next ?? undefined) : undefined,
    ).catch(problemOf);
    asking = false;
    if (typeof page === "string") {
      const keep = page === "FORBIDDEN" || page === "UNAUTHENTICATED" ? empty : before;
      list.put({ ...keep, busy: null, failed: { what, problem: page } });
      return;
    }
    const items = new Map((what === "more" ? before.items : []).map((item) => [item.id, item]));
    for (const item of page.items) items.set(item.id, item);
    list.put({
      ...empty,
      items: [...items.values()],
      next: page.nextCursor,
      readAt: what === "more" ? before.readAt : Date.now(),
    });
  }
  return {
    read: list.read,
    subscribe: list.subscribe,
    load: () => request("refresh"),
    more: () => request("more"),
  };
}
