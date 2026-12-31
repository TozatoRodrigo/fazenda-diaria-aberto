import type { components } from "../../contrato/generated.js";
import { type Ask, type Reply, refuse } from "./farm.js";
import { weighLots } from "./farm-cattle.js";
import type { createCollections } from "./farm-collections.js";
import { type createLots, sum } from "./farm-lots.js";
import {
  activityOf,
  type Dated,
  type Effect,
  effectsOf,
  exceedsInput,
  fits,
  isEquivalent,
  kindOf,
  neverAdd,
  type Operation,
} from "./farm-trades.js";

// Lançamentos no servidor de mentira, com as regras e as recusas da API da F05 e da F06. O que muda de um
// tipo para outro está em `farm-trades.ts`.

type Schemas = components["schemas"];
type Entry = Schemas["Entry"];
type Place = Schemas["Options"]["destinations"][number];
type Revision = Schemas["EntryRevision"];
type Receipt = Schemas["Receipt"];
/** Os lotes em que a conferência mexe. */
type Lots = Pick<ReturnType<typeof createLots>, "items" | "pour">;
/** As coletas que a conferência abre, e o aceite que trava a retirada. */
type Collections = Pick<ReturnType<typeof createCollections>, "follow" | "isAccepted">;

/** Identificador fixo. Fica aqui porque `farm.ts` carrega este arquivo antes de terminar. */
const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;
export const entryId = (order: number) => id(700 + order);

/** Os destinos que a equipe pode escolher. São os mesmos lotes inventados de `farm-lots.ts`. */
export const tank1: Place = { id: id(301), label: "Tanque 1", activity: "milk", unit: "litre" };
export const tank2: Place = { id: id(302), label: "Tanque 2", activity: "milk", unit: "litre" };
const others: Place[] = [
  { id: id(303), label: "Conilon beneficiado", activity: "coffee", unit: "bag60kg" },
  { id: id(304), label: "Conilon em processamento", activity: "coffee", unit: "kgHarvest" },
  { id: id(305), label: "Garrotes", activity: "beef", unit: "head" },
];

const day = "2026-06-08";
/** Uma ordenha inventada, para começar a lista ou o corpo de um pedido. */
export const milking = (
  quantity: string,
  part: Partial<Extract<Operation, { kind: "milk_production" }>> = {},
): Operation => ({
  kind: "milk_production",
  lotId: tank1.id,
  quantity,
  unit: "litre",
  measurement: { mode: "day" },
  ...part,
});

const only = (value: unknown, names: string[]) =>
  typeof value === "object" &&
  value !== null &&
  Object.keys(value).sort().join() === [...names].sort().join();

/** Quem confere nos dados inventados. É a mesma pessoa de `people.gestao`. */
const reviewer: Entry["author"] = { id: id(3), alias: "Gestão" };

/** O que cada decisão aceita, da tabela da arquitetura. */
const accepted: Record<Schemas["Review"]["decision"], Entry["state"][]> = {
  return: ["pending"],
  approve: ["pending"],
  correct: ["pending", "reviewed"],
  duplicate: ["pending", "reviewed"],
};
const most = 999_999_999_999.999;

