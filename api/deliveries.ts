import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { linkCollection } from "./collections.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { lockDays, touchDay } from "./day-changes.js";
import { ApiError, notFound, versionConflict } from "./errors.js";
import { farmDay } from "./farm-day.js";
import { effectsOf, type Fact } from "./operations.js";
import { lockSale } from "./sales.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { milli, positiveQuantity, quantity, stockCount } from "./stock.js";
import { appendMove, lockLots } from "./stock-effects.js";
import { day, idempotencyKey, paging, type SearchBody, uuid, version } from "./validation.js";

type Schemas = components["schemas"];
type Context = { pool: Pool; sign: Sign };
type Input = Schemas["Delivery"];
type Sale = NonNullable<Awaited<ReturnType<typeof lockSale>>>;
type Delivered = Pick<Input, "day" | "quantity" | "unit"> &
  Partial<Record<"carcassKg" | "acceptedLitres", string | undefined>>;
// "counted" é a saída já conferida, que já baixou o físico.
type Exit = { id: string; counted: boolean; reason: Schemas["Reason"] | null };
type RecordRow = Omit<Schemas["DeliveryRecord"], "receivedAt" | "distinctConfirmation"> & {
  receivedAt: Date;
  confirmedBy: Schemas["Person"] | null;
};

const id = { type: "string", format: "uuid", maxLength: 36 };
const inUnit = (unit: Input["unit"], more: object = {}, required: string[] = []) => ({
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "quantity", "unit", ...required],
  properties: {
    expectedVersion: version,
    day,
    quantity: positiveQuantity,
    unit: { type: "string", enum: [unit] },
    entryId: id,
    ...more,
  },
});
const delivery = {
  oneOf: [
    inUnit("bag60kg"),
    {
      ...inUnit("head", {
        quantity: { allOf: [positiveQuantity, stockCount] },
        carcassKg: positiveQuantity,
        distinctConfirmed: { type: "boolean" },
      }),
      not: { required: ["entryId", "distinctConfirmed"] },
    },
    inUnit("litre", { acceptedLitres: quantity }, ["entryId"]),
  ],
};
// A mesma entrega, dita ao aprovar a saída: dia, quantidade e unidade são os do apontamento.
export const linkedDelivery = {
  type: "object",
  additionalProperties: false,
  required: ["saleId", "expectedSaleVersion"],
  properties: {
    saleId: id,
    expectedSaleVersion: version,
    carcassKg: positiveQuantity,
    acceptedLitres: quantity,
  },
};
const deliverySearch = { type: "object", additionalProperties: false, properties: paging };

const invalidState = () => new ApiError(422, "INVALID_STATE");

// O que sai do lote por esta operação. Só retirada de leite e saída de gado servem a uma venda.
export function exitOf(fact: Fact) {
  const { kind } = fact.operation;
  if (kind !== "milk_collection" && kind !== "cattle_out") throw invalidState();
  const [effect] = effectsOf(fact);
  if (!effect?.lotId || !effect.quantity) throw new ApiError(422, "INCOMPLETE_DATA");
  const unit: Input["unit"] = kind === "cattle_out" ? "head" : "litre";
  return { lotId: effect.lotId.toLowerCase(), day: fact.day, quantity: effect.quantity, unit };
}

// Exige a venda travada e na versão certa.
export function assertDeliverable(sale: Sale, delivered: Delivered) {
  const { day, quantity, unit, carcassKg, acceptedLitres } = delivered;
  const left = milli(sale.remaining);
  if (left === 0n) throw invalidState();
  if (unit !== sale.unit) throw new ApiError(422, "INCOMPATIBLE_UNIT");
  if (milli(quantity) > left || day < sale.day) throw invalidState();
  if (carcassKg !== undefined && unit !== "head") throw invalidState();
  if (acceptedLitres !== undefined && unit !== "litre") throw invalidState();
  if (sale.byCarcass && carcassKg === undefined) throw new ApiError(422, "INCOMPLETE_DATA");
  if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
}

