import type { components } from "../../contrato/generated.js";

// O que muda de um tipo de lançamento para outro no servidor de mentira, com as regras da API: destino,
// efeito no estoque e suspeita de repetido.

type Schemas = components["schemas"];
export type Operation = Schemas["Operation"];
type Of<K extends Operation["kind"]> = Extract<Operation, { kind: K }>;
export type Dated = Pick<Schemas["Entry"], "day" | "operation">;
type Place = Schemas["Options"]["destinations"][number];

/** Cada registro cai em um filtro só. */
export const kindOf = ({ kind }: Operation) =>
  kind === "expense" || kind === "no_activity" ? kind : "production";

const activities = {
  milk_production: "milk",
  milk_use: "milk",
  milk_discard: "milk",
  milk_collection: "milk",
  coffee_harvest: "coffee",
  coffee_processing: "coffee",
  cattle_in: "beef",
  cattle_out: "beef",
  weighing: "beef",
} as const;
export const activityOf = (operation: Operation) =>
  "activity" in operation ? operation.activity : activities[operation.kind];

/** Os lotes citados. O café é a única atividade com mais de uma unidade. */
type Destination = { lotId: string | null; unit?: Schemas["StockUnit"] };
function destinations(operation: Operation): Destination[] {
  switch (operation.kind) {
    case "coffee_harvest":
      return [{ lotId: operation.lotId, unit: "kgHarvest" }];
    case "coffee_processing":
      return [
        { lotId: operation.lotId, unit: "kgHarvest" },
        { lotId: operation.outputLotId, unit: "bag60kg" },
      ];
    case "expense":
      return [{ lotId: operation.lotId ?? null }];
    case "no_activity":
      return [];
    default:
      return [{ lotId: operation.lotId }];
  }
}
/** Todo lote citado é da atividade e da unidade do registro. */
export const fits = (operation: Operation, places: Place[]) =>
  destinations(operation).every(({ lotId, unit }) => {
    if (!lotId) return true;
    const place = places.find(({ id }) => id === lotId);
    return place?.activity === activityOf(operation) && (!unit || place?.unit === unit);
  });

/** O que o conferido põe ou tira de um lote. A pesagem muda o lote sem mover o saldo. */
export type Effect = {
  lotId: string | null;
  quantity: string | null;
  otherLotId?: string | null;
} & (
  | { kind: Schemas["StockLine"]["kind"]; direction: "in" | "out" }
  | { kind: "weighing"; direction: "none" }
);
export function effectsOf(operation: Operation): Effect[] {
  switch (operation.kind) {
    case "coffee_processing": {
      const { lotId, consumedKg, outputLotId, bags } = operation;
      return [
        {
          kind: "processing",
          direction: "out",
          lotId,
          quantity: consumedKg,
          otherLotId: outputLotId,
        },
        {
          kind: "processing",
          direction: "in",
          lotId: outputLotId,
          quantity: bags,
          otherLotId: lotId,
        },
      ];
    }
    case "cattle_in":
    case "cattle_out":
    case "weighing": {
      const { kind, lotId, heads } = operation;
      const quantity = heads === null ? null : String(heads);
      if (kind === "weighing") return [{ kind, direction: "none", lotId, quantity }];
      return kind === "cattle_in"
        ? [{ kind: "adjustment", direction: "in", lotId, quantity }]
        : [{ kind: "exit", direction: "out", lotId, quantity }];
    }
    case "expense":
    case "no_activity":
      return [];
    default: {
      const { kind, lotId, quantity } = operation;
      const [line, direction] = (
        {
          milk_production: ["production", "in"],
          coffee_harvest: ["production", "in"],
          milk_use: ["consumption", "out"],
          milk_discard: ["loss", "out"],
          milk_collection: ["exit", "out"],
        } as const
      )[kind];
      return [{ kind: line, direction, lotId, quantity }];
    }
  }
}

/** Cada saca pronta pede ao menos 60 kg do café usado. */
export const exceedsInput = (operation: Operation) =>
  operation.kind === "coffee_processing" &&
  operation.bags !== null &&
  operation.consumedKg !== null &&
  Math.round(Number(operation.bags) * 1000) * 60 > Math.round(Number(operation.consumedKg) * 1000);

const shiftOf = ({ measurement }: Of<"milk_production">) =>
  measurement.mode === "shift" ? measurement.shift : null;
/** Os dois são iguais. O que falta em um deles não se compara. */
const same = (one: string | null, other: string | null) => one !== null && one === other;
const equal = (one: string | null, other: string | null) =>
  one !== null && other !== null && Number(one) === Number(other);
/** O texto sem o que não muda o nome: maiúscula, espaço a mais e forma do acento. */
export const plain = (text: string) =>
  text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** Outro registro do mesmo tipo e do mesmo dia que pode ser o mesmo fato. */
export function isEquivalent(one: Dated, other: Dated) {
  const [a, b] = [one.operation, other.operation];
  if (one.day !== other.day || a.kind !== b.kind) return false;
  // Mesmo tanque, ou um deles sem tanque, com o total do dia de um lado ou o mesmo turno.
  if (a.kind === "milk_production" && b.kind === a.kind)
    return (
      (!a.lotId || !b.lotId || a.lotId === b.lotId) &&
      (neverAdd(one, other) || shiftOf(a) === shiftOf(b))
    );
  if (a.kind === "coffee_processing" && b.kind === a.kind)
    return (
      same(a.lotId, b.lotId) &&
      same(a.outputLotId, b.outputLotId) &&
      equal(a.consumedKg, b.consumedKg) &&
      equal(a.bags, b.bags)
    );
  if (a.kind === "expense" && b.kind === a.kind)
    return (
      plain(a.category) === plain(b.category) &&
      (a.amountCents === null || b.amountCents === null || a.amountCents === b.amountCents)
    );
  // A pesagem não muda cabeças, então não avisa.
  if ((a.kind === "cattle_in" || a.kind === "cattle_out") && b.kind === a.kind)
    return (
      same(a.lotId, b.lotId) && equal(a.heads?.toString() ?? null, b.heads?.toString() ?? null)
    );
  // Retirada e colheita: várias no dia são normais, então só a mesma quantidade no mesmo lote.
  if ("quantity" in a && "quantity" in b)
    return same(a.lotId, b.lotId) && equal(a.quantity, b.quantity);
  return false;
}

/** Um é turno e o outro é total do dia, que já conta o turno. Nem confirmando os dois somam. */
export function neverAdd({ operation: a }: Dated, { operation: b }: Dated) {
  if (a.kind !== "milk_production" || b.kind !== "milk_production") return false;
  return (shiftOf(a) === null) !== (shiftOf(b) === null);
}
