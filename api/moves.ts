import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { ApiError } from "./errors.js";
import { farmDay } from "./farm-day.js";
import type { Access } from "./sessions.js";
import { positiveQuantity, type Stock, stockUnit, wholeHeads } from "./stock.js";
import { type Effect, lockStock, moveStock } from "./stock-effects.js";
import { day, reason, version } from "./validation.js";

// Perda, saída, ajuste e transferência: o que a gestão move à mão, com motivo.
export type ManualMove = Extract<components["schemas"]["StockCorrection"], { quantity: string }>;
type Lot = Pick<Stock, "unit"> & { id: string };

const movement = (kinds: ManualMove["kind"][], extra: Record<string, object> = {}) => ({
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "kind", "quantity", "unit", "reason", ...Object.keys(extra)],
  properties: {
    expectedVersion: version,
    day,
    kind: { type: "string", enum: kinds },
    quantity: positiveQuantity,
    unit: stockUnit,
    reason,
    ...extra,
  },
  ...wholeHeads,
});
export const manualMoves = [
  movement(["loss", "exit", "increase", "decrease"]),
  movement(["transfer"], {
    toLotId: { type: "string", format: "uuid", maxLength: 36 },
    toVersion: version,
  }),
];

const adjustments = {
  loss: { kind: "loss", direction: "out" },
  exit: { kind: "exit", direction: "out" },
  increase: { kind: "adjustment", direction: "in" },
  decrease: { kind: "adjustment", direction: "out" },
} as const;

function effectsOf({ kind, day, quantity }: ManualMove, lot: Lot, target?: Lot): Effect[] {
  if (kind !== "transfer") return [{ day, quantity, lotId: lot.id, ...adjustments[kind] }];
  if (!target) throw new Error("Transferência sem destino.");
  const moved = { day, quantity, kind };
  return [
    { ...moved, lotId: lot.id, otherLotId: target.id, direction: "out" },
    { ...moved, lotId: target.id, otherLotId: lot.id, direction: "in" },
  ];
}

// Exige os lotes travados e nas versões certas.
export async function moveByHand(
  client: PoolClient,
  access: Access,
  move: ManualMove,
  lot: Lot,
  target?: Lot,
) {
  if (target?.id === lot.id) throw new ApiError(422, "INVALID_STATE");
  if (lot.unit !== move.unit || (target && target.unit !== move.unit)) {
    throw new ApiError(422, "INCOMPATIBLE_UNIT");
  }
  if (move.day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
  const changes = await lockStock(client, [], effectsOf(move, lot, target));
  // As duas pontas da transferência levam a mesma origem.
  await moveStock(client, access, changes, { originId: randomUUID(), reason: move.reason });
}
