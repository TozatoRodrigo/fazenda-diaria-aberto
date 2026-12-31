import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { assertCoherent, candidate, compare, subject, wantedOf } from "./comparisons.js";
import { cursorFor } from "./cursor.js";
import { ApiError, invalidInput, notFound, versionConflict } from "./errors.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { appendMove, lockLots } from "./stock-effects.js";
import {
  day,
  idempotencyKey,
  paging,
  reason,
  type SearchBody,
  uuid,
  version,
} from "./validation.js";

type Schemas = components["schemas"];
type Context = { pool: Pool; sign: Sign };
type Sale = Schemas["Sale"];
type Commit = Schemas["CommitSale"];
type Ended = NonNullable<Sale["ended"]>;
type Ending = { expectedVersion: number; reason: Schemas["SaleEndReason"] };
type SaleSearch = SearchBody & { from: string; to: string; lotId?: string };
type SaleRow = Pick<
  Sale,
  | "id"
  | "version"
  | "day"
  | "subject"
  | "original"
  | "delivered"
  | "reservedRemaining"
  | "deliveredCarcassKg"
  | "receivedCents"
  | "settlement"
  | "settlementId"
> & {
  seq: string;
  offer: Pick<Schemas["Quote"], "id" | "data">;
  consultedAt: Date;
  ended: Omit<Ended, "at"> | null;
  endedAt: Date | null;
};

// Preço de venda vai até o maior inteiro exato. O teto menor de "validation" é do gasto.
export const cents = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
export const dues = {
  type: "array",
  minItems: 1,
  maxItems: 120,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["dueOn", "amountCents"],
    properties: { dueOn: day, amountCents: cents },
  },
};
const commitSale = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "candidate", "agreedNetCents", "day", "expectedPayments"],
  properties: {
    subject,
    candidate,
    agreedNetCents: cents,
    day,
    expectedPayments: dues,
  },
};
const saleSearch = {
  type: "object",
  additionalProperties: false,
  required: ["from", "to"],
  properties: {
    ...paging,
    from: day,
    to: day,
    lotId: { type: "string", format: "uuid", maxLength: 36 },
  },
};
// "O comprador desistiu" só existe no fim de uma venda.
const ending = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "reason"],
  properties: {
    expectedVersion: version,
    reason: { type: "string", enum: [...reason.enum, "buyer_withdrew"] },
  },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

export function assertAddsUp(totalCents: number, parts: Schemas["Due"][]) {
  const total = parts.reduce((sum, { amountCents }) => sum + BigInt(amountCents), 0n);
  if (total !== BigInt(totalCents)) throw invalidInput();
}

// Trava a coleta ou o lote. Quem não existe segue adiante: a comparação recusa.
async function lockSource(client: PoolClient, subject: Commit["subject"]) {
  if (!("collectionId" in subject)) {
    await lockLots(client, [subject.lotId]);
    return { lotId: subject.lotId, collectionId: null, collectedOn: null };
  }
  const { rows } = await client.query<{ lotId: string; collectedOn: string }>(
    `SELECT lot_id AS "lotId", day::text AS "collectedOn" FROM collections WHERE id = $1 FOR UPDATE`,
    [subject.collectionId],
  );
  return rows[0] && { ...rows[0], collectionId: subject.collectionId };
}

const touchCollection = (client: PoolClient, id: string) =>
  client.query("UPDATE collections SET version = version + 1 WHERE id = $1", [id]);

// A reserva muda no lote com a versão, e a linha do histórico sai do lote já mudado.
async function hold(
  client: PoolClient,
  access: Access,
  lotId: string,
  move: Pick<Schemas["StockLine"], "originId" | "day" | "quantity" | "reason"> &
    ({ kind: "reservation"; direction: "hold" } | { kind: "release"; direction: "release" }),
) {
  await client.query(
    `UPDATE lots SET version = version + 1,
       reserved = reserved + CASE $2 WHEN 'hold' THEN $3::numeric ELSE -$3::numeric END
     WHERE id = $1`,
    [lotId, move.direction, move.quantity],
  );
  await appendMove(client, access, lotId, move);
}

