import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { assertNotAccepted, syncCollection } from "./collections.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { hasMovement, lockEntryDays, touchDay, touchEntryDays } from "./day-changes.js";
import {
  assertDeliverable,
  assertUnlinked,
  exitOf,
  linkedDelivery,
  linkMilk,
  linkSameExit,
  recordDelivery,
} from "./deliveries.js";
import { appendRevision, assertAcceptable, getEntry } from "./entries.js";
import { ApiError, forbidden, notFound, versionConflict } from "./errors.js";
import {
  assertAddsUp,
  assertPlanned,
  type ExpensePlan,
  expensePlan,
  lockExpenses,
  syncExpense,
} from "./expenses.js";
import {
  effectsOf,
  equivalent,
  exceedsInput,
  expenseOperation,
  type Fact,
  operationSchema,
  productionOperation,
  unlinkedDeliveries,
} from "./operations.js";
import { assertCoversPayments } from "./payments.js";
import { assertCoversUses, recategorizedDays } from "./purchases.js";
import { lockSale } from "./sales.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { lockStock, moveStock } from "./stock-effects.js";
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
type Resubmission = Fact & { expectedVersion: number; reason: Schemas["Reason"] };
type Review =
  | Extract<Schemas["Review"], { decision: "return" | "duplicate" | "approve" }>
  | (Fact & Omit<Extract<Schemas["Review"], { decision: "correct" }>, "operation">);
type Approval = Extract<Review, { decision: "approve" }>;
type Entry = Fact & {
  id: string;
  version: number;
  kind: string;
  state: Schemas["EntryState"];
  reason: Schemas["Reason"] | null;
  originalId: string | null;
};
type RevisionRow = Omit<
  Schemas["EntryRevision"],
  "changedAt" | "relatedEntryId" | "distinctConfirmed" | "sameDeliveryId" | "expensePlan"
> & {
  changedAt: Date;
  relatedEntryId: string | null;
  distinctConfirmed: boolean;
  sameDeliveryId: string | null;
  expensePlan: ExpensePlan | null;
};

