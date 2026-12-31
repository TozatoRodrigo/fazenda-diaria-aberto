import type { components } from "../../contrato/generated.js";
import { type Ask, type Farm, type Reply, refuse } from "./farm.js";
import { type createLots, sum } from "./farm-lots.js";

// Perda, saída, acerto e passagem entre lotes no servidor de mentira, com as regras e a ordem das
// recusas de `api/moves.ts`. Os lotes e o histórico são os de `farm-lots.ts`.

type Schemas = components["schemas"];
type Lot = Schemas["Lot"];
export type ManualMove = Extract<Schemas["StockCorrection"], { quantity: string }>;
type Correction = Schemas["StockCorrection"];

/** A hora do servidor, que é 16h35 de 8 de junho na fazenda. */
const asOf = "2026-06-08T19:35:00.000Z";
const today = "2026-06-08";
const most = 999_999_999_999.999;

const effects = {
  loss: { kind: "loss", direction: "out" },
  exit: { kind: "exit", direction: "out" },
  increase: { kind: "adjustment", direction: "in" },
  decrease: { kind: "adjustment", direction: "out" },
  transfer: { kind: "transfer", direction: "out" },
} as const;

/** O pedido tem tudo o que o contrato exige. O formato inteiro é conferido pela API de verdade. */
const isComplete = ({ quantity, unit, reason, day }: ManualMove) =>
  Number(quantity) > 0 && (unit !== "head" || /^\d+$/.test(quantity)) && Boolean(reason && day);

/** Por que o servidor recusa, com todas as conferências antes de mexer em qualquer lote. */
function refusalOf(move: ManualMove, lot: Lot, to: Lot | null) {
  const both = to ? [lot, to] : [lot];
  if (to === lot) return refuse(422, "INVALID_STATE");
  if (both.some(({ definition }) => definition.unit !== move.unit))
    return refuse(422, "INCOMPATIBLE_UNIT");
  if (move.day > today) return refuse(422, "FUTURE_DAY");
  if (both.some(({ opening }) => !opening)) return refuse(422, "INCOMPLETE_DATA");
  if (both.some(({ opening }) => opening && move.day < opening.day))
    return refuse(422, "BEFORE_OPENING");
  if (effects[move.kind].direction === "out" && Number(move.quantity) > Number(lot.free))
    return refuse(422, "INSUFFICIENT_STOCK");
  const target = to ?? (move.kind === "increase" ? lot : null);
  if (target && Number(sum(target.physical ?? "0", move.quantity)) > most)
    return refuse(422, "INVALID_STATE");
  return null;
}

export function createMoves({ items, pour }: ReturnType<typeof createLots>) {
  let origins = 0;

  function answer({ path, body, role, once }: Ask): Reply | null {
    const [, id] = /^POST \/api\/lots\/([^/]+)\/moves$/.exec(path) ?? [];
    // A conta de campo e a contagem inicial têm a resposta de `farm-lots.ts`.
    if (!id || role !== "manager" || !("quantity" in (body as Correction))) return null;
    const move = body as ManualMove;
    if (!isComplete(move)) return refuse(400, "INVALID_INPUT");
    return once(() => {
      const lot = items.find((item) => item.id === id);
      if (!lot) return refuse(404, "NOT_FOUND");
      if (move.expectedVersion !== lot.version) return refuse(409, "VERSION_CONFLICT");
      const to =
        (move.kind === "transfer" && items.find((item) => item.id === move.toLotId)) || null;
      if (move.kind === "transfer") {
        if (!to) return refuse(422, "INVALID_DESTINATION");
        if (move.toVersion !== to.version) return refuse(409, "VERSION_CONFLICT");
      }
      const refusal = refusalOf(move, lot, to);
      if (refusal) return refusal;
      origins += 1;
      const { day, quantity, reason } = move;
      const originId = `00000000-0000-4000-a000-${String(origins).padStart(12, "0")}`;
      const line = { originId, day, quantity, reason, ...effects[move.kind] };
      const end = ({ id, label }: Lot) => ({ otherLot: { id, label } });
      pour(lot, [{ ...line, ...(to && end(to)) }]);
      if (to) pour(to, [{ ...line, ...end(lot), direction: "in" }]);
      const { version } = lot;
      return {
        status: 201,
        body: { id: lot.id, version, receivedAt: asOf } satisfies Schemas["Receipt"],
      };
    });
  }

  return { answer };
}

/** Outros dois lotes de sacas: B, com 10, e C, com zero contado. O nome é curto para a letra maior. */
export const near = { id: "00000000-0000-4000-8000-000000000311", label: "Lote B" };
export const third = { id: "00000000-0000-4000-8000-000000000312", label: "Lote C" };

/** Põe B e C na fazenda. A é o “Conilon beneficiado”, com 100 sacas do Tipo A e sem safra. */
export function stack(farm: Farm, day = "2026-06-01") {
  const definition = { product: "coffee", unit: "bag60kg", quality: "Tipo B" } as const;
  farm.lots.add(
    { label: third.label, definition, opening: { day, quantity: "0", unit: "bag60kg" } },
    third.id,
  );
  farm.lots.add(
    {
      label: near.label,
      definition: { ...definition, crop: "2026" },
      opening: { day, quantity: "10", unit: "bag60kg" },
    },
    near.id,
  );
}

/** SIMULADO: nenhuma tela reserva até a F20. Muda o lote como a API mudaria. */
export function reserve(farm: Farm, id: string, reserved: string) {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot?.physical) throw new Error("Falta o lote com saldo.");
  const free = sum(lot.physical, `-${reserved}`);
  Object.assign(lot, { version: lot.version + 1, reserved, free, availableToSell: free });
}

/** O que cada movimento fez no lote, do mais novo para o primeiro, sem a contagem. */
export const movedIn = (farm: Farm, id: string) =>
  (farm.lots.history.get(id) ?? []).filter(({ kind }) => kind !== "opening");
