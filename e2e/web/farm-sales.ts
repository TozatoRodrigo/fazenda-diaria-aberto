import type { components } from "../../contrato/generated.js";
import { type Ask, type Reply, refuse } from "./farm.js";
import type { createCollections } from "./farm-collections.js";
import { createComparisons } from "./farm-comparisons.js";
import { type createLots, sum } from "./farm-lots.js";
import { type createQuotes, farmDay } from "./farm-quotes.js";

// Vendas no servidor de mentira, com as regras e as recusas da API da F20, na mesma ordem. A conta é
// refeita pela comparação.

type Schemas = components["schemas"];
type Sale = Schemas["Sale"];
type Lot = Schemas["Lot"];
type StockLine = Schemas["StockLine"];

/** Identificador fixo. Fica aqui porque `farm.ts` carrega este arquivo antes de terminar. */
export const saleId = (order: number) =>
  `00000000-0000-4000-8000-${String(960 + order).padStart(12, "0")}`;

/** Quanto a venda guarda no lote. O leite já retirado não guarda nada. */
export const heldBy = (subject: Sale["subject"]) =>
  subject.product === "coffee"
    ? subject.bags
    : subject.product === "beef"
      ? String(subject.heads)
      : subject.source === "tank"
        ? subject.litres
        : "0";

