import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isReceipt,
  isRecord,
  isText,
  isWhole,
  type Receipt,
  type Session,
} from "./api.js";
import { isEntry, isOperation, type RecordEntry, revealsDecision, states } from "./entries-api.js";
import type { Lot, Page } from "./lots-api.js";
import { listOf, measure } from "./numbers.js";
import { words } from "./review-api.text.js";
import { reasons } from "./review-reasons.js";
import { nameDay } from "./time.js";
import type { Effect, Fact, NameOf } from "./trade.js";
import type { Fields } from "./work-draft.js";
import { tradeOf } from "./works.js";

// Conferência: o que o servidor diz de um lançamento, as decisões e as palavras que a tela usa.
// O que pode e o que soma é o servidor que decide. Aqui só se pergunta e se mostra.

type Schemas = components["schemas"];
export type Reason = Schemas["Reason"];
type State = RecordEntry["state"];

/** Uma versão do lançamento. O número dela serve de identificador na lista. */
export type Revision = Omit<Schemas["EntryRevision"], "expensePlan"> & { id: string };

type Decided = { expectedVersion: number };
type Without<T> = T extends Decided ? Omit<T, "expectedVersion"> : never;
/** A decisão da gestão, sem a versão, que vem do lançamento que está na tela. */
export type Decision = Without<Schemas["Review"]>;
export type Correction = Pick<Schemas["Resubmission"], "day" | "operation" | "reason">;

/** “Motivo: faltava informação.” */
export const tellReason = (reason: Reason) => words().reason(words().told[reason]);

/** Os motivos de devolver e de corrigir. O repetido tem a decisão dele, que é ligar ao original. */
export { reasons };

export const isReason = (value: unknown): value is Reason =>
  typeof value === "string" && Object.hasOwn(words().told, value);

/** Se a resposta trouxe à equipe o que é só da gestão, a tela não mostra nem a parte válida. */
export function isRevision(
  value: unknown,
  role: Session["role"],
): value is Schemas["EntryRevision"] {
  if (!isRecord(value) || !isRecord(value.actor)) return false;
  if (role === "field" && revealsDecision(value)) return false;
  return (
    isWhole(value.version, 1) &&
    isId(value.actor.id) &&
    isText(value.actor.alias) &&
    isInstant(value.changedAt) &&
    (value.reason === null || isReason(value.reason)) &&
    isDay(value.day) &&
    isOperation(value.operation) &&
    typeof value.state === "string" &&
    Object.hasOwn(states(), value.state) &&
    (!("relatedEntryId" in value) || isId(value.relatedEntryId)) &&
    (!("sameDeliveryId" in value) ||
      (value.state === "reviewed" &&
        value.operation.kind === "cattle_out" &&
        isId(value.sameDeliveryId) &&
        !("distinctConfirmed" in value))) &&
    (!("distinctConfirmed" in value) || value.distinctConfirmed === true)
  );
}

type Asked<T> = { items: T[]; nextCursor: string | null };
const isPage = <T>(
  value: unknown,
  limit: number,
  cursor: string | undefined,
  isItem: (item: unknown) => item is T,
): value is Asked<T> =>
  isRecord(value) &&
  Array.isArray(value.items) &&
  value.items.length <= limit &&
  value.items.every(isItem) &&
  (value.nextCursor === null || (isText(value.nextCursor) && value.nextCursor !== cursor));

/** As versões de um lançamento, da mais nova para a primeira. */
export async function readRevisions(
  farm: Farm,
  id: string,
  limit: number,
  cursor?: string,
): Promise<Page<Revision>> {
  const page = await farm.post(
    `/api/entries/${id}/history`,
    { limit, ...(cursor && { cursor }) },
    (value): value is Asked<Schemas["EntryRevision"]> =>
      isPage(value, limit, cursor, (item): item is Schemas["EntryRevision"] =>
        isRevision(item, farm.session.role),
      ),
  );
  return {
    items: page.items.map(({ expensePlan: _plan, ...revision }) => ({
      ...revision,
      id: String(revision.version),
    })),
    nextCursor: page.nextCursor,
  };
}

async function search(farm: Farm, query: Schemas["EntrySearch"] & { limit: number }) {
  const page: Page<RecordEntry> = await farm.post(
    "/api/entries/search",
    query,
    (value): value is Asked<RecordEntry> =>
      isPage(
        value,
        query.limit,
        query.cursor,
        (item): item is RecordEntry =>
          isEntry(item, farm.session) && (!query.state || item.state === query.state),
      ),
  );
  return page;
}

/** O que aguarda conferência. O contrato não diz quantos são ao todo, e a tela também não. */
export const searchPending = (farm: Farm, limit: number, cursor?: string) =>
  search(farm, { state: "pending", limit, ...(cursor && { cursor }) });

/**
 * Os registros do mesmo tipo e do mesmo dia que servem de original: os pendentes e os conferidos. Vem
 * o dia inteiro, porque com meia lista a pessoa ligaria ao registro errado.
 */
