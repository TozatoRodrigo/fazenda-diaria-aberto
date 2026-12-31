import type { components } from "../../contrato/generated.js";
import { type Ask, type Reply, refuse } from "./farm.js";
import { countWeighed, refuseEligible } from "./farm-cattle.js";

// Lotes no servidor de mentira, com as regras e as recusas da API da F04.

type Schemas = components["schemas"];
type Lot = Schemas["Lot"];
type StockLine = Schemas["StockLine"];
type Definition = Schemas["LotDefinition"];
type Correction = Schemas["StockCorrection"];

/** Identificador fixo. Fica aqui porque `farm.ts` carrega este arquivo antes de terminar. */
const lotId = (order: number) => `00000000-0000-4000-8000-${String(300 + order).padStart(12, "0")}`;

/** Os lotes inventados que toda tela encontra. Os dois tanques recebem a ordenha. */
export const lots = {
  tank1: lotId(1),
  tank2: lotId(2),
  bags: lotId(3),
  drying: lotId(4),
  steers: lotId(5),
};

/** A hora do servidor, que é 16h35 de 8 de junho na fazenda. */
const asOf = "2026-06-08T19:35:00.000Z";
const today = "2026-06-08";

/**
 * Quanto do que está livre se pode vender. Gado sem cabeças aptas informadas tem disponibilidade
 * desconhecida. Café em processamento tem zero.
 */
function sellable(definition: Definition, free: string) {
  if (definition.unit === "kgHarvest") return "0";
  if (definition.product !== "beef") return free;
  const { eligibleHeads } = definition;
  return eligibleHeads === null ? null : String(Math.min(eligibleHeads, Number(free)));
}

/** O saldo que o servidor calcula depois da abertura. Sem abertura, ninguém sabe quanto há. */
function balance(definition: Definition, opening: Schemas["Opening"] | null) {
  if (!opening) return { opening, physical: null, free: null, availableToSell: null };
  const { quantity } = opening;
  const availableToSell = sellable(definition, quantity);
  return { opening, physical: quantity, free: quantity, availableToSell };
}

/** Por que o servidor recusa esta abertura, com a unidade antes das cabeças aptas. */
function refusalOf(definition: Definition, { day, quantity, unit }: Schemas["Opening"]) {
  if (day > today) return refuse(422, "FUTURE_DAY");
  if (unit === "head" && !/^\d+$/.test(quantity)) return refuse(400, "INVALID_INPUT");
  if (unit !== definition.unit) return refuse(422, "INCOMPATIBLE_UNIT");
  if (definition.product === "beef" && (definition.eligibleHeads ?? 0) > Number(quantity))
    return refuse(422, "INVALID_STATE");
  return null;
}

/** Soma exata até a terceira casa, que é a do contrato. */
export const sum = (...quantities: string[]) =>
  String(quantities.reduce((all, one) => all + Math.round(Number(one) * 1000), 0) / 1000);
const quantityOf = ({ quantity }: { quantity: string }) => quantity;
type Poured = Pick<StockLine, "originId" | "day" | "kind" | "reason" | "quantity" | "otherLot"> & {
  direction: "in" | "out";
};

/** Como o servidor compara os nomes: sem maiúsculas nem espaços nas pontas, e vários valem um. */
const plain = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

export const lineId = ({ id }: Lot, order: number) =>
  id.replace("-8000-", `-9${String(order).padStart(3, "0")}-`);

