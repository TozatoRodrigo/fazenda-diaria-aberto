import type { components } from "../../contrato/generated.js";
import { type Ask, type Reply, refuse } from "./farm.js";
import type { createCollections } from "./farm-collections.js";
import type { createEntries } from "./farm-entries.js";
import { type createLots, lineId, sum } from "./farm-lots.js";
import { type createQuotes, farmDay } from "./farm-quotes.js";
import { type createSales, heldBy, sellable } from "./farm-sales.js";
import { type Dated, effectsOf } from "./farm-trades.js";

// Entregas e encerramento no servidor de mentira, com as regras e as recusas da API da F21, na mesma ordem.

type Schemas = components["schemas"];
type Sale = Schemas["Sale"];
type Entry = Schemas["Entry"];
type StockLine = Schemas["StockLine"];
type Input = Schemas["Delivery"];
type Record = Schemas["DeliveryRecord"];
type Person = Ask["person"];
type Delivered = Pick<Input, "day" | "quantity" | "unit" | "carcassKg" | "acceptedLitres">;
type Approval = Extract<Schemas["Review"], { decision: "approve" }>;
type Ending = { expectedVersion: number; reason: Schemas["SaleEndReason"] };
type Parts = {
  lots: ReturnType<typeof createLots>;
  collections: ReturnType<typeof createCollections>;
  quotes: ReturnType<typeof createQuotes>;
  entries: ReturnType<typeof createEntries>;
  sales: ReturnType<typeof createSales>;
};

/** Identificador fixo. Fica aqui porque `farm.ts` carrega este arquivo antes de terminar. */
export const deliveryId = (order: number) =>
  `00000000-0000-4000-8000-${String(1200 + order).padStart(12, "0")}`;

const units = { coffee: "bag60kg", beef: "head", milk: "litre" } as const;
const minus = (one: string, other: string) => sum(one, `-${other}`);
const invalid = () => refuse(422, "INVALID_STATE");