export async function readSameDay(
  farm: Farm,
  { id, day, operation }: Pick<RecordEntry, "id" | "day" | "operation">,
) {
  const found: RecordEntry[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<RecordEntry> = await search(farm, {
      day,
      ...tradeOf(operation).search(operation),
      limit: 50,
      ...(cursor && { cursor }),
    });
    found.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return found.filter(
    (other) =>
      other.id !== id &&
      other.operation.kind === operation.kind &&
      (other.state === "pending" || other.state === "reviewed"),
  );
}

/** Tudo o que o dia tem nesta situação, de qualquer tipo. */
export async function readDayEntries(farm: Farm, day: string, state: State) {
  const found: RecordEntry[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<RecordEntry> = await search(farm, {
      day,
      state,
      limit: 50,
      ...(cursor && { cursor }),
    });
    found.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return found;
}

/** Uma resposta só. Dizer que é a mesma entrega nunca autoriza outra baixa. */
export function answerOf(confirmed: boolean | string) {
  if (typeof confirmed === "string") return { sameDeliveryId: confirmed };
  return confirmed ? { distinctConfirmed: true } : {};
}

type Seen = Pick<RecordEntry, "id" | "version">;
/** O recibo tem de ser deste lançamento e de uma versão nova. */
export const accepts =
  ({ id, version }: Seen) =>
  (value: unknown): value is Receipt =>
    isReceipt(value) && value.id === id && value.version > version;

/** Decidir com sinal, fora da fila. Vai a versão que a pessoa estava vendo. */
export const review = (farm: Farm, entry: Seen, decision: Decision, key: string) =>
  farm.post(
    `/api/entries/${entry.id}/reviews`,
    { expectedVersion: entry.version, ...decision },
    accepts(entry),
    key,
  );

/** Quem anotou corrige o devolvido. O lançamento é o mesmo e volta a aguardar conferência. */
export const resubmit = (farm: Farm, entry: Seen, correction: Correction, key: string) =>
  farm.post(
    `/api/entries/${entry.id}/resubmissions`,
    { expectedVersion: entry.version, ...correction },
    accepts(entry),
    key,
  );

// O que a tela oferece e as palavras dela

export type Task = "approve" | "return" | "correct" | "duplicate" | "resubmit";

const accepted: Record<State, readonly Task[]> = {
  pending: ["approve", "return", "correct", "duplicate"],
  reviewed: ["correct", "duplicate"],
  returned: [],
  duplicate: [],
};
/** Só esconde o botão que não serve. Quem recusa é o servidor. */
export function tasksOf(
  { state, author }: Pick<RecordEntry, "state" | "author">,
  { role, person }: Pick<Session, "role" | "person">,
): readonly Task[] {
  if (state === "returned" && author.id === person.id) return ["resubmit"];
  return role === "manager" ? accepted[state] : [];
}

type Told = Pick<RecordEntry, "day" | "operation">;

/**
 * O que falta no lançamento que o servidor chamou de incompleto. Ele só diz que falta. Com o resto
 * preenchido, falta o saldo inicial do lote, que é "opening".
 */
export function missingOf({ operation }: Pick<Told, "operation">, lot: Lot | null): string[] {
  const trade = tradeOf(operation);
  const missing = trade.missing(operation);
  const opening = trade.stock && (!missing.length || (lot && lot.physical === null));
  return opening ? [...missing, "opening"] : missing;
}

/** O lançamento do jeito que os campos mostram. */
export const fieldsOf = ({ day, operation }: Told): Fields => ({
  day,
  ...tradeOf(operation).fieldsOf(operation),
});

const factsOf = ({ day, operation }: Told, nameOf: NameOf): Fact[] => [
  ...tradeOf(operation).facts(operation, nameOf),
  [words().day, day, nameDay(day)],
];

/** O que mudou de uma versão para a seguinte: “Quantidade: antes 520 L, agora 510 L”. */
export function changesOf(before: Told, after: Told, nameOf: NameOf): string[] {
  const old = factsOf(before, nameOf);
  return factsOf(after, nameOf).flatMap(([name, value, text]) => {
    const was = old.find(([other]) => other === name);
    return was && was[1] !== value ? [words().changed(name, was[2], text)] : [];
  });
}

/** O lançamento como chegou, em uma linha. */
export const tellWork = ({ day, operation }: Told, nameOf: NameOf) =>
  [...tradeOf(operation).tell(operation, nameOf), nameDay(day)].join("\u00a0· ");

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * O que ligar ao original desfaz em um registro conferido: o que entrou sai, e o que saiu volta. Nulo
 * quando ele não mudou nada. Sem o nome do lote, a frase diz só “do tanque”.
 */
export function undoOf({ operation }: Pick<Told, "operation">, lots: readonly Lot[]) {
  const trade = tradeOf(operation);
  const effects = trade.effects(operation);
  const { lot: noun } = trade.words();
  const t = words();
  const [first] = effects;
  if (!first) return trade.undo?.(operation) ?? null;
  const told = effects.map(({ lot, quantity, unit, direction }) => {
    const label = lots.find(({ id }) => id === lot)?.label;
    const [named, unnamed] =
      direction === "in" ? [t.leaves, t.leavesThe] : [t.returns, t.returnsThe];
    const tell = label ? named : unnamed;
    return tell(measure(quantity, unit), label || noun, Number(quantity) < 2);
  });
  const link = first.direction === "in" ? t.linkAndTake : t.linkAndReturn;
  const name = effects.length > 1 ? t.linkAndUndo : link(measure(first.quantity, first.unit));
  return { title: capital(listOf(told, "and")), name };
}

/** A linha do histórico para o que o repetido deixou de valer: “Somava 520 L em Tanque 1.” */
export const tellUndone = ({ lot, quantity, unit, direction }: Effect, nameOf: NameOf) =>
  words()[direction === "in" ? "added" : "took"](measure(quantity, unit), nameOf(lot));

/** O que aconteceu em uma versão e quem fez. */
export function tellRevision({ version, state, reason, actor }: Revision) {
  const t = words();
  if (version === 1) return t.received(actor.alias);
  switch (state) {
    case "pending":
      return t.sentAgain(actor.alias);
    case "returned":
      return t.returned(actor.alias);
    case "duplicate":
      return t.duplicate(actor.alias);
    case "reviewed":
      return (reason ? t.corrected : t.reviewed)(actor.alias);
  }
}
