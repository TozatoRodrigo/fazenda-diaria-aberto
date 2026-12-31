import type { PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { ApiError } from "./errors.js";
import { farmDay } from "./farm-day.js";
import { milli, positiveQuantity, type Stock } from "./stock.js";
import type { Effect } from "./stock-effects.js";
import { day, nullable, reason, version } from "./validation.js";

type Schemas = components["schemas"];
export type CattleKind = "cattle_in" | "cattle_out" | "weighing";
type CattleOperation = Extract<Schemas["Operation"], { kind: CattleKind }>;
type EligibleCorrection = Extract<Schemas["StockCorrection"], { kind: "eligible" }>;

const maxHeads = 999_999_999_999;
export const eligibleHeads = { type: "integer", minimum: 0, maximum: maxHeads };
export const positiveHeads = { type: "integer", minimum: 1, maximum: maxHeads };
export const weight = {
  type: "object",
  additionalProperties: false,
  required: ["basis", "kg", "weighedOn"],
  properties: {
    basis: { type: "string", enum: ["total_live", "sample_average", "average", "carcass"] },
    kg: positiveQuantity,
    weighedOn: day,
  },
};

// "lotId" vem de quem monta a lista de operações, que tem o mesmo campo nas outras atividades.
export const cattleSchemas = (lotId: object) => {
  const heads = (kinds: CattleKind[], extra: Record<string, object> = {}) => ({
    type: "object",
    additionalProperties: false,
    required: ["kind", "lotId", "heads", "unit", ...Object.keys(extra)],
    properties: {
      kind: { type: "string", enum: kinds },
      lotId,
      heads: nullable(positiveHeads),
      unit: { type: "string", enum: ["head"] },
      ...extra,
    },
  });
  return [heads(["cattle_in", "cattle_out"]), heads(["weighing"], { weight })];
};

export const eligibleCorrection = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "kind", "eligibleHeads", "reason"],
  properties: {
    expectedVersion: version,
    day,
    kind: { type: "string", enum: ["eligible"] },
    eligibleHeads,
    reason,
  },
};

// O apontamento não diz se a entrada foi compra, nascimento ou vinda de outro lote: "adjustment" não
// afirma nenhum deles. A pesagem não move cabeça, mas passa pela mesma conta para travar o lote.
export function cattleEffect(day: string, operation: CattleOperation): Effect {
  const { lotId, heads } = operation;
  const counted = { day, lotId, quantity: heads === null ? null : String(heads) };
  switch (operation.kind) {
    case "cattle_in":
      return { ...counted, kind: "adjustment", direction: "in" };
    case "cattle_out":
      return { ...counted, kind: "exit", direction: "out" };
    case "weighing":
      return { ...counted, kind: "weighing", direction: "none" };
  }
}

// Exige o lote travado e na versão certa.
export async function assertEligible(
  client: PoolClient,
  lotId: string,
  { unit, physical }: Stock,
  { day, eligibleHeads }: EligibleCorrection,
) {
  if (unit !== "head") throw new ApiError(422, "INCOMPATIBLE_UNIT");
  if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
  if (physical === null) throw new ApiError(422, "INCOMPLETE_DATA");
  const { rowCount } = await client.query(
    "SELECT FROM stock_moves WHERE lot_id = $1 AND kind = 'opening' AND day > $2",
    [lotId, day],
  );
  if (rowCount) throw new ApiError(422, "BEFORE_OPENING");
  if (milli(String(eligibleHeads)) > milli(physical)) throw new ApiError(422, "INVALID_STATE");
}

// O peso que vale no lote "l", como "w.weight", e as cabeças dela: a pesagem conferida de data mais recente e, na mesma
// data, a anotada por último. O do cadastro vale enquanto não houver conferida da mesma data ou depois.
export const currentWeight = `LEFT JOIN LATERAL (
    SELECT e.operation->'weight' || jsonb_build_object('kg',
      trim_scale((e.operation #>> '{weight,kg}')::numeric)::text) AS weight,
      (e.operation->>'heads')::numeric AS heads
    FROM entries e
    WHERE e.lot_id = l.id AND e.kind = 'weighing' AND e.state = 'reviewed'
      AND (l.weighed_on IS NULL OR e.operation #>> '{weight,weighedOn}' >= l.weighed_on::text)
    ORDER BY e.operation #>> '{weight,weighedOn}' DESC, e.occurred_at DESC, e.received_at DESC, e.id DESC
    LIMIT 1
  ) w ON true`;