export function createEntries(
  lots: Lots,
  collections: Collections,
  suspects: (after: Dated) => Schemas["SuspectedDelivery"][],
) {
  /** Na ordem em que chegaram. */
  const items: Entry[] = [];
  /** As versões de cada lançamento, da mais nova para a primeira. */
  const history = new Map<string, Revision[]>();
  let decided = 0;
  const places = [tank1, tank2, ...others];

  /** Põe um lançamento que já tinha chegado. `at` é a hora local de 2026, como "06-08T16:40". */
  function add(author: Entry["author"], at: string, part: Partial<Entry> = {}) {
    const occurredAt = new Date(`2026-${at}:00-03:00`);
    const entry: Entry = {
      id: entryId(items.length + 1),
      version: 1,
      author,
      occurredAt: occurredAt.toISOString(),
      receivedAt: new Date(occurredAt.getTime() + 7 * 60_000).toISOString(),
      day: `2026-${at.slice(0, 5)}`,
      operation: milking("520"),
      state: "pending",
      reason: null,
      suspectedDuplicate: false,
      ...part,
    };
    items.push(entry);
    begin(entry);
    return entry;
  }

  /** A primeira versão é de quem anotou. O que já começa decidido ganha a versão da gestão. */
  function begin(entry: Entry) {
    const { state, reason, relatedEntryId } = entry;
    const { author: actor, receivedAt: changedAt, day, operation } = entry;
    const first = { version: 1, actor, changedAt, reason: null, day, operation } as const;
    history.set(entry.id, [{ ...first, state: "pending" }]);
    if (state === "pending") return;
    entry.version = 1;
    if (state === "reviewed") move(entry, null, entry, null);
    change(entry, reviewer, { state, reason, ...(relatedEntryId && { relatedEntryId }) });
  }

  type Change = Partial<Pick<Entry, "day" | "operation" | "relatedEntryId">> &
    Pick<Entry, "state" | "reason"> &
    Pick<Revision, "distinctConfirmed" | "sameDeliveryId">;
  /** Grava a versão nova do mesmo lançamento. A hora em que ele chegou não muda. */
  function change(
    entry: Entry,
    actor: Entry["author"],
    { distinctConfirmed, sameDeliveryId, ...news }: Change,
  ): Reply {
    delete entry.relatedEntryId;
    Object.assign(entry, news, { version: entry.version + 1 });
    decided += 1;
    const changedAt = new Date(Date.parse("2026-06-08T19:35:00Z") + decided * 60_000).toISOString();
    const { version, reason, day, operation, state } = entry;
    const { relatedEntryId } = news;
    const revision = { version, actor, changedAt, reason, day, operation, state };
    history.set(entry.id, [
      {
        ...revision,
        ...(relatedEntryId && { relatedEntryId }),
        ...(sameDeliveryId && { sameDeliveryId }),
        ...(distinctConfirmed && { distinctConfirmed }),
      },
      ...(history.get(entry.id) ?? []),
    ]);
    weighLots(lots.items, items);
    collections.follow(entry, { actor, changedAt, reason });
    const receipt: Receipt = { id: entry.id, version, receivedAt: changedAt };
    return { status: 200, body: receipt };
  }

  /** Quem chegou antes entre os que podem ser o mesmo fato, com o que ainda vale. */
  const rivals = (entry: Entry, now: Dated = entry) =>
    items
      .filter(
        (other) =>
          other !== entry &&
          (other.state === "pending" || other.state === "reviewed") &&
          isEquivalent(now, other),
      )
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

  const lotOf = ({ lotId }: Effect) => lots.items.find(({ id }) => id === lotId);
  const reversed = (effect: Effect): Effect =>
    effect.direction === "none"
      ? effect
      : { ...effect, direction: effect.direction === "in" ? "out" : "in" };
  /** Desfaz o que valia e põe o que passa a valer. Quem chama já viu se cabe. */
  function move(entry: Entry, before: Dated | null, after: Dated | null, reason: Entry["reason"]) {
    const moves = [
      ...(before ? effectsOf(before.operation) : []).map((effect) => ({
        effect: reversed(effect),
        day: before?.day ?? "",
      })),
      ...(after ? effectsOf(after.operation) : []).map((effect) => ({
        effect,
        day: after?.day ?? "",
      })),
    ];
    for (const lot of new Set(moves.map(({ effect }) => lotOf(effect))))
      if (lot?.opening)
        lots.pour(
          lot,
          moves.flatMap(({ effect, day }) => {
            const { kind, direction, quantity, otherLotId } = effect;
            if (lotOf(effect) !== lot || quantity === null) return [];
            if (direction === "none") {
              // Pesar muda o lote sem mover o saldo.
              lot.version += 1;
              return [];
            }
            const other = otherLotId && lots.items.find(({ id }) => id === otherLotId);
            const line = { originId: entry.id, day, kind, direction, quantity, reason };
            return [other ? { ...line, otherLot: { id: other.id, label: other.label } } : line];
          }),
        );
  }

  /** Por que o efeito no estoque não pode acontecer, na ordem da API. */
  function blocks(entry: Entry, after: Dated | null, confirmed: boolean): Reply | null {
    const undone = entry.state === "reviewed" ? effectsOf(entry.operation).map(reversed) : [];
    const applied = after ? effectsOf(after.operation) : [];
    if (after) {
      if (applied.some((effect) => effect.quantity === null || !lotOf(effect)?.opening))
        return refuse(422, "INCOMPLETE_DATA");
      // A pesagem não entra no saldo, então não tem esse limite.
      const early = (effect: Effect) =>
        effect.direction !== "none" && after.day < (lotOf(effect)?.opening?.day ?? "");
      if (applied.some(early)) return refuse(422, "BEFORE_OPENING");
      if (exceedsInput(after.operation)) return refuse(422, "INVALID_STATE");
      if (rivals(entry, after).some((other) => !confirmed || neverAdd(after, other)))
        return refuse(422, "DUPLICATE_SUSPECTED");
    }
    const moves = [...undone, ...applied];
    for (const lot of new Set(moves.map(lotOf))) {
      if (!lot) continue;
      const change = moves
        .filter((effect) => lotOf(effect) === lot && effect.direction !== "none")
        .map(({ direction, quantity }) => `${direction === "in" ? "" : "-"}${quantity ?? 0}`);
      const left = Number(sum(lot.physical ?? "0", ...change));
      if (left < Number(lot.reserved)) return refuse(422, "INSUFFICIENT_STOCK");
      if (left > most) return refuse(422, "INVALID_STATE");
    }
    return null;
  }

  /** O dia e o destino que nenhum lançamento aceita, novo ou corrigido. */
  function wrongInput(input: Dated): Reply | null {
    const { operation } = input;
    const weighedOn = operation.kind === "weighing" ? operation.weight.weighedOn : input.day;
    if (input.day > day || weighedOn > day) return refuse(422, "FUTURE_DAY");
    // Uma resposta só para o destino que não existe e para o de outra atividade.
    return fits(input.operation, places) ? null : refuse(422, "INVALID_DESTINATION");
  }

  /** Há trabalho anotado na atividade neste dia. Repetido, gasto e ausência não contam. */
  const moved = (day: string, activity: Place["activity"]) =>
    items.some(
      ({ day: own, state, operation }) =>
        own === day &&
        state !== "duplicate" &&
        kindOf(operation) === "production" &&
        activityOf(operation) === activity,
    );
  const contradicts = ({ day, operation }: Dated) =>
    operation.kind === "no_activity" && moved(day, operation.activity)
      ? refuse(422, "INVALID_STATE")
      : null;

  function review(entry: Entry | undefined, body: unknown, actor: Entry["author"]): Reply {
    const input = body as Schemas["Review"];
    if (!Object.hasOwn(accepted, input.decision)) return refuse(400, "INVALID_INPUT");
    if ((input.decision === "return" || input.decision === "correct") && !input.reason)
      return refuse(400, "INVALID_INPUT");
    if (!entry) return refuse(404, "NOT_FOUND");
    if (input.expectedVersion !== entry.version) return refuse(409, "VERSION_CONFLICT");
    if (!accepted[input.decision].includes(entry.state)) return refuse(422, "INVALID_STATE");
    if (collections.isAccepted(entry.id)) return refuse(422, "INVALID_STATE");
    const valid = entry.state === "reviewed" ? { ...entry } : null;
    switch (input.decision) {
      case "return":
        return change(entry, actor, { state: "returned", reason: input.reason });
      case "duplicate": {
        const original = items.find((one) => one.id === input.originalId);
        const fits =
          original &&
          original !== entry &&
          original.operation.kind === entry.operation.kind &&
          (original.state === "pending" || original.state === "reviewed") &&
          !items.some((one) => one.relatedEntryId === entry.id && one.state === "duplicate");
        if (!fits) return refuse(422, "INVALID_STATE");
        const block = blocks(entry, null, true);
        if (block) return block;
        move(entry, valid, null, "duplicate");
        const relatedEntryId = original.id;
        return change(entry, actor, { state: "duplicate", reason: "duplicate", relatedEntryId });
      }
      default: {
        const { day, operation } = input.decision === "correct" ? input : entry;
        const after = { day, operation };
        // Corrigir não troca o tipo do registro.
        if (operation.kind !== entry.operation.kind) return refuse(422, "INVALID_STATE");
        const matches = suspects(after);
        if (matches.length && !input.distinctConfirmed)
          return {
            status: 422,
            body: {
              code: "DUPLICATE_SUSPECTED",
              suspectedDeliveries: matches,
            } satisfies Schemas["ApiError"],
          };
        const block =
          wrongInput(after) ??
          contradicts(after) ??
          blocks(entry, after, input.distinctConfirmed === true);
        if (block) return block;
        const reason = input.reason ?? null;
        // Só quando havia suspeita, e a gestão a afastou.
        const distinctConfirmed = matches.length > 0 || rivals(entry, after).length > 0;
        move(entry, valid, after, reason);
        return change(entry, actor, {
          ...after,
          state: "reviewed",
          reason,
          ...(distinctConfirmed && { distinctConfirmed }),
        });
      }
    }
  }

  /** Só quem anotou reapresenta, também na gestão. Para a equipe, o de outra pessoa não existe. */
  function resubmit(entry: Entry | undefined, body: unknown, { role, person }: Ask): Reply {
    const { expectedVersion, day, operation, reason } = body as Schemas["Resubmission"];
    if (!only(body, ["expectedVersion", "day", "operation", "reason"]) || !reason)
      return refuse(400, "INVALID_INPUT");
    if (!entry) return refuse(404, "NOT_FOUND");
    if (entry.author.id !== person.id)
      return role === "manager" ? refuse(403, "FORBIDDEN") : refuse(404, "NOT_FOUND");
    if (expectedVersion !== entry.version) return refuse(409, "VERSION_CONFLICT");
    if (entry.state !== "returned") return refuse(422, "INVALID_STATE");
    return (
      wrongInput({ day, operation }) ??
      change(entry, person, { state: "pending", reason, day, operation })
    );
  }

  function revisions(entry: Entry | undefined, body: unknown, { role, person }: Ask): Reply {
    if (!entry) return refuse(404, "NOT_FOUND");
    const { limit = 20, cursor } = body as { limit?: number; cursor?: string };
    const scope = `${person.id} ${entry.id}`;
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (limit > 50 || (cursor && same.join(" ") !== scope)) return refuse(400, "INVALID_INPUT");
    const all = history.get(entry.id) ?? [];
    const end = Number(position) + limit;
    const page: Schemas["RevisionPage"] = {
      items: all
        .slice(Number(position), end)
        .map(({ relatedEntryId, distinctConfirmed, sameDeliveryId, ...revision }) => ({
          ...revision,
          // A equipe não recebe o que revela outro registro.
          ...(role === "manager" && relatedEntryId && { relatedEntryId }),
          ...(role === "manager" && distinctConfirmed && { distinctConfirmed }),
          ...(role === "manager" && sameDeliveryId && { sameDeliveryId }),
        })),
      nextCursor: end < all.length ? `${end} ${scope}` : null,
    };
    return { status: 200, body: page };
  }

  /** A equipe não recebe o sinal de repetido, nem como falso, nem o outro registro. */
  function shown(
    { suspectedDuplicate, relatedEntryId, suspectedDeliveries: _, ...entry }: Entry,
    role: Ask["role"],
  ): Entry {
    if (role === "field") return entry;
    const [first] = entry.state === "pending" ? rivals(find(entry.id) ?? entry) : [];
    const related = first?.id ?? relatedEntryId;
    const matches = entry.state === "pending" ? suspects(entry) : [];
    return {
      ...entry,
      suspectedDuplicate:
        matches.length > 0 || first !== undefined || (suspectedDuplicate ?? false),
      ...(matches.length > 0 && { suspectedDeliveries: matches }),
      ...(related && { relatedEntryId: related }),
    };
  }
  const find = (wanted: string | undefined) => items.find((one) => one.id === wanted);

  function write(body: unknown, author: Entry["author"]): Reply {
    if (!only(body, ["occurredAt", "day", "operation"])) return refuse(400, "INVALID_INPUT");
    const { operation, ...input } = body as Schemas["EntryInput"];
    const wrong = wrongInput({ day: input.day, operation });
    if (wrong) return wrong;
    const receivedAt = new Date(Date.parse(input.occurredAt) + 7 * 60_000).toISOString();
    const made = { id: entryId(items.length + 1), version: 1, receivedAt };
    const entry: Entry = {
      ...input,
      ...made,
      author,
      operation,
      state: "pending",
      reason: null,
      suspectedDuplicate: false,
    };
    items.push(entry);
    begin(entry);
    return { status: 201, body: made satisfies Receipt };
  }

  function search(body: unknown, mine: Entry[], who: string, role: Ask["role"]): Reply {
    const { limit = 20, cursor, ...filter } = body as Schemas["EntrySearch"];
    // A continuação vale só para a mesma pessoa com a mesma busca.
    const scope = JSON.stringify([who, filter]);
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (limit > 50 || (cursor && same.join(" ") !== scope)) return refuse(400, "INVALID_INPUT");
    const found = mine
      .filter(
        (entry) =>
          (!filter.day || entry.day === filter.day) &&
          (!filter.state || entry.state === filter.state) &&
          (!filter.activity || activityOf(entry.operation) === filter.activity) &&
          (!filter.kind || kindOf(entry.operation) === filter.kind),
      )
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const end = Number(position) + limit;
    const page: Schemas["EntryPage"] = {
      items: found.slice(Number(position), end).map((entry) => shown(entry, role)),
      nextCursor: end < found.length ? `${end} ${scope}` : null,
    };
    return { status: 200, body: page };
  }

  function answer(ask: Ask): Reply | null {
    const { path, body, role, person, once } = ask;
    if (path === "POST /api/options/search") {
      const { limit = 20, cursor = "0" } = body as { limit?: number; cursor?: string };
      const end = Number(cursor) + limit;
      const page: Schemas["Options"] = {
        destinations: places.slice(Number(cursor), end),
        nextCursor: end < places.length ? String(end) : null,
      };
      return limit > 50 ? refuse(400, "INVALID_INPUT") : { status: 200, body: page };
    }
    if (path === "POST /api/entries") return once(() => write(body, person));
    const mine = items.filter(({ author }) => role === "manager" || author.id === person.id);
    if (path === "POST /api/entries/search") return search(body, mine, person.id, role);
    const [, about, task] =
      /^POST \/api\/entries\/([^/]+)\/(history|reviews|resubmissions)$/.exec(path) ?? [];
    if (task === "history")
      return revisions(
        mine.find((one) => one.id === about),
        body,
        ask,
      );
    if (task === "resubmissions") return once(() => resubmit(find(about), body, ask));
    if (task === "reviews")
      return role === "manager"
        ? once(() => review(find(about), body, person))
        : refuse(403, "FORBIDDEN");
    const [, wanted] = /^GET \/api\/entries\/([^/]+)$/.exec(path) ?? [];
    if (!wanted) return null;
    const entry = mine.find((one) => one.id === wanted);
    return entry ? { status: 200, body: shown(entry, role) } : refuse(404, "NOT_FOUND");
  }

  return { items, history, places, add, change, move, moved, rivals, answer };
}
