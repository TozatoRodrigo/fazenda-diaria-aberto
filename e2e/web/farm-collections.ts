import type { components } from "../../contrato/generated.js";
import { type Ask, type Farm, type Reply, refuse } from "./farm.js";
import { lots, sum } from "./farm-lots.js";

// Coletas do leite no servidor de mentira, com as regras e as recusas da API da F07. A coleta nasce
// da retirada conferida em `farm-entries.ts`, e o aceite não mexe no tanque.

type Schemas = components["schemas"];
type Entry = Schemas["Entry"];
type Collection = Schemas["Collection"];
type Change = Schemas["CollectionRevision"];
type Withdrawal = Extract<
  Entry["operation"],
  { kind: "milk_use" | "milk_discard" | "milk_collection" }
>;

/** Identificador fixo. Fica aqui porque `farm.ts` carrega este arquivo antes de terminar. */
export const collectionId = (order: number) =>
  `00000000-0000-4000-8000-${String(900 + order).padStart(12, "0")}`;

/** Uma saída de leite inventada, para começar a lista ou o corpo de um pedido. */
export const taking = (
  kind: Withdrawal["kind"],
  quantity: string,
  lotId: string | null = lots.tank1,
): Withdrawal => ({ kind, lotId, quantity, unit: "litre" });

/** A gestão já respondeu pelo laticínio, em outra aba ou em outro dia. */
export function settle(
  farm: Farm,
  acceptedLitres: string,
  decision: Schemas["MilkAcceptance"]["decision"],
  id = collectionId(1),
) {
  const expectedVersion = farm.collections.items.find((one) => one.id === id)?.version;
  const { status } = farm.collections.answer({
    path: `POST /api/collections/${id}/acceptance`,
    body: { expectedVersion, acceptedLitres, decision, reason: "mismatch" },
    role: "manager",
    person: { id: "00000000-0000-4000-8000-000000000003", alias: "Gestão" },
    once: (write) => write(),
  }) ?? { status: 404 };
  if (status !== 200) throw new Error(`O aceite inventado foi recusado: ${status}.`);
}

export function createCollections() {
  const items: Collection[] = [];
  /** As versões de cada coleta, da mais nova para a primeira. */
  const history = new Map<string, Change[]>();
  const of = (originId: string) => items.find((one) => one.originId === originId);

  function keep(collection: Collection, change: Pick<Change, "actor" | "changedAt" | "reason">) {
    const { id, version, status, collectedLitres, acceptedLitres } = collection;
    // Na versão fica a diferença, mesmo depois de resolvida.
    const disputedLitres = acceptedLitres && sum(collectedLitres, `-${acceptedLitres}`);
    const revision = { ...change, version, status, acceptedLitres, disputedLitres };
    history.set(id, [revision, ...(history.get(id) ?? [])]);
  }

  /** Com aceite, em discussão ou resolvido, a retirada não muda. */
  const isAccepted = (originId: string) => (of(originId)?.status ?? "pending") !== "pending";

  /** A decisão sobre a retirada abre a coleta, muda os litros dela ou a tira da lista. */
  function follow(entry: Entry, change: Pick<Change, "actor" | "changedAt" | "reason">) {
    const { id: originId, day, operation, state } = entry;
    if (operation.kind !== "milk_collection") return;
    const { lotId, quantity: collectedLitres } = operation;
    let collection = of(originId);
    if (state !== "reviewed" || !lotId || !collectedLitres) {
      if (collection) items.splice(items.indexOf(collection), 1);
      return;
    }
    if (!collection) {
      collection = {
        id: collectionId(history.size + 1),
        version: 0,
        lotId,
        day,
        collectedLitres,
        acceptedLitres: null,
        disputedLitres: null,
        status: "pending",
        saleId: null,
        originId,
      };
      items.push(collection);
    }
    const version = collection.version + 1;
    keep(Object.assign(collection, { version, lotId, day, collectedLitres }), change);
  }

  let answered = 0;
  function accept(collection: Collection | undefined, body: unknown, actor: Change["actor"]) {
    const { expectedVersion, acceptedLitres, decision, reason } = body as Schemas["MilkAcceptance"];
    if (!collection) return refuse(404, "NOT_FOUND");
    if (collection.version !== expectedVersion) return refuse(409, "VERSION_CONFLICT");
    const difference = Number(sum(collection.collectedLitres, `-${acceptedLitres}`));
    if (
      collection.status === "resolved" ||
      difference < 0 ||
      (decision === "dispute" && difference === 0)
    )
      return refuse(422, "INVALID_STATE");
    answered += 1;
    const changedAt = new Date(
      Date.parse("2026-06-08T19:50:00Z") + answered * 60_000,
    ).toISOString();
    Object.assign(collection, {
      version: collection.version + 1,
      acceptedLitres,
      disputedLitres: decision === "dispute" ? String(difference) : "0",
      status: decision === "dispute" ? "disputed" : "resolved",
    });
    keep(collection, { actor, changedAt, reason });
    const { id, version } = collection;
    const receipt: Schemas["Receipt"] = { id, version, receivedAt: changedAt };
    return { status: 200, body: receipt };
  }

  /** A continuação vale só para a mesma pessoa e a mesma lista. */
  function part<T>(all: T[], body: unknown, scope: string): Reply {
    const { limit = 20, cursor } = body as { limit?: number; cursor?: string };
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (limit > 50 || (cursor && same.join(" ") !== scope)) return refuse(400, "INVALID_INPUT");
    const end = Number(position) + limit;
    const nextCursor = end < all.length ? `${end} ${scope}` : null;
    return { status: 200, body: { items: all.slice(Number(position), end), nextCursor } };
  }

  function answer({ path, body, role, person, once }: Ask): Reply | null {
    if (!path.startsWith("POST /api/collections/")) return null;
    if (role !== "manager") return refuse(403, "FORBIDDEN");
    if (path === "POST /api/collections/search") {
      const { from, to, lotId } = body as { from: string; to: string; lotId?: string };
      const found = items
        .filter(({ day }) => day >= from && day <= to)
        .filter((one) => !lotId || one.lotId === lotId)
        .sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id));
      return part(found, body, `${person.id} ${from} ${to} ${lotId ?? ""}`);
    }
    const [, id, task] = /\/([^/]+)\/(acceptance|history)$/.exec(path) ?? [];
    const collection = items.find((one) => one.id === id);
    if (task === "acceptance") return once(() => accept(collection, body, person));
    if (task !== "history" || !collection) return refuse(404, "NOT_FOUND");
    return part(history.get(collection.id) ?? [], body, `${person.id} ${collection.id}`);
  }

  return { items, history, isAccepted, follow, answer };
}
