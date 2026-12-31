import type { PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { ApiError } from "./errors.js";
import type { Access } from "./sessions.js";
import { decimal, maximum, milli } from "./stock.js";

type Schemas = components["schemas"];
type Line = Schemas["StockLine"];
// O que um registro conferido soma ou tira de um lote. No pendente, lote e quantidade podem faltar.
// "none" é a pesagem: muda o lote sem mover o saldo.
export type Effect = { day: string; lotId: string | null; quantity: string | null } & (
  | { kind: Line["kind"]; direction: "in" | "out"; otherLotId?: string | null }
  | { kind: "weighing"; direction: "none" }
);
type Change = Effect & { lotId: string; quantity: string };
type Move = Extract<Change, { direction: "in" | "out" }>;

const isComplete = (effect: Effect): effect is Change =>
  effect.lotId !== null && effect.quantity !== null;
const isMove = (change: Change): change is Move => change.direction !== "none";

// Acrescenta a linha do histórico depois de o lote mudar, na mesma transação. O saldo da linha é lido
// do próprio lote, para os dois nunca divergirem.
export async function appendMove(
  client: PoolClient,
  access: Access,
  lotId: string,
  move: Pick<
    Schemas["StockLine"],
    "originId" | "day" | "kind" | "direction" | "quantity" | "reason"
  > & {
    otherLotId?: string | null;
    // Só em linha que muda os elegíveis. O número novo também sai do lote.
    eligibleBefore?: string | null;
  },
) {
  await client.query(
    `INSERT INTO stock_moves (lot_id, origin_id, actor_id, day, kind, direction, quantity, reason,
       other_lot_id, physical_after, reserved_after, eligible_before, eligible_after)
     SELECT id, $2, $3, $4, $5, $6, $7, $8, $9, physical, reserved, $10,
       CASE WHEN $11::boolean THEN eligible_heads END FROM lots WHERE id = $1`,
    [
      lotId,
      move.originId,
      access.session.person.id,
      move.day,
      move.kind,
      move.direction,
      move.quantity,
      move.reason,
      move.otherLotId,
      move.eligibleBefore,
      move.eligibleBefore !== undefined,
    ],
  );
}

// Sempre em ordem de id, para dois pedidos cruzados não se travarem.
export const lockLots = (client: PoolClient, ids: string[]) =>
  client.query("SELECT FROM lots WHERE id = ANY ($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);

// Primeira parte da conta comum: trava os lotes e confere dados e dia. Devolve as mudanças para
// "moveStock", já com o que se desfaz no sentido contrário. Só o que entra na conta agora passa pelas
// regras: desfazer é sempre do que já foi aceito.
export async function lockStock(
  client: PoolClient,
  undone: Effect[],
  applied: Effect[],
): Promise<Change[]> {
  const reversed = undone.map((effect): Effect => {
    if (effect.direction === "none") return effect;
    return { ...effect, direction: effect.direction === "in" ? "out" : "in" };
  });
  const moves = [...reversed, ...applied].filter(isComplete);
  if (moves.length < undone.length + applied.length) throw new ApiError(422, "INCOMPLETE_DATA");

  await lockLots(
    client,
    moves.map((move) => move.lotId),
  );
  // Outra consulta: a de cima não enxerga o saldo inicial gravado enquanto esperava.
  const { rows } = await client.query<{ unknown: boolean; early: boolean | null }>(
    `SELECT o.day IS NULL AS unknown, a.day < o.day AS early
     FROM unnest($1::uuid[], $2::date[]) AS a (lot_id, day)
     LEFT JOIN stock_moves o ON o.lot_id = a.lot_id AND o.kind = 'opening'`,
    [
      applied.map((effect) => effect.lotId),
      applied.map((effect) => (effect.direction === "none" ? null : effect.day)),
    ],
  );
  if (rows.some(({ unknown }) => unknown)) throw new ApiError(422, "INCOMPLETE_DATA");
  // O saldo inicial já contém o que veio antes dele. A pesagem não entra no saldo, então não tem esse limite.
  if (rows.some(({ early }) => early)) throw new ApiError(422, "BEFORE_OPENING");
  return moves;
}

const total = (moves: Move[], direction: Move["direction"]) =>
  moves
    .filter((move) => move.direction === direction)
    .reduce((sum, { quantity }) => sum + milli(quantity), 0n);

// O saldo não pode ficar negativo nem passar do máximo, nem no meio: a saída vai antes só se couber sem a
// entrada. Perto do máximo, quando nenhuma cabe inteira, as duas se revezam em partes.
function ordered(moves: Move[], free: bigint, physical: bigint): Move[] {
  const [entering, leaving] = [total(moves, "in"), total(moves, "out")];
  const first = leaving <= free ? "out" : "in";
  if (first === "out" || physical + entering <= maximum) {
    return moves.toSorted((a, b) => Number(b.direction === first) - Number(a.direction === first));
  }
  const waiting = moves.map((move) => ({ move, left: milli(move.quantity) }));
  const parts: Move[] = [];
  // Só com números inteiros, as partes também são: não existe fração de cabeça.
  const whole = [physical, ...waiting.map(({ left }) => left)].every(
    (value) => value % 1000n === 0n,
  );
  const most = whole ? maximum - (maximum % 1000n) : maximum;
  let room = { out: free, in: most - physical };
  while (waiting.some(({ left }) => left > 0n)) {
    const before = parts.length;
    for (const item of waiting) {
      const { direction } = item.move;
      let part = item.left;
      if (part > room[direction]) part = room[direction];
      if (part === 0n) continue;
      parts.push({ ...item.move, quantity: decimal(part) });
      item.left -= part;
      const change = direction === "in" ? part : -part;
      room = { out: room.out + change, in: room.in - change };
    }
    if (parts.length === before) throw new ApiError(422, "INVALID_STATE");
  }
  return parts;
}

// Segunda parte: confere os saldos finais e só depois grava. Exige os lotes travados por "lockStock".
export async function moveStock(
  client: PoolClient,
  access: Access,
  changes: Change[],
  origin: Pick<Line, "originId" | "reason">,
) {
  const moves = changes.filter(isMove);
  const { rows } = await client.query<{
    id: string;
    physical: string;
    reserved: string;
    eligible: string | null;
  }>(
    `SELECT id, physical, reserved, eligible_heads AS eligible
     FROM lots WHERE id = ANY ($1::uuid[]) ORDER BY id`,
    [moves.map((move) => move.lotId)],
  );
  const lots = rows.map(({ id, physical, reserved, eligible }) => {
    const own = moves.filter((move) => move.lotId.toLowerCase() === id);
    const free = milli(physical) - milli(reserved);
    const change = total(own, "in") - total(own, "out");
    return { own, before: { free, physical: milli(physical) }, change, eligible };
  });
  if (lots.some(({ before, change }) => before.free + change < 0n))
    throw new ApiError(422, "INSUFFICIENT_STOCK");
  if (lots.some(({ before, change }) => before.physical + change > maximum)) {
    throw new ApiError(422, "INVALID_STATE");
  }
  const steps = lots.flatMap(({ own, before, change, eligible }) => {
    const parts = ordered(own, before.free, before.physical);
    const left = before.physical + change;
    if (eligible === null || milli(eligible) <= left) return parts;
    // Os elegíveis baixam para as cabeças que ficaram no fim, na linha da última saída.
    const last = parts.findLast((part) => part.direction === "out");
    return parts.map((part) =>
      part === last ? { ...part, eligibleBefore: eligible, eligibleAfter: decimal(left) } : part,
    );
  });
  for (const { lotId, ...move } of steps) {
    const eligibleAfter = "eligibleAfter" in move ? move.eligibleAfter : null;
    await client.query(
      `UPDATE lots SET version = version + 1,
         physical = physical + CASE $2 WHEN 'in' THEN $3::numeric ELSE -$3::numeric END,
         eligible_heads = coalesce($4::bigint, eligible_heads)
       WHERE id = $1`,
      [lotId, move.direction, move.quantity, eligibleAfter],
    );
    await appendMove(client, access, lotId, { ...move, ...origin });
  }
  const weighed = changes.filter((change) => !isMove(change)).map((change) => change.lotId);
  await client.query("UPDATE lots SET version = version + 1 WHERE id = ANY ($1::uuid[])", [
    weighed,
  ]);
}