export function createDeliveries({ lots, collections, quotes, entries, sales }: Parts) {
  /** Na ordem em que foram lançadas. O que falta entregar depois de cada uma conta por data, na leitura. */
  const items: (Omit<Record, "reservedRemaining"> & { saleId: string })[] = [];
  const isLinked = (entry: string) => items.some(({ entryId }) => entryId === entry);
  const at = () => new Date(quotes.now).toISOString();
  const receipt = (status: number, id: string, version: number): Reply => ({
    status,
    body: { id, version, receivedAt: at() } satisfies Schemas["Receipt"],
  });

  function lotOf({ subject }: Sale) {
    const lot = lots.items.find(({ id }) => "lotId" in subject && id === subject.lotId);
    if (!lot) throw new Error("Falta o lote desta venda.");
    return lot;
  }

  /** Tira do lote o que saiu e da reserva o que a venda já não guarda, com uma linha no histórico. */
  function settle(
    sale: Sale,
    move: Pick<StockLine, "originId" | "day" | "kind" | "quantity" | "reason">,
    out: boolean,
    heads = 0,
  ) {
    const lot = lotOf(sale);
    const { definition } = lot;
    const physical = minus(lot.physical ?? "0", out ? move.quantity : "0");
    const reserved = minus(lot.reserved, move.quantity);
    const past = lots.history.get(lot.id) ?? [];
    const eligible = definition.product === "beef" ? definition.eligibleHeads : null;
    const left = eligible === null ? null : Math.max(0, eligible - heads);
    const line: StockLine = {
      ...move,
      id: lineId(lot, past.length),
      direction: out ? "out" : "release",
      unit: definition.unit,
      physicalAfter: physical,
      reservedAfter: reserved,
      ...(left !== null && left !== eligible && { eligibleBefore: eligible, eligibleAfter: left }),
    };
    lots.history.set(lot.id, [line, ...past]);
    if (definition.product === "beef") definition.eligibleHeads = left;
    const free = minus(physical, reserved);
    const availableToSell = sellable(lot, reserved, free);
    Object.assign(lot, { version: lot.version + 1, physical, reserved, free, availableToSell });
  }

  /** Por que a venda não aceita esta entrega, na ordem da API. */
  function blocks(sale: Sale, delivered: Delivered): Reply | null {
    const { day, quantity, unit, carcassKg, acceptedLitres } = delivered;
    const left = sale.reservedRemaining;
    if (left === "0") return invalid();
    if (unit !== units[sale.subject.product]) return refuse(422, "INCOMPATIBLE_UNIT");
    if (Number(quantity) > Number(left) || day < sale.day) return invalid();
    if (carcassKg !== undefined && unit !== "head") return invalid();
    if (acceptedLitres !== undefined && unit !== "litre") return invalid();
    if (sale.offer.data.price.unit === "arroba" && carcassKg === undefined)
      return refuse(422, "INCOMPLETE_DATA");
    return day > farmDay(quotes.now) ? refuse(422, "FUTURE_DAY") : null;
  }

  /** O que o registro tira do lote. Só retirada de leite e saída de gado servem a uma venda. */
  function exitOf({ day, operation }: Entry) {
    if (operation.kind !== "milk_collection" && operation.kind !== "cattle_out") return null;
    const [effect] = effectsOf(operation);
    const unit: Input["unit"] = operation.kind === "cattle_out" ? "head" : "litre";
    return { day, unit, lotId: effect?.lotId ?? null, quantity: effect?.quantity ?? null };
  }

  /** O aceite entra uma vez. Já gravado, só o mesmo número passa. */
  function accepts(entry: Entry, quantity: string, accepted: string | undefined) {
    const collection = collections.items.find(({ originId }) => originId === entry.id);
    if (collection?.saleId) return false;
    const known = collection?.acceptedLitres ?? null;
    if (accepted === undefined) return true;
    return known === null
      ? Number(accepted) <= Number(quantity)
      : Number(known) === Number(accepted);
  }

  /** A coleta que nasceu da retirada passa a ser desta venda. O leite não sai de novo. */
  function collect(sale: Sale, entry: Entry, accepted: string | undefined, actor: Person) {
    const collection = collections.items.find(({ originId }) => originId === entry.id);
    if (!collection) return null;
    collection.version += 1;
    collection.saleId = sale.id;
    if (accepted !== undefined && collection.acceptedLitres === null) {
      const disputedLitres = minus(collection.collectedLitres, accepted);
      const status = disputedLitres === "0" ? "resolved" : "disputed";
      Object.assign(collection, { acceptedLitres: accepted, disputedLitres, status });
      const { id, version } = collection;
      const revision = { version, status, acceptedLitres: accepted, disputedLitres } as const;
      collections.history.set(id, [
        { ...revision, actor, changedAt: at(), reason: entry.reason },
        ...(collections.history.get(id) ?? []),
      ]);
    }
    return collection;
  }

  /** `counted` é a saída conferida antes, que já baixou o físico. */
  function record(
    sale: Sale,
    { day, quantity, unit, carcassKg, acceptedLitres }: Delivered,
    actor: Person,
    { entry = null, counted = false }: { entry?: Entry | null; counted?: boolean } = {},
  ) {
    const collection =
      unit === "litre" && entry ? collect(sale, entry, acceptedLitres, actor) : null;
    const kept: (typeof items)[number] = {
      id: deliveryId(items.length + 1),
      saleId: sale.id,
      day,
      receivedAt: at(),
      entryId: entry?.id ?? null,
      collectionId: collection?.id ?? null,
      unit,
      quantity,
      carcassKg: carcassKg ?? null,
      acceptedLitres: collection?.acceptedLitres ?? null,
    };
    items.push(kept);
    // São as cabeças aptas que saem. Desconta as que a saída conferida já tirou.
    const gone = (lots.history.get(lotOf(sale).id) ?? [])
      .filter(({ originId }) => counted && originId === entry?.id)
      .map(({ eligibleBefore, eligibleAfter }) => (eligibleBefore ?? 0) - (eligibleAfter ?? 0));
    const heads = Math.max(0, Number(quantity) - gone.reduce((all, one) => all + one, 0));
    const originId = entry && !counted ? entry.id : sale.id;
    const reason = entry && !counted ? entry.reason : null;
    settle(sale, { originId, day, kind: "delivery", quantity, reason }, !counted, heads);
    const reservedRemaining = minus(sale.reservedRemaining, quantity);
    const weights = items.filter(({ saleId }) => saleId === sale.id).map((one) => one.carcassKg);
    const known = weights.filter((kg) => kg !== null);
    Object.assign(sale, {
      version: sale.version + 1,
      state: reservedRemaining === "0" ? "delivered" : "part_delivered",
      delivered: sum(sale.delivered, quantity),
      reservedRemaining,
      deliveredCarcassKg: known.length < weights.length ? null : sum(...known),
    } satisfies Partial<Sale>);
    return kept;
  }

  function deliver(sale: Sale | undefined, { body, person }: Ask): Reply {
    const { expectedVersion, entryId, distinctConfirmed, ...delivered } = body as Input;
    if (distinctConfirmed !== undefined && (entryId || delivered.unit !== "head"))
      return refuse(400, "INVALID_INPUT");
    if (delivered.unit === "litre" && !entryId) return refuse(400, "INVALID_INPUT");
    if (!sale) return refuse(404, "NOT_FOUND");
    if (sale.version !== expectedVersion) return refuse(409, "VERSION_CONFLICT");
    const block = blocks(sale, delivered);
    if (block) return block;
    if (!entryId) {
      const suspectedEntries =
        delivered.unit !== "head"
          ? []
          : entries.items
              .filter(
                ({ id, day, operation }) =>
                  operation.kind === "cattle_out" &&
                  operation.lotId === lotOf(sale).id &&
                  day === delivered.day &&
                  operation.heads === Number(delivered.quantity) &&
                  !isLinked(id),
              )
              .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id))
              .flatMap<Schemas["SuspectedEntry"]>(({ id, state }) =>
                state === "pending" || state === "reviewed" ? [{ id, state }] : [],
              )
              .slice(0, 10);
      if (suspectedEntries.length && !distinctConfirmed)
        return {
          status: 422,
          body: { code: "DUPLICATE_SUSPECTED", suspectedEntries } satisfies Schemas["ApiError"],
        };
      const kept = record(sale, delivered, person);
      if (suspectedEntries.length)
        kept.distinctConfirmation = { actor: person, at: kept.receivedAt };
      return receipt(201, kept.id, 1);
    }
    // A saída que a pessoa indicou: mesmo lote, dia e quantidade, já conferida e ainda sem entrega.
    const entry = entries.items.find(({ id }) => id === entryId);
    const exit = entry && exitOf(entry);
    const { day, quantity, acceptedLitres } = delivered;
    const serves =
      entry?.state === "reviewed" &&
      exit?.lotId === lotOf(sale).id &&
      exit.day === day &&
      Number(exit.quantity) === Number(quantity) &&
      !isLinked(entryId) &&
      accepts(entry, quantity, acceptedLitres);
    if (!serves) return invalid();
    return receipt(201, record(sale, delivered, person, { entry, counted: true }).id, 1);
  }

  /** A pendência e a correção usam o mesmo critério. Só aparecem entregas sem apontamento. */
  function matches({ day, operation }: Dated) {
    if (operation.kind !== "cattle_out") return [];
    return items
      .filter((one) => {
        if (
          one.entryId ||
          one.unit !== "head" ||
          one.day !== day ||
          Number(one.quantity) !== operation.heads
        )
          return false;
        const sale = sales.items.find(({ id }) => id === one.saleId);
        return sale && lotOf(sale).id === operation.lotId;
      })
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id));
  }
  const suspects = (after: Dated) =>
    matches(after)
      .slice(0, 10)
      .map(({ id, saleId, receivedAt }) => ({ id, saleId, receivedAt }));

  /** Aprovar a saída anotada já como entrega. O lote baixa uma vez só, na linha da entrega. */
  function link(entry: Entry, { body, person }: Ask): Reply {
    const { delivery, distinctConfirmed = false, reason = null } = body as Approval;
    if (!delivery) return invalid();
    const { saleId, expectedSaleVersion, carcassKg, acceptedLitres } = delivery;
    const sale = sales.items.find(({ id }) => id === saleId);
    // Não encontrado é só do registro do endereço.
    if (!sale) return invalid();
    if (sale.version !== expectedSaleVersion) return refuse(409, "VERSION_CONFLICT");
    const exit = exitOf(entry);
    if (entry.state !== "pending" || !exit) return invalid();
    const { day, unit, lotId, quantity } = exit;
    if (!lotId || !quantity) return refuse(422, "INCOMPLETE_DATA");
    const delivered: Delivered = {
      day,
      quantity,
      unit,
      ...(carcassKg !== undefined && { carcassKg }),
      ...(acceptedLitres !== undefined && { acceptedLitres }),
    };
    const block = blocks(sale, delivered);
    if (block) return block;
    if (lotId !== lotOf(sale).id) return invalid();
    const suspectedDeliveries = suspects(entry);
    const suspected = entries.rivals(entry).length > 0 || suspectedDeliveries.length > 0;
    if (suspected && !distinctConfirmed)
      return {
        status: 422,
        body: {
          code: "DUPLICATE_SUSPECTED",
          ...(suspectedDeliveries.length && { suspectedDeliveries }),
        } satisfies Schemas["ApiError"],
      };
    if (!accepts(entry, quantity, acceptedLitres)) return invalid();
    const answer = entries.change(entry, person, {
      state: "reviewed",
      reason,
      ...(suspected && { distinctConfirmed: true }),
    });
    record(sale, delivered, person, { entry });
    return answer;
  }

  /** A conferência que mexe com entrega. As outras são de `farm-entries.ts`. */
  function review(ask: Ask, about: string): Reply | null {
    const input = ask.body as Schemas["Review"];
    const entry = entries.items.find(({ id }) => id === about);
    const links = "delivery" in input;
    const same = "sameDeliveryId" in input;
    if (ask.role !== "manager" || !entry || !(links || same || isLinked(about))) return null;
    return ask.once(() => {
      if (
        (links && input.decision !== "approve") ||
        (same && (links || "distinctConfirmed" in input))
      )
        return refuse(400, "INVALID_INPUT");
      if (entry.version !== input.expectedVersion) return refuse(409, "VERSION_CONFLICT");
      if (isLinked(about)) return invalid();
      if (same) {
        const correcting = input.decision === "correct";
        if (
          entry.operation.kind !== "cattle_out" ||
          !(entry.state === "pending" || (correcting && entry.state === "reviewed"))
        )
          return invalid();
        const { day, operation } = correcting ? input : entry;
        const delivery = matches({ day, operation }).find(({ id }) => id === input.sameDeliveryId);
        if (!delivery) return invalid();
        const reason = input.reason ?? null;
        if (entry.state === "reviewed") entries.move(entry, entry, null, reason);
        delivery.entryId = entry.id;
        return entries.change(entry, ask.person, {
          day,
          operation,
          reason,
          state: "reviewed",
          sameDeliveryId: delivery.id,
        });
      }
      // Entregue, o registro não se corrige nem vira repetido.
      return links ? link(entry, ask) : invalid();
    });
  }

  /** O comprador não leva o resto. Só a reserva se solta, com o motivo. */
  function close(sale: Sale | undefined, { body, person }: Ask): Reply {
    const { expectedVersion, reason, ...others } = body as Ending;
    if (!reason || Object.keys(others).length > 0) return refuse(400, "INVALID_INPUT");
    if (!sale) return refuse(404, "NOT_FOUND");
    if (sale.version !== expectedVersion) return refuse(409, "VERSION_CONFLICT");
    const { id: originId, reservedRemaining: quantity } = sale;
    if (sale.ended || sale.delivered === "0" || quantity === "0") return invalid();
    settle(sale, { originId, day: farmDay(quotes.now), kind: "release", quantity, reason }, false);
    Object.assign(sale, {
      version: sale.version + 1,
      state: "delivered",
      reservedRemaining: "0",
      ended: { kind: "closure", quantity, reason, actor: person, at: at() },
    } satisfies Partial<Sale>);
    return receipt(200, sale.id, sale.version);
  }

  /** As entregas de uma venda, da mais nova para a primeira, com o que faltava depois de cada uma. */
  function listed(sale: Sale): Record[] {
    let left = heldBy(sale.subject);
    return items
      .filter(({ saleId }) => saleId === sale.id)
      .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
      .map(({ saleId: _, ...one }) => {
        left = minus(left, one.quantity);
        return { ...one, reservedRemaining: left };
      })
      .reverse();
  }

  /** A continuação vale para a mesma pessoa, a mesma venda e a mesma versão dela. */
  function search(sale: Sale | undefined, { body, person }: Ask): Reply {
    if (!sale) return refuse(404, "NOT_FOUND");
    const { limit = 20, cursor } = body as { limit?: number; cursor?: string };
    const scope = `${person.id} ${sale.id}`;
    const [position = "0", version, ...same] = cursor?.split(" ") ?? [];
    if (limit > 50 || (cursor && same.join(" ") !== scope)) return refuse(400, "INVALID_INPUT");
    if (cursor && version !== String(sale.version)) return refuse(409, "VERSION_CONFLICT");
    const all = listed(sale);
    const end = Number(position) + limit;
    const page: Schemas["DeliveryPage"] = {
      items: all.slice(Number(position), end),
      nextCursor: end < all.length ? `${end} ${sale.version} ${scope}` : null,
      saleVersion: sale.version,
    };
    return { status: 200, body: page };
  }

  /** Vem antes dos lançamentos e das vendas, que atendem o resto dos mesmos endereços. */
  function answer(ask: Ask): Reply | null {
    const [, kind, about = "", task] =
      /^POST \/api\/(sales|entries)\/([^/]+)\/(deliveries|deliveries\/search|closures|reviews)$/.exec(
        ask.path,
      ) ?? [];
    if (kind === "entries") return task === "reviews" ? review(ask, about) : null;
    if (kind !== "sales" || task === "reviews") return null;
    if (ask.role !== "manager") return refuse(403, "FORBIDDEN");
    const sale = sales.items.find(({ id }) => id === about);
    if (task === "deliveries/search") return search(sale, ask);
    return ask.once(() => (task === "closures" ? close(sale, ask) : deliver(sale, ask)));
  }

  return { items, listed, suspects, answer };
}
