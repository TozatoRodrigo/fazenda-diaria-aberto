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
} from "./api.js";
import { words } from "./collections-api.text.js";
import type { Say } from "./language.js";
import type { Page } from "./lots-api.js";
import { isQuantity, measure, readNumber } from "./numbers.js";
import { isReason, tellReason } from "./review-api.js";

// Coletas do leite: o que o laticínio aceitou de cada retirada conferida. Tudo aqui é só da gestão.
// A diferença, a situação e o saldo do tanque são contas do servidor. A tela só mostra.

type Schemas = components["schemas"];
export type Collection = Schemas["Collection"];
type Status = Collection["status"];
type CollectionRevision = Schemas["CollectionRevision"];
/** Uma versão da coleta. O número dela serve de identificador na lista. */
export type Change = CollectionRevision & { id: string };
export type Acceptance = Omit<Schemas["MilkAcceptance"], "expectedVersion">;

const known: Record<Status, true> = { pending: true, disputed: true, resolved: true };
/** O nome de cada situação. */
export const statuses = (): Record<Status, string> => words().statuses;

// Conferência das respostas

/** Sem aceite, os dois vêm vazios. Zero no lugar do vazio diria que o laticínio não aceitou nada. */
const isAnswered = ({ status, acceptedLitres, disputedLitres }: Record<string, unknown>) =>
  status === "pending"
    ? acceptedLitres === null && disputedLitres === null
    : typeof status === "string" &&
      Object.hasOwn(known, status) &&
      isQuantity(acceptedLitres) &&
      isQuantity(disputedLitres);

export const isCollection = (value: unknown): value is Collection =>
  isRecord(value) &&
  isId(value.id) &&
  isWhole(value.version, 1) &&
  isId(value.lotId) &&
  isDay(value.day) &&
  isQuantity(value.collectedLitres) &&
  isAnswered(value) &&
  (value.saleId === null || isId(value.saleId)) &&
  isId(value.originId);

const isRevision = (value: unknown): value is CollectionRevision =>
  isRecord(value) &&
  isWhole(value.version, 1) &&
  isInstant(value.changedAt) &&
  isRecord(value.actor) &&
  isId(value.actor.id) &&
  isText(value.actor.alias) &&
  (value.reason === null || isReason(value.reason)) &&
  isAnswered(value);

export const pageOf =
  <T>(limit: number, cursor: string | undefined, isItem: (item: unknown) => item is T) =>
  (value: unknown): value is Page<T> =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.length <= limit &&
    value.items.every(isItem) &&
    (value.nextCursor === null || (isText(value.nextCursor) && value.nextCursor !== cursor));

// Pedidos

type Asking = Pick<Farm, "post">;
type Period = { from: string; to: string };
/** O contrato pede o período. A tela quer todas. */
export const always: Period = { from: "1900-01-01", to: "9999-12-31" };

const search = (farm: Asking, period: Period, limit: number, cursor?: string) =>
  farm.post(
    "/api/collections/search",
    { ...period, limit, ...(cursor && { cursor }) },
    pageOf(limit, cursor, isCollection),
  );

export const searchCollections = (farm: Asking, limit: number, cursor?: string) =>
  search(farm, always, limit, cursor);

/** O contrato não abre uma coleta sozinha. Ela se acha na lista, que vem da mais nova para trás. */
async function find(farm: Asking, period: Period, isIt: (collection: Collection) => boolean) {
  let cursor: string | null = null;
  do {
    const page: Page<Collection> = await search(farm, period, 50, cursor ?? undefined);
    const collection = page.items.find(isIt);
    if (collection) return { collection };
    cursor = page.nextCursor;
  } while (cursor);
  return { collection: null };
}

export const findCollection = (farm: Asking, wanted: string) =>
  find(farm, always, ({ id }) => id === wanted);

/** A coleta que a retirada conferida abriu. */
export const findByEntry = (farm: Asking, { id, day }: Pick<Schemas["Entry"], "id" | "day">) =>
  find(farm, { from: day, to: day }, ({ originId }) => originId === id);

/** Todas as coletas de um dia. */
export async function readDayCollections(farm: Asking, day: string) {
  const found: Collection[] = [];
  let cursor: string | undefined;
  do {
    const page: Page<Collection> = await search(farm, { from: day, to: day }, 50, cursor);
    found.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

/** As versões de uma coleta, da mais nova para a primeira. */
export async function readChanges(
  farm: Asking,
  id: string,
  limit: number,
  cursor?: string,
): Promise<Page<Change>> {
  const page = await farm.post(
    `/api/collections/${id}/history`,
    { limit, ...(cursor && { cursor }) },
    pageOf(limit, cursor, isRevision),
  );
  return {
    items: page.items.map((change) => ({ ...change, id: String(change.version) })),
    nextCursor: page.nextCursor,
  };
}

/** Vale só para a versão que a pessoa estava vendo. O recibo tem de ser desta coleta e mais novo. */
export const accept = (
  farm: Asking,
  { id, version }: Collection,
  acceptance: Acceptance,
  key: string,
) =>
  farm.post(
    `/api/collections/${id}/acceptance`,
    { expectedVersion: version, ...acceptance } satisfies Schemas["MilkAcceptance"],
    (value): value is Receipt => isReceipt(value) && value.id === id && value.version > version,
    key,
  );

// O que a pessoa escreve

/** Inteiro exato: 12 dígitos e três casas cabem em um número. */
export const thousandths = (quantity: string) => {
  const [whole, part = ""] = quantity.split(".");
  return Number(`${whole}${part.padEnd(3, "0")}`);
};
export const isSame = (one: string, other: string) => thousandths(one) === thousandths(other);

/** Os litros aceitos. Zero é resposta do laticínio. Vazio não é zero. */
export function readAccepted(
  typed: string,
  { collectedLitres }: Pick<Collection, "collectedLitres">,
): { litres: string } | { wrong: Say } {
  if (!typed.trim()) return { wrong: () => words().noAccepted };
  const litres = readNumber(typed, 3);
  if (!litres) return { wrong: () => words().onlyNumber };
  if (thousandths(litres) > thousandths(collectedLitres))
    return { wrong: () => words().overTaken(measure(collectedLitres, "litre")) };
  return { litres };
}

// Palavras

/** O que aconteceu em uma versão, quem fez e o que ficou dito. */
export function tellChange({
  version,
  actor,
  reason,
  status,
  acceptedLitres,
  disputedLitres,
}: CollectionRevision): { what: string; rest: string[] } {
  const t = words();
  const { alias } = actor;
  const why = reason ? [tellReason(reason)] : [];
  if (acceptedLitres === null || disputedLitres === null)
    return { what: version === 1 ? t.did.reviewed(alias) : t.did.corrected(alias), rest: why };
  const what = status === "resolved" ? t.did.resolved(alias) : t.did.disputed(alias);
  const accepted = t.accepted(measure(acceptedLitres, "litre"));
  // Sem diferença o motivo é automático e não diz nada a quem lê.
  if (isSame(disputedLitres, "0")) return { what, rest: [accepted, t.same] };
  return { what, rest: [accepted, t.difference(measure(disputedLitres, "litre")), ...why] };
}