export function createSales(
  lots: ReturnType<typeof createLots>,
  collections: ReturnType<typeof createCollections>,
  quotes: ReturnType<typeof createQuotes>,
) {
  /** Da mais nova para a mais antiga, como o servidor devolve. */
  const items: Sale[] = [];
  const comparisons = createComparisons(lots, quotes, collections);

  /** Guarda ou solta no lote, com a linha no histórico. Na coleta, só liga ou desliga a venda. */
  function hold(
    { id: originId, subject }: Sale,
    { day, kind, reason }: Pick<StockLine, "day" | "reason"> & { kind: "reservation" | "release" },
  ) {
    const reserving = kind === "reservation";
    if ("collectionId" in subject) {
      const collection = collections.items.find(({ id }) => id === subject.collectionId);
      if (!collection) throw new Error("Falta a coleta desta venda.");
      collection.version += 1;
      collection.saleId = reserving ? originId : null;
      return;
    }
    const lot = lots.items.find(({ id }) => id === subject.lotId);
    if (!lot?.physical) throw new Error("Falta o lote desta venda, com saldo.");
    const quantity = heldBy(subject);
    const reserved = sum(lot.reserved, reserving ? quantity : `-${quantity}`);
    const free = sum(lot.physical, `-${reserved}`);
    const past = lots.history.get(lot.id) ?? [];
    const line: StockLine = {
      id: lot.id.replace("-8000-", `-9${String(past.length).padStart(3, "0")}-`),
      originId,
      day,
      kind,
      direction: reserving ? "hold" : "release",
      quantity,
      unit: lot.definition.unit,
      reason,
      physicalAfter: lot.physical,
      reservedAfter: reserved,
    };
    lots.history.set(lot.id, [line, ...past]);
    const availableToSell = sellable(lot, reserved, free);
    Object.assign(lot, { version: lot.version + 1, reserved, free, availableToSell });
  }

  /** Uma venda que já existia, com o que ela guardou no lote. */
  function keep(sale: Sale) {
    const kept = structuredClone(sale);
    items.unshift(kept);
    hold(kept, { day: kept.day, kind: "reservation", reason: null });
    return kept;
  }

  function commit(ask: Ask): Reply {
    const { subject, candidate, agreedNetCents, expectedPayments, day } =
      ask.body as Schemas["CommitSale"];
    const total = expectedPayments.reduce((all, { amountCents }) => all + amountCents, 0);
    if (total !== agreedNetCents) return refuse(400, "INVALID_INPUT");
    const today = farmDay(quotes.now);
    const answer = comparisons.answer({
      ...ask,
      path: "POST /api/comparisons",
      body: { subject, offers: [candidate], asOf: today },
    });
    if (answer?.status !== 200) return answer ?? refuse(422, "INVALID_STATE");
    const { alternatives, disputedLitres = "0" } = answer.body as Schemas["ComparisonResult"];
    const [estimate] = alternatives;
    const offer = quotes.items.find(({ id }) => id === candidate.offerId);
    if (!estimate || !offer) return refuse(422, "INVALID_STATE");
    if (estimate.missing.includes("validity")) return refuse(422, "EXPIRED_OFFER");
    if (estimate.status === "incomplete") return refuse(422, "INCOMPLETE_DATA");
    // As parcelas valem com a ordem.
    const told = (payments: typeof expectedPayments) =>
      payments.map(({ dueOn, amountCents }) => `${dueOn} ${amountCents}`).join();
    if (estimate.netCents !== agreedNetCents || told(estimate.expected) !== told(expectedPayments))
      return refuse(422, "INVALID_STATE");
    const taken =
      "collectionId" in subject
        ? collections.items.find(({ id }) => id === subject.collectionId)
        : undefined;
    if (disputedLitres !== "0" || (taken && (taken.saleId || day < taken.day)))
      return refuse(422, "INVALID_STATE");
    if (day > today) return refuse(422, "FUTURE_DAY");
    const lotId = "collectionId" in subject ? taken?.lotId : subject.lotId;
    const lot = lots.items.find(({ id }) => id === lotId);
    if (!lot?.opening || day < lot.opening.day) return refuse(422, "BEFORE_OPENING");
    const { id, version } = keep({
      id: saleId(items.length + 1),
      version: 1,
      day,
      subject,
      offer: { ...offer, state: "valid" },
      original: estimate,
      // O leite aceito já saiu do tanque.
      state: taken ? "delivered" : "reserved",
      reservedRemaining: heldBy(subject),
      delivered: "0",
      settledCents: null,
      receivedCents: 0,
      settlement: null,
      settlementDeltaCents: null,
      deliveredCarcassKg: null,
      settlementId: null,
      ended: null,
    });
    return receipt(201, id, version);
  }

  function cancel(sale: Sale | undefined, { body, person }: Ask): Reply {
    const { expectedVersion, reason } = body as Ending;
    if (!sale) return refuse(404, "NOT_FOUND");
    if (sale.version !== expectedVersion) return refuse(409, "VERSION_CONFLICT");
    const collected = "collectionId" in sale.subject;
    if (sale.ended || sale.state !== (collected ? "delivered" : "reserved"))
      return refuse(422, "INVALID_STATE");
    const at = new Date(quotes.now).toISOString();
    Object.assign(sale, {
      version: sale.version + 1,
      state: "cancelled",
      reservedRemaining: "0",
      ended: { kind: "cancellation", quantity: heldBy(sale.subject), reason, actor: person, at },
    } satisfies Partial<Sale>);
    hold(sale, { day: farmDay(quotes.now), kind: "release", reason });
    return receipt(200, sale.id, sale.version);
  }

  const receipt = (status: number, id: string, version: number): Reply => ({
    status,
    body: {
      id,
      version,
      receivedAt: new Date(quotes.now).toISOString(),
    } satisfies Schemas["Receipt"],
  });

  /** A continuação vale só para a mesma pessoa e a mesma busca. */
  function search({ body, person }: Ask): Reply {
    const { from, to, lotId, limit = 20, cursor } = body as Search;
    const scope = JSON.stringify([person.id, from, to, lotId]);
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (to < from || limit > 50 || (cursor && same.join(" ") !== scope))
      return refuse(400, "INVALID_INPUT");
    const found = items
      .filter(({ day }) => from <= day && day <= to)
      .filter(({ subject }) => !lotId || ("lotId" in subject && subject.lotId === lotId))
      .sort((a, b) => b.day.localeCompare(a.day));
    const end = Number(position) + limit;
    const nextCursor = end < found.length ? `${end} ${scope}` : null;
    return { status: 200, body: { items: found.slice(Number(position), end), nextCursor } };
  }

  function answer(ask: Ask): Reply | null {
    const { path, role, once } = ask;
    const [, id, task] = /^(?:GET|POST) \/api\/sales(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path) ?? [];
    if (!id && path !== "POST /api/sales") return null;
    if (role !== "manager") return refuse(403, "FORBIDDEN");
    if (path === "POST /api/sales") return once(() => commit(ask));
    if (path === "POST /api/sales/search") return search(ask);
    const sale = items.find((one) => one.id === id);
    if (task === "cancellations") return once(() => cancel(sale, ask));
    return sale ? { status: 200, body: sale } : refuse(404, "NOT_FOUND");
  }

  return { items, keep, answer };
}
type Ending = { expectedVersion: number; reason: Schemas["SaleEndReason"] };
type Search = { from: string; to: string; lotId?: string; limit?: number; cursor?: string };

/** No gado a reserva sai das cabeças aptas. No resto, o que está livre se vende. */
export function sellable({ definition }: Lot, reserved: string, free: string) {
  if (definition.product !== "beef") return free;
  const { eligibleHeads } = definition;
  if (eligibleHeads === null) return null;
  return String(Math.max(0, Math.min(eligibleHeads - Number(reserved), Number(free))));
}