export function createLots() {
  /** Do mais novo para o mais antigo, como o servidor devolve. */
  const items: Lot[] = [];
  const history = new Map<string, StockLine[]>();

  function open(lot: Lot, opening: Schemas["Opening"]) {
    Object.assign(lot, balance(lot.definition, opening));
    countWeighed(lot);
    const { day, quantity, unit } = opening;
    const line: StockLine = {
      id: lot.id.replace("-8000-", "-9000-"),
      originId: lot.id,
      day,
      kind: "opening",
      direction: "in",
      quantity,
      unit,
      reason: null,
      physicalAfter: quantity,
      reservedAfter: "0",
    };
    history.set(lot.id, [line]);
  }

  /**
   * O que a conferência de um lançamento põe ou tira de um lote com saldo. Quem chama já viu se cabe.
   * Cada movimento é uma linha do histórico e aumenta a versão do lote.
   */
  function pour(lot: Lot, lines: Poured[]) {
    const signed = ({ direction, quantity }: Poured) =>
      direction === "in" ? quantity : `-${quantity}`;
    const left = Number(sum(lot.physical ?? "0", ...lines.map(signed)));
    const { definition } = lot;
    // As cabeças aptas baixam para as que ficaram no fim, na linha da última saída.
    const eligible = definition.product === "beef" ? definition.eligibleHeads : null;
    const drops = eligible !== null && eligible > left;
    // A saída vai antes só se couber sem a entrada, para o saldo não ficar negativo no meio.
    const leaving = sum(...lines.filter(({ direction }) => direction === "out").map(quantityOf));
    const first = Number(leaving) <= Number(lot.free ?? "0") ? "out" : "in";
    const ordered = [
      ...lines.filter(({ direction }) => direction === first),
      ...lines.filter(({ direction }) => direction !== first),
    ];
    const last = ordered.findLast(({ direction }) => direction === "out");
    for (const move of ordered) {
      const physicalAfter = sum(lot.physical ?? "0", signed(move));
      const past = history.get(lot.id) ?? [];
      const line: StockLine = {
        ...move,
        id: lineId(lot, past.length),
        unit: definition.unit,
        physicalAfter,
        reservedAfter: lot.reserved,
        ...(drops && move === last && { eligibleBefore: eligible, eligibleAfter: left }),
      };
      history.set(lot.id, [line, ...past]);
      if (drops && move === last && definition.product === "beef") definition.eligibleHeads = left;
      const free = sum(physicalAfter, `-${lot.reserved}`);
      const availableToSell = sellable(definition, free);
      Object.assign(lot, {
        version: lot.version + 1,
        physical: physicalAfter,
        free,
        availableToSell,
      });
    }
  }

  /** Põe mais um lote na frente dos outros. */
  function add({ opening, ...input }: Schemas["LotInput"], id = lotId(items.length + 100)) {
    const blank = balance(input.definition, null);
    const lot: Lot = { ...input, ...blank, id, version: 1, reserved: "0", asOf };
    items.unshift(lot);
    if (opening) open(lot, opening);
    return lot;
  }

  const milk = { product: "milk", unit: "litre" } as const;
  add(
    {
      label: "Garrotes",
      definition: {
        product: "beef",
        unit: "head",
        category: "Garrotes de sobreano",
        eligibleHeads: 8,
        weight: { basis: "average", kg: "240", weighedOn: "2026-05-28" },
      },
      opening: { day: "2026-06-01", quantity: "12", unit: "head" },
    },
    lots.steers,
  );
  add(
    {
      label: "Conilon em processamento",
      definition: { product: "coffee", unit: "kgHarvest", plot: "Talhão 3", crop: "2026" },
      opening: { day: "2026-06-05", quantity: "1840.5", unit: "kgHarvest" },
    },
    lots.drying,
  );
  add(
    {
      label: "Conilon beneficiado",
      definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
      opening: { day: "2026-06-01", quantity: "100", unit: "bag60kg" },
      market: "Interior do ES",
    },
    lots.bags,
  );
  add(
    {
      label: "Tanque 2",
      definition: milk,
      opening: { day: "2026-06-02", quantity: "0", unit: "litre" },
    },
    lots.tank2,
  );
  add({ label: "Tanque 1", definition: milk }, lots.tank1);

  /** A continuação vale só para a mesma pessoa e a mesma lista. */
  function part<T>(all: T[], body: unknown, scope: string): Reply {
    const { limit = 20, cursor } = body as { limit?: number; cursor?: string };
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (limit > 50 || (cursor && same.join(" ") !== scope)) return refuse(400, "INVALID_INPUT");
    const end = Number(position) + limit;
    const nextCursor = end < all.length ? `${end} ${scope}` : null;
    return { status: 200, body: { items: all.slice(Number(position), end), nextCursor } };
  }

  const receipt = ({ id, version }: Lot, status = 201): Reply => ({
    status,
    body: { id, version, receivedAt: asOf } satisfies Schemas["Receipt"],
  });

  /** O que cada movimento da gestão faz no lote, ou por que ele é recusado. Outro tipo entra aqui. */
  const moves: {
    [K in Correction["kind"]]?: (lot: Lot, move: Extract<Correction, { kind: K }>) => Reply | null;
  } = {
    opening(lot, { opening }) {
      if (lot.opening) return refuse(422, "INVALID_STATE");
      const refusal = refusalOf(lot.definition, opening);
      if (refusal) return refusal;
      lot.version += 1;
      open(lot, opening);
      return null;
    },
    eligible(lot, move) {
      const refusal = refuseEligible(lot, move, today);
      const { definition } = lot;
      if (refusal || definition.product !== "beef") return refusal;
      const past = history.get(lot.id) ?? [];
      const line: StockLine = {
        id: lineId(lot, past.length),
        originId: lot.id,
        day: move.day,
        kind: "eligible",
        direction: "none",
        quantity: "0",
        unit: "head",
        reason: move.reason,
        physicalAfter: lot.physical,
        reservedAfter: lot.reserved,
        eligibleBefore: definition.eligibleHeads,
        eligibleAfter: move.eligibleHeads,
      };
      history.set(lot.id, [line, ...past]);
      definition.eligibleHeads = move.eligibleHeads;
      lot.availableToSell = sellable(definition, lot.free ?? "0");
      lot.version += 1;
      return null;
    },
  };

  /** Completa ou troca a praça e a qualidade. Nenhuma linha entra no histórico do saldo. */
  function edit(lot: Lot, { expectedVersion, reason, ...typed }: Schemas["LotEdit"]): Reply {
    const { definition } = lot;
    if (expectedVersion !== lot.version) return refuse(409, "VERSION_CONFLICT");
    if (typed.quality !== undefined && definition.product !== "coffee")
      return refuse(422, "INVALID_STATE");
    const quality = definition.product === "coffee" ? definition.quality : undefined;
    const before = { market: lot.market, quality };
    const changed = (["market", "quality"] as const).filter(
      (field) => typed[field] !== undefined && typed[field] !== before[field],
    );
    if (changed.length === 0) return refuse(422, "INVALID_STATE");
    if (changed.some((field) => before[field] !== undefined)) {
      if (!reason) return refuse(422, "INCOMPLETE_DATA");
      if (lot.reserved !== "0") return refuse(422, "INVALID_STATE");
    }
    if (typed.market !== undefined) lot.market = typed.market;
    if (typed.quality !== undefined && definition.product === "coffee")
      definition.quality = typed.quality;
    lot.version += 1;
    return receipt(lot, 200);
  }

  function answer({ path, body, role, person, once }: Ask): Reply | null {
    const [, id, task] = /^(?:GET|POST) \/api\/lots(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path) ?? [];
    if (!id && path !== "POST /api/lots") return null;
    if (role !== "manager") return refuse(403, "FORBIDDEN");
    if (path === "POST /api/lots")
      return once(() => {
        const input = body as Schemas["LotInput"];
        const weight = input.definition.product === "beef" ? input.definition.weight : null;
        if (weight && weight.weighedOn > today) return refuse(422, "FUTURE_DAY");
        const refusal = input.opening && refusalOf(input.definition, input.opening);
        if (refusal) return refusal;
        const { product } = input.definition;
        const repeated = items.some(
          ({ label, definition }) =>
            definition.product === product && plain(label) === plain(input.label),
        );
        return repeated ? refuse(409, "NAME_TAKEN") : receipt(add(input));
      });
    if (path === "POST /api/lots/search") return part(items, body, person.id);
    const lot = items.find((item) => item.id === id);
    if (!lot) return refuse(404, "NOT_FOUND");
    if (task === "history") return part(history.get(lot.id) ?? [], body, `${person.id} ${lot.id}`);
    if (task === "moves")
      return once(() => {
        const move = body as Correction;
        const act = moves[move.kind] as ((lot: Lot, move: Correction) => Reply | null) | undefined;
        if (!act) return refuse(400, "INVALID_INPUT");
        if (move.expectedVersion !== lot.version) return refuse(409, "VERSION_CONFLICT");
        return act(lot, move) ?? receipt(lot);
      });
    if (task === "corrections") return once(() => edit(lot, body as Schemas["LotEdit"]));
    return { status: 200, body: lot };
  }

  return { items, history, add, open, pour, answer };
}