const historySearch = { type: "object", additionalProperties: false, properties: paging };
const resubmission = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "operation", "reason"],
  properties: { expectedVersion: version, day, operation: operationSchema, reason },
};
const decision = (name: Review["decision"], required: object, optional: object = {}) => ({
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "decision", ...Object.keys(required)],
  properties: {
    expectedVersion: version,
    decision: { type: "string", enum: [name] },
    ...required,
    ...optional,
  },
});
const id = { type: "string", format: "uuid", maxLength: 36 };
const answers = { distinctConfirmed: { type: "boolean" }, sameDeliveryId: id };
const either = { not: { required: ["sameDeliveryId", "distinctConfirmed"] } };
const review = {
  oneOf: [
    decision("return", { reason }),
    decision("duplicate", { originalId: id }),
    {
      ...decision("approve", {}, { ...answers, reason, expensePlan, delivery: linkedDelivery }),
      allOf: [either, { not: { required: ["sameDeliveryId", "delivery"] } }],
    },
    {
      ...decision("correct", { day, reason, operation: productionOperation }, answers),
      ...either,
    },
    {
      ...decision("correct", { day, reason, operation: expenseOperation, expensePlan }, answers),
      ...either,
    },
  ],
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// Trava os registros em ordem de id, e sempre antes dos lotes. Confere a versão do que será decidido.
async function lockEntry(
  client: PoolClient,
  id: string,
  expectedVersion: number,
  originalId?: string,
) {
  const { rows } = await client.query<Entry>(
    `SELECT id, version, kind, state, day::text AS day, operation, reason,
       original_id AS "originalId"
     FROM entries WHERE id = ANY ($1::uuid[]) ORDER BY id FOR UPDATE`,
    [[id, originalId]],
  );
  const entry = rows.find((row) => row.id === id.toLowerCase());
  if (!entry) throw notFound();
  if (entry.version !== expectedVersion) throw versionConflict();
  return { entry, original: rows.find((row) => row !== entry) };
}

async function assertOriginal(client: PoolClient, entry: Entry, original?: Entry) {
  const counts = original?.state === "pending" || original?.state === "reviewed";
  if (!counts || original.kind !== entry.kind) throw invalidState();
  // Outra consulta: a da trava não enxerga o vínculo gravado enquanto esperava.
  const { rowCount } = await client.query("SELECT FROM entries WHERE original_id = $1", [entry.id]);
  if (rowCount) throw invalidState();
}

// Turno e Total do dia no mesmo tanque nunca somam. O resto a gestão pode confirmar que é distinto.
// A saída de gado também pode ser uma entrega já lançada pela venda, e a recusa diz qual.
// Com o dia travado, de duas conferências ao mesmo tempo a segunda enxerga a primeira.
// Devolve se havia suspeita e a gestão a afastou.
async function assertDistinct(client: PoolClient, id: string, confirmed = false) {
  const { rows } = await client.query<{ same: boolean | null }>(
    `SELECT o.lot_id = e.lot_id AND o.operation->'measurement' <> e.operation->'measurement' AS same
     FROM entries e JOIN entries o ON ${equivalent} WHERE e.id = $1`,
    [id],
  );
  const found = await client.query<{ id: string; saleId: string; receivedAt: Date }>(
    `SELECT d.* FROM entries e CROSS JOIN LATERAL (${unlinkedDeliveries}) d WHERE e.id = $1`,
    [id],
  );
  const suspectedDeliveries = found.rows.map(({ receivedAt, ...delivery }) => ({
    ...delivery,
    receivedAt: receivedAt.toISOString(),
  }));
  const suspected = rows.length + suspectedDeliveries.length > 0;
  if (suspected && (!confirmed || rows.some(({ same }) => same))) {
    throw new ApiError(
      422,
      "DUPLICATE_SUSPECTED",
      suspectedDeliveries.length ? { suspectedDeliveries } : {},
    );
  }
  return suspected;
}

async function save(
  client: PoolClient,
  { id, state, day, operation, reason, originalId }: Omit<Entry, "version" | "kind">,
) {
  await client.query(
    `UPDATE entries SET version = version + 1, state = $2, day = $3, operation = $4, reason = $5,
       original_id = $6 WHERE id = $1`,
    [id, state, day, operation, reason, originalId],
  );
}

const command = (
  sign: Sign,
  name: string,
  key: string,
  id: string,
  input: Review | Resubmission,
) => ({
  key,
  fingerprint: sign(name, id, canonical(input)),
  recordId: id,
  // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
  version: Math.min(input.expectedVersion + 1, 2 ** 31 - 1),
});

// Como o registro fica depois da decisão.
function decided(entry: Entry, input: Review): Entry {
  switch (input.decision) {
    case "return":
      return { ...entry, state: "returned", reason: input.reason };
    case "duplicate":
      return { ...entry, state: "duplicate", reason: "duplicate", originalId: input.originalId };
    case "approve":
      return { ...entry, state: "reviewed", reason: input.reason ?? null };
    case "correct": {
      const { day, operation, reason } = input;
      return { ...entry, state: "reviewed", reason, day, operation };
    }
  }
}

// A venda que recebe a saída que está sendo aprovada. É travada depois do registro e antes dos lotes.
async function lockBuyer(
  client: PoolClient,
  entry: Entry,
  { saleId, expectedSaleVersion, carcassKg, acceptedLitres }: NonNullable<Approval["delivery"]>,
) {
  const sale = await lockSale(client, saleId);
  // 404 é só do registro do endereço.
  if (!sale) throw invalidState();
  if (sale.version !== expectedSaleVersion) throw versionConflict();
  if (entry.state !== "pending") throw invalidState();
  const { lotId, ...exit } = exitOf(entry);
  const delivered = { ...exit, carcassKg, acceptedLitres };
  assertDeliverable(sale, delivered);
  if (lotId !== sale.lotId) throw invalidState();
  return { sale, delivered };
}

// Decisão, revisão e estoque na mesma transação.
function reviewEntry(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Review,
) {
  if (!uuid.test(id)) throw notFound();
  return runCommand(pool, access, command(sign, "reviewEntry", key, id, input), async (client) => {
    const plan = "expensePlan" in input ? input.expensePlan : undefined;
    const usedDays = await recategorizedDays(client, id, plan);
    const correctedDays = input.decision === "correct" ? [input.day] : [];
    await lockEntryDays(client, id, input.expectedVersion, [...correctedDays, ...usedDays]);
    const linked = input.decision === "duplicate" ? input.originalId : undefined;
    const { entry, original } = await lockEntry(client, id, input.expectedVersion, linked);
    const buyer =
      input.decision === "approve" && input.delivery
        ? await lockBuyer(client, entry, input.delivery)
        : undefined;
    const counted = entry.state === "reviewed";
    const redoes = input.decision === "correct" || input.decision === "duplicate";
    if (entry.state !== "pending" && !(counted && redoes)) throw invalidState();
    const sameId = "sameDeliveryId" in input ? input.sameDeliveryId : undefined;
    if (sameId && entry.kind !== "cattle_out") throw invalidState();
    // A coleta é travada depois dos registros e antes dos lotes. Com aceite, a retirada não muda mais.
    if (counted) await assertNotAccepted(client, entry.id);
    // Entregue a uma venda, também não: a entrega não se desfaz.
    if (counted) await assertUnlinked(client, entry.id);
    if (input.decision === "duplicate") await assertOriginal(client, entry, original);
    if (input.decision === "correct") {
      if (input.operation.kind !== entry.kind) throw invalidState();
      // O complemento da gestão vai só no plano: o gasto fica como a autora escreveu, e ela o relê.
      const rewritten = canonical(input.operation) !== canonical(entry.operation);
      if (entry.kind === "expense" && rewritten) throw invalidState();
      await assertAcceptable(client, input);
    }

    const next = decided(entry, input);
    const counts = next.state === "reviewed";
    if (counts) assertPlanned(entry.operation, plan, next.reason);
    if (entry.kind === "expense") {
      await lockExpenses(client);
      await assertCoversPayments(client, entry.id, plan);
    }
    if (counted && entry.kind === "expense") {
      await assertCoversUses(client, entry.id, next.day, plan, usedDays);
    }
    if (counts && next.operation.kind === "no_activity") {
      if (await hasMovement(client, next.day, next.operation.activity)) throw invalidState();
    }
    const moves = await lockStock(
      client,
      counted ? effectsOf(entry) : [],
      // A mesma saída de uma entrega: o estoque já baixou por ela.
      counts && !sameId ? effectsOf(next) : [],
    );
    if (counts && exceedsInput(next.operation)) throw invalidState();
    if (sameId) await linkSameExit(client, sameId, entry.id, exitOf(next));
    await save(client, next);
    const confirmed = "distinctConfirmed" in input && input.distinctConfirmed;
    const distinct = counts && !sameId && (await assertDistinct(client, id, confirmed));
    await appendRevision(client, access, id, next.reason, distinct, sameId);
    const exit = { id: entry.id, counted: false, reason: next.reason };
    // A entrega faz a baixa no lugar da saída comum: físico e reserva juntos.
    if (buyer) {
      const { sale, delivered } = buyer;
      await recordDelivery(client, access, randomUUID(), sale, delivered, exit);
    } else await moveStock(client, access, moves, { originId: entry.id, reason: next.reason });
    await syncCollection(client, access, entry.id, next.reason);
    if (buyer) await linkMilk(client, access, buyer.delivered, exit);
    if (entry.kind === "expense") await syncExpense(client, entry.id, plan);
    // Aprovar ou devolver só tira ou deixa a pendência. O que o dia já conferiu segue valendo.
    if (redoes) await touchEntryDays(client, access, entry, next);
    else await touchDay(client, access, entry.day, []);
    for (const day of usedDays) {
      if (day !== entry.day && day !== next.day) await touchDay(client, access, day, ["expenses"]);
    }
  });
}

// Só quem anotou. A gestão já enxerga o registro alheio, então recebe 403 em vez de 404.
async function resubmitEntry(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Resubmission,
) {
  const { author } = await getEntry(pool, access, id);
  if (author.id !== access.session.person.id) throw forbidden();
  return runCommand(
    pool,
    access,
    command(sign, "resubmitEntry", key, id, input),
    async (client) => {
      await lockEntryDays(client, id, input.expectedVersion, [input.day]);
      const { entry } = await lockEntry(client, id, input.expectedVersion);
      if (entry.state !== "returned") throw invalidState();
      await assertAcceptable(client, input);
      const { day, operation, reason } = input;
      // O registro segue com o motivo da última decisão. O da reapresentação fica no histórico.
      await save(client, { ...entry, state: "pending", day, operation });
      await appendRevision(client, access, id, reason);
      await touchEntryDays(client, access, entry, input);
    },
  );
}

// Da versão mais nova para a primeira.
async function entryHistory(
  { pool, sign }: Context,
  access: Access,
  id: string,
  { cursor, limit = 20 }: SearchBody,
): Promise<Schemas["RevisionPage"]> {
  const entry = await getEntry(pool, access, id);
  const page = cursorFor(sign, access, "entryHistory", entry.id);
  const [last] = page.read(cursor);
  // Uma linha a mais indica continuação. O original, a confirmação e o plano só saem do banco para a gestão.
  // O plano que vale hoje leva o id de cada parcela, para a correção dizer quais continuam.
  const { rows } = await pool.query<RevisionRow>(
    `SELECT r.version, json_build_object('id', u.id, 'alias', u.alias) AS actor,
       r.changed_at AS "changedAt", r.reason, r.day::text AS day, r.operation, r.state,
       CASE WHEN $2::boolean AND r.state = 'duplicate' THEN e.original_id END AS "relatedEntryId",
       $2::boolean AND r.distinct_confirmed AS "distinctConfirmed",
       CASE WHEN $2::boolean THEN r.delivery_id END AS "sameDeliveryId",
       CASE WHEN $2::boolean THEN (
         SELECT x.plan || CASE WHEN r.version = e.version THEN (
           SELECT jsonb_build_object('installments', jsonb_agg(jsonb_build_object('id', i.id,
             'dueOn', i.due_on, 'amountCents', i.amount_cents) ORDER BY i.position))
           FROM installments i JOIN expenses g ON g.id = i.expense_id WHERE g.entry_id = e.id
         ) ELSE '{}' END
         FROM expense_revisions x WHERE x.entry_id = r.entry_id AND x.version = r.version
       ) END AS "expensePlan"
     FROM entry_revisions r JOIN users u ON u.id = r.actor_id JOIN entries e ON e.id = r.entry_id
     WHERE r.entry_id = $1 AND ($3::integer IS NULL OR r.version < $3)
     ORDER BY r.version DESC LIMIT $4`,
    [entry.id, access.session.role === "manager", last, limit + 1],
  );
  const items = rows
    .slice(0, limit)
    .map(({ relatedEntryId, distinctConfirmed, sameDeliveryId, expensePlan, ...row }) => ({
      ...row,
      changedAt: row.changedAt.toISOString(),
      ...(relatedEntryId && { relatedEntryId }),
      ...(distinctConfirmed && { distinctConfirmed }),
      ...(sameDeliveryId && { sameDeliveryId }),
      ...(expensePlan && { expensePlan }),
    }));
  const end = items.at(-1);
  return { items, nextCursor: end && rows.length > limit ? page.write(`${end.version}`) : null };
}

export function registerReviews(
  everyone: FastifyInstance,
  managers: FastifyInstance,
  context: Context,
) {
  everyone.post<{ Params: { id: string }; Body: SearchBody }>(
    "/entries/:id/history",
    { schema: { body: historySearch } },
    (request) => entryHistory(context, accessOf(request), request.params.id, request.body),
  );
  everyone.post<{ Params: { id: string }; Body: Resubmission }>(
    "/entries/:id/resubmissions",
    { schema: { body: resubmission } },
    async (request) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      return (await resubmitEntry(context, accessOf(request), key, id, request.body)).receipt;
    },
  );
  managers.post<{ Params: { id: string }; Body: Review }>(
    "/entries/:id/reviews",
    { schema: { body: review } },
    async (request) => {
      if ("expensePlan" in request.body && request.body.expensePlan) {
        assertAddsUp(request.body.expensePlan);
      }
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      return (await reviewEntry(context, accessOf(request), key, id, request.body)).receipt;
    },
  );
}