// Refaz a simulação com a origem travada. As consultas vêm depois da trava, para enxergar o que foi
// gravado enquanto este pedido esperava, e a validade é a de hoje na fazenda.
function confirmSale({ pool, sign }: Context, access: Access, key: string, input: Commit) {
  const { subject, candidate, agreedNetCents, day, expectedPayments } = input;
  const recordId = randomUUID();
  const fingerprint = sign("confirmSale", canonical(input));
  return runCommand(pool, access, { key, fingerprint, recordId, version: 1 }, async (client) => {
    const source = await lockSource(client, subject);
    const today = farmDay(new Date());
    const { alternatives, disputedLitres = "0" } = await compare(client, {
      subject,
      offers: [candidate],
      asOf: today,
    });
    const [original] = alternatives;
    if (!source || !original) throw invalidState();
    if (original.missing.includes("validity")) throw new ApiError(422, "EXPIRED_OFFER");
    if (original.status === "incomplete") throw new ApiError(422, "INCOMPLETE_DATA");
    // As parcelas da tela são as que a simulação trouxe, na mesma ordem.
    if (original.netCents !== agreedNetCents) throw invalidState();
    if (canonical(original.expected) !== canonical(expectedPayments)) throw invalidState();
    const { lotId, collectionId, collectedOn } = source;
    if (disputedLitres !== "0" || (collectedOn && day < collectedOn)) throw invalidState();
    const { rows } = await client.query<{ linked: boolean; early: boolean }>(
      `SELECT EXISTS (SELECT FROM sales WHERE collection_id = $1 AND ended_at IS NULL)
           OR EXISTS (SELECT FROM deliveries d JOIN collections c ON c.origin_id = d.entry_id
                      WHERE c.id = $1) AS linked,
         EXISTS (SELECT FROM stock_moves WHERE lot_id = $2 AND kind = 'opening' AND day > $3) AS early`,
      [collectionId, lotId, day],
    );
    if (rows[0]?.linked) throw invalidState();
    if (day > today) throw new ApiError(422, "FUTURE_DAY");
    if (rows[0]?.early) throw new ApiError(422, "BEFORE_OPENING");

    const quantity = wantedOf(subject);
    await client.query(
      `INSERT INTO sales
         (id, actor_id, day, lot_id, collection_id, offer_id, subject, original, quantity)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        recordId,
        access.session.person.id,
        day,
        lotId,
        collectionId,
        original.offerId,
        subject,
        original,
        quantity ?? "0",
      ],
    );
    if (collectionId) await touchCollection(client, collectionId);
    if (quantity === null) return;
    const move = { originId: recordId, day, quantity, reason: null };
    await hold(client, access, lotId, { ...move, kind: "reservation", direction: "hold" });
  });
}

// A venda é travada antes da coleta e do lote. A leitura vem depois, para enxergar as entregas gravadas
// enquanto este pedido esperava.
export async function lockSale(client: PoolClient, id: string) {
  await client.query("SELECT FROM sales WHERE id = $1 FOR UPDATE", [id]);
  const { rows } = await client.query<{
    id: string;
    version: number;
    day: string;
    lotId: string;
    activity: Schemas["Activity"];
    unit: Schemas["StockUnit"];
    collectionId: string | null;
    byCarcass: boolean;
    ended: boolean;
    delivered: boolean;
    remaining: string;
    lastDelivery: string | null;
    netCents: number;
    settled: boolean;
  }>(
    `SELECT s.id, s.version, s.day::text AS day, s.lot_id AS "lotId", l.activity, l.unit,
       s.collection_id AS "collectionId", q.data->'price'->>'unit' = 'arroba' AS "byCarcass",
       s.ended_at IS NOT NULL AS ended, d.total IS NOT NULL AS delivered,
       CASE WHEN s.ended_at IS NULL THEN trim_scale(s.quantity - coalesce(d.total, 0))::text
         ELSE '0' END AS remaining,
       d.last::text AS "lastDelivery", s.original->'netCents' AS "netCents",
       EXISTS (SELECT FROM settlements WHERE sale_id = s.id) AS settled
     FROM sales s JOIN lots l ON l.id = s.lot_id JOIN quotes q ON q.id = s.offer_id
       CROSS JOIN LATERAL (SELECT sum(quantity) AS total, max(day) AS last
         FROM deliveries WHERE sale_id = s.id) d
     WHERE s.id = $1`,
    [id],
  );
  return rows[0];
}

// Sem entrega, cancelar desfaz tudo: solta a reserva, ou a coleta. Com entrega, encerrar solta só o que
// falta. Nenhum dos dois se desfaz, nem cabe depois do acerto, e a quantidade é a que o servidor encontra.
function endSale(
  { pool, sign }: Context,
  access: Access,
  kind: Ended["kind"],
  key: string,
  id: string,
  input: Ending,
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, reason } = input;
  const closing = kind === "closure";
  const command = {
    key,
    fingerprint: sign(closing ? "closeRemainder" : "cancelSale", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    const sale = await lockSale(client, id);
    if (!sale) throw notFound();
    if (sale.version !== expectedVersion) throw versionConflict();
    if (sale.settled || sale.ended || sale.delivered !== closing) throw invalidState();
    if (closing && sale.remaining === "0") throw invalidState();
    await client.query(
      `UPDATE sales SET version = version + 1, ended_kind = $2, ended_quantity = $3,
         ended_reason = $4, ended_by = $5, ended_at = now()
       WHERE id = $1`,
      [id, kind, sale.remaining, reason, access.session.person.id],
    );
    if (sale.collectionId) return touchCollection(client, sale.collectionId);
    const move = {
      originId: sale.id,
      day: farmDay(new Date()),
      quantity: sale.remaining,
      reason,
    };
    await hold(client, access, sale.lotId, { ...move, kind: "release", direction: "release" });
  });
}

const sales = `SELECT s.id, s.seq, s.version, s.day::text AS day, s.subject, s.original,
    trim_scale(coalesce(d.total, 0))::text AS delivered,
    CASE WHEN s.ended_at IS NULL THEN trim_scale(s.quantity - coalesce(d.total, 0))::text
      ELSE '0' END AS "reservedRemaining",
    trim_scale(d.carcass)::text AS "deliveredCarcassKg",
    json_build_object('id', q.id, 'data', q.data) AS offer, q.consulted_at AS "consultedAt",
    CASE WHEN s.ended_at IS NOT NULL THEN json_build_object('kind', s.ended_kind,
      'quantity', trim_scale(s.ended_quantity)::text, 'reason', s.ended_reason,
      'actor', json_build_object('id', u.id, 'alias', u.alias)) END AS ended,
    s.ended_at AS "endedAt", a.id AS "settlementId",
    CASE WHEN a.id IS NOT NULL THEN json_strip_nulls(json_build_object(
      'expectedVersion', a.sale_version, 'day', a.day, 'referenceMonth', a.reference_month,
      'reason', a.reason, 'acceptedLitres', trim_scale(a.accepted_litres)::text,
      'amountCents', a.amount_cents, 'bonusCents', a.bonus_cents,
      'deductionsCents', a.deductions_cents,
      'installments', (SELECT json_agg(json_build_object('dueOn', due_on,
        'amountCents', amount_cents) ORDER BY position) FROM installments
        WHERE settlement_id = a.id))) END AS settlement,
    (SELECT coalesce(sum(m.amount_cents), 0) FROM installments i
      JOIN cash_moves m ON m.installment_id = i.id WHERE i.settlement_id = a.id)::float8
      AS "receivedCents"
  FROM sales s JOIN quotes q ON q.id = s.offer_id LEFT JOIN users u ON u.id = s.ended_by
    LEFT JOIN settlements a ON a.sale_id = s.id
    CROSS JOIN LATERAL (SELECT sum(quantity) AS total,
      CASE WHEN count(*) = count(carcass_kg) THEN sum(carcass_kg) END AS carcass
      FROM deliveries WHERE sale_id = s.id) d`;

// Depois do acerto, o que já entrou. Antes, o que já saiu e o que resta. O leite aceito saiu do tanque
// antes da venda, e ela nasce entregue.
function stateOf(row: SaleRow): Sale["state"] {
  const { ended, subject, delivered, reservedRemaining, settlement, receivedCents } = row;
  if (settlement) {
    if (receivedCents === 0) return "settled";
    return receivedCents < settlement.amountCents ? "part_paid" : "paid";
  }
  if (ended?.kind === "cancellation") return "cancelled";
  if ("collectionId" in subject || reservedRemaining === "0") return "delivered";
  return delivered === "0" ? "reserved" : "part_delivered";
}

// A oferta só se confirma dentro da validade, e é esse estado que ela guarda. A diferença é contra a
// estimativa inteira, também na venda encerrada antes do fim.
// O peso de carcaça só soma se todas as entregas o trazem: em parte, pareceria o total.
function toSale(row: SaleRow): Sale {
  const { seq: _, ended, endedAt, offer, consultedAt, ...sale } = row;
  const settled = sale.settlement?.amountCents ?? null;
  return {
    ...sale,
    offer: { ...offer, state: "valid", consultedAt: consultedAt.toISOString() },
    state: stateOf(row),
    settledCents: settled,
    settlementDeltaCents: settled === null ? null : settled - (sale.original.netCents ?? 0),
    ended: ended && endedAt && { ...ended, at: endedAt.toISOString() },
  };
}

async function getSale(pool: Pool, id: string) {
  if (!uuid.test(id)) throw notFound();
  const { rows } = await pool.query<SaleRow>(`${sales} WHERE s.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  return toSale(rows[0]);
}

async function searchSales(
  { pool, sign }: Context,
  access: Access,
  { cursor, limit = 20, from, to, lotId }: SaleSearch,
): Promise<{ items: Sale[]; nextCursor: string | null }> {
  if (from > to) throw invalidInput();
  const page = cursorFor(sign, access, "searchSales", from, to, lotId ?? "");
  const [lastDay, lastSeq] = page.read(cursor);
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<SaleRow>(
    `${sales} WHERE s.day BETWEEN $1 AND $2
       AND ($3::uuid IS NULL OR s.lot_id = $3)
       AND ($4::date IS NULL OR (s.day, s.seq) < ($4::date, $5::bigint))
     ORDER BY s.day DESC, s.seq DESC LIMIT $6`,
    [from, to, lotId, lastDay, lastSeq, limit + 1],
  );
  const found = rows.slice(0, limit);
  const last = found.at(-1);
  return {
    items: found.map(toSale),
    nextCursor: last && rows.length > limit ? page.write(last.day, last.seq) : null,
  };
}

export function registerSales(managers: FastifyInstance, context: Context) {
  managers.post<{ Body: Commit }>(
    "/sales",
    { schema: { body: commitSale } },
    async (request, reply) => {
      const { body } = request;
      assertCoherent({ subject: body.subject, offers: [body.candidate] });
      assertAddsUp(body.agreedNetCents, body.expectedPayments);
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { created, receipt } = await confirmSale(context, accessOf(request), key, body);
      return reply.code(created ? 201 : 200).send(receipt);
    },
  );
  managers.post<{ Body: SaleSearch }>(
    "/sales/search",
    { schema: { body: saleSearch } },
    (request) => searchSales(context, accessOf(request), request.body),
  );
  managers.get<{ Params: { id: string } }>("/sales/:id", (request) =>
    getSale(context.pool, request.params.id),
  );
  for (const [path, kind] of [
    ["cancellations", "cancellation"],
    ["closures", "closure"],
  ] as const) {
    managers.post<{ Params: { id: string }; Body: Ending }>(
      `/sales/:id/${path}`,
      { schema: { body: ending } },
      async (request) => {
        const key = idempotencyKey(request.headers["idempotency-key"]);
        const { id } = request.params;
        return (await endSale(context, accessOf(request), kind, key, id, request.body)).receipt;
      },
    );
  }
}