// Grava a entrega e baixa o lote uma vez só: reserva e físico, ou só a reserva se a saída já contou.
// Exige venda, apontamento e lote travados, e "assertDeliverable" antes.
export async function recordDelivery(
  client: PoolClient,
  access: Access,
  deliveryId: string,
  sale: Sale,
  { day, quantity, carcassKg }: Delivered,
  exit?: Exit,
  distinctConfirmed = false,
) {
  await client.query(
    `INSERT INTO deliveries
       (id, sale_id, actor_id, day, quantity, carcass_kg, entry_id, distinct_confirmed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      deliveryId,
      sale.id,
      access.session.person.id,
      day,
      quantity,
      carcassKg,
      exit?.id,
      distinctConfirmed,
    ],
  );
  await client.query("UPDATE sales SET version = version + 1 WHERE id = $1", [sale.id]);
  // A venda reserva cabeças elegíveis, e são elas que saem. Desconta o que a saída conferida já tirou.
  const { rows } = await client.query<{ before: string | null; after: string | null }>(
    `SELECT eligible_heads AS before, greatest(0, eligible_heads - greatest(0, $2::numeric
       - (SELECT coalesce(sum(eligible_before - eligible_after), 0) FROM stock_moves
          WHERE lot_id = lots.id AND origin_id = $3)))::bigint AS after
     FROM lots WHERE id = $1 AND eligible_heads IS NOT NULL`,
    [sale.lotId, quantity, exit?.id],
  );
  const { before = null, after = null } = rows[0] ?? {};
  const eligibleAfter = after === before ? null : after;
  const counted = exit?.counted ?? false;
  await client.query(
    `UPDATE lots SET version = version + 1, reserved = reserved - $2,
       physical = physical - CASE WHEN $3 THEN 0 ELSE $2::numeric END,
       eligible_heads = coalesce($4::bigint, eligible_heads)
     WHERE id = $1`,
    [sale.lotId, quantity, counted, eligibleAfter],
  );
  await appendMove(client, access, sale.lotId, {
    originId: exit && !counted ? exit.id : sale.id,
    day,
    kind: "delivery",
    direction: counted ? "release" : "out",
    quantity,
    reason: exit?.reason ?? null,
    ...(eligibleAfter !== null && { eligibleBefore: before }),
  });
}

// O leite leva junto a coleta que nasceu da retirada. Aceite menor abre uma pendência no dia.
export async function linkMilk(
  client: PoolClient,
  access: Access,
  { day, unit, acceptedLitres }: Delivered,
  exit: Exit,
) {
  if (unit !== "litre") return;
  const disputed = await linkCollection(client, access, exit.id, acceptedLitres, exit.reason);
  if (disputed) await touchDay(client, access, day, ["milk"]);
}

// A saída conferida que a pessoa indicou: mesmo lote, dia e quantidade, e ainda sem entrega.
async function assertServes(
  client: PoolClient,
  sale: Sale,
  { day, quantity }: Input,
  entry: (Fact & { id: string; state: string }) | undefined,
) {
  if (entry?.state !== "reviewed") throw invalidState();
  const exit = exitOf(entry);
  const same = exit.lotId === sale.lotId && exit.day === day;
  if (!same || milli(exit.quantity) !== milli(quantity)) throw invalidState();
  await assertUnlinked(client, entry.id);
}

// Exige o apontamento travado: a entrega que o liga também o trava.
export async function assertUnlinked(client: PoolClient, entryId: string) {
  const { rowCount } = await client.query("SELECT FROM deliveries WHERE entry_id = $1", [entryId]);
  if (rowCount) throw invalidState();
}

// A saída anotada que pode ser esta entrega. Com o dia travado, de dois pedidos ao mesmo tempo o segundo
// enxerga o primeiro. Devolve se havia suspeita e a gestão a afastou.
async function assertNotNoted(
  client: PoolClient,
  sale: Sale,
  { day, quantity, unit, distinctConfirmed }: Input,
) {
  if (unit !== "head") return false;
  const { rows } = await client.query<Schemas["SuspectedEntry"]>(
    `SELECT id, state FROM entries e
     WHERE kind = 'cattle_out' AND state IN ('pending', 'reviewed') AND day = $1 AND lot_id = $2
       AND (operation->>'heads')::numeric = $3
       AND NOT EXISTS (SELECT FROM deliveries WHERE entry_id = e.id)
     ORDER BY received_at, id LIMIT 10`,
    [day, sale.lotId, quantity],
  );
  if (rows.length && !distinctConfirmed) {
    throw new ApiError(422, "DUPLICATE_SUSPECTED", { suspectedEntries: rows });
  }
  return rows.length > 0;
}

// "É a mesma": a entrega já baixou o estoque, e o apontamento só se liga a ela. Exige o dia travado.
export async function linkSameExit(
  client: PoolClient,
  deliveryId: string,
  entryId: string,
  exit: ReturnType<typeof exitOf>,
) {
  const { rowCount } = await client.query(
    `UPDATE deliveries d SET entry_id = $2 FROM sales s
     WHERE d.id = $1 AND s.id = d.sale_id AND d.entry_id IS NULL
       AND s.lot_id = $3 AND d.day = $4 AND d.quantity = $5`,
    [deliveryId, entryId, exit.lotId, exit.day, exit.quantity],
  );
  if (!rowCount) throw invalidState();
}

function deliverSale(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Input,
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, day, entryId } = input;
  const recordId = randomUUID();
  const fingerprint = sign("deliverSale", id, canonical(input));
  return runCommand(pool, access, { key, fingerprint, recordId, version: 1 }, async (client) => {
    await lockDays(client, [day]);
    const found = await client.query<Fact & { id: string; state: string }>(
      "SELECT id, state, day::text AS day, operation FROM entries WHERE id = $1 FOR UPDATE",
      [entryId],
    );
    const sale = await lockSale(client, id);
    if (!sale) throw notFound();
    if (sale.version !== expectedVersion) throw versionConflict();
    assertDeliverable(sale, input);
    if (entryId) await assertServes(client, sale, input, found.rows[0]);
    const exit = entryId ? { id: entryId, counted: true, reason: null } : undefined;
    // A coleta é travada antes do lote.
    if (exit) await linkMilk(client, access, input, exit);
    await lockLots(client, [sale.lotId]);
    const distinct = !exit && (await assertNotNoted(client, sale, input));
    await recordDelivery(client, access, recordId, sale, input, exit, distinct);
    // Sem apontamento, é movimento feito à mão, e o dia o confere como os outros.
    if (!exit) await touchDay(client, access, day, [sale.activity]);
  });
}

async function searchDeliveries(
  { pool, sign }: Context,
  access: Access,
  id: string,
  { cursor, limit = 20 }: SearchBody,
): Promise<Schemas["DeliveryPage"]> {
  if (!uuid.test(id)) throw notFound();
  const page = cursorFor(sign, access, "searchDeliveries", id.toLowerCase());
  const [read, lastDay, lastId] = page.read(cursor);
  // Uma consulta só: a versão é a das linhas que vêm com ela. Uma linha a mais indica continuação.
  // O restante conta por data, seja qual for a ordem em que as entregas foram lançadas.
  // A soma até a linha mais nova da página é feita uma vez, e as linhas descontam dela.
  const upTo = "d.sale_id = s.id AND ($2::date IS NULL OR (d.day, d.id) < ($2::date, $3::uuid))";
  const { rows } = await pool.query<{ saleVersion: number } & (RecordRow | { id: null })>(
    `SELECT s.version AS "saleVersion", p.* FROM sales s LEFT JOIN LATERAL (
       SELECT d.id, d.day::text AS day, d.created_at AS "receivedAt", d.entry_id AS "entryId",
         c.id AS "collectionId", l.unit, trim_scale(d.quantity)::text AS quantity,
         trim_scale(d.carcass_kg)::text AS "carcassKg",
         trim_scale(c.accepted_litres)::text AS "acceptedLitres",
         trim_scale(s.quantity - d.total)::text AS "reservedRemaining",
         CASE WHEN d.distinct_confirmed THEN (SELECT json_build_object('id', id, 'alias', alias)
           FROM users WHERE id = d.actor_id) END AS "confirmedBy"
       FROM (SELECT page.*, (SELECT sum(d.quantity) FROM deliveries d WHERE ${upTo})
               - sum(quantity) OVER (ORDER BY day DESC, id DESC) + quantity AS total
             FROM (SELECT d.* FROM deliveries d WHERE ${upTo}
                   ORDER BY d.day DESC, d.id DESC LIMIT $4) page) d
         JOIN lots l ON l.id = s.lot_id LEFT JOIN collections c ON c.origin_id = d.entry_id
     ) p ON true WHERE s.id = $1 ORDER BY p.day DESC, p.id DESC`,
    [id, lastDay, lastId, limit + 1],
  );
  if (!rows[0]) throw notFound();
  const { saleVersion } = rows[0];
  if (read !== undefined && read !== `${saleVersion}`) throw versionConflict();
  const items = rows.slice(0, limit).flatMap(({ saleVersion: _, ...row }) => {
    if (row.id === null) return [];
    const { confirmedBy, ...delivered } = row;
    const receivedAt = row.receivedAt.toISOString();
    return [
      {
        ...delivered,
        receivedAt,
        ...(confirmedBy && { distinctConfirmation: { actor: confirmedBy, at: receivedAt } }),
      },
    ];
  });
  const last = items.at(-1);
  const more = last && rows.length > limit;
  return {
    items,
    nextCursor: more ? page.write(`${saleVersion}`, last.day, last.id) : null,
    saleVersion,
  };
}

export function registerDeliveries(managers: FastifyInstance, context: Context) {
  managers.post<{ Params: { id: string }; Body: Input }>(
    "/sales/:id/deliveries",
    { schema: { body: delivery } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      const answer = await deliverSale(context, accessOf(request), key, id, request.body);
      return reply.code(answer.created ? 201 : 200).send(answer.receipt);
    },
  );
  managers.post<{ Params: { id: string }; Body: SearchBody }>(
    "/sales/:id/deliveries/search",
    { schema: { body: deliverySearch } },
    (request) => searchDeliveries(context, accessOf(request), request.params.id, request.body),
  );
}
