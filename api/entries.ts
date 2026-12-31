import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { lockDays, partOf, touchDay } from "./day-changes.js";
import { ApiError, notFound } from "./errors.js";
import { farmDay } from "./farm-day.js";
import {
  destinations,
  equivalent,
  type Fact,
  operationSchema,
  unlinkedDeliveries,
} from "./operations.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import {
  activity,
  day,
  idempotencyKey,
  instant,
  paging,
  type SearchBody,
  utcInstant,
  uuid,
} from "./validation.js";

type Schemas = components["schemas"];
type EntryInput = Fact & { occurredAt: string };
type EntrySearch = SearchBody & Pick<Schemas["EntrySearch"], "day" | "activity" | "state" | "kind">;
type EntryRow = {
  id: string;
  version: number;
  author: Schemas["Person"];
  occurredAt: Date;
  receivedAt: Date;
  day: string;
  operation: Schemas["Operation"];
  state: Schemas["EntryState"];
  reason: Schemas["Reason"] | null;
  relatedEntryId: string | null;
  suspectedDeliveries: Schemas["SuspectedDelivery"][] | null;
};

const entryInput = {
  type: "object",
  additionalProperties: false,
  required: ["occurredAt", "day", "operation"],
  properties: { occurredAt: instant, day, operation: operationSchema },
};
const entrySearch = {
  type: "object",
  additionalProperties: false,
  properties: {
    ...paging,
    day,
    activity,
    state: { type: "string", enum: ["pending", "returned", "reviewed", "duplicate"] },
    kind: { type: "string", enum: ["expense", "production", "no_activity"] },
  },
};

// Regra única de leitura: a equipe alcança só o que escreveu, a gestão alcança tudo.
// Vale antes de paginar ou abrir. Parâmetros de "scope".
const visible = `SELECT e.id, e.version, json_build_object('id', u.id, 'alias', u.alias) AS author,
    e.occurred_at AS "occurredAt", e.received_at AS "receivedAt", e.day::text AS day, e.operation,
    e.state, e.reason,
    -- Só a gestão: o original do repetido ou, no pendente, o equivalente que chegou primeiro.
    CASE WHEN $1::boolean THEN coalesce(e.original_id, (SELECT o.id FROM entries o
      WHERE e.state = 'pending' AND ${equivalent}
      ORDER BY o.received_at, o.id LIMIT 1)) END AS "relatedEntryId",
    CASE WHEN $1::boolean AND e.state = 'pending' THEN
      (SELECT json_agg(x) FROM (${unlinkedDeliveries}) x) END AS "suspectedDeliveries"
  FROM entries e JOIN users u ON u.id = e.author_id
  WHERE ($1::boolean OR e.author_id = $2)`;
const scope = ({ session }: Access) => [session.role === "manager", session.person.id];

const toEntry = ({ relatedEntryId, suspectedDeliveries, ...row }: EntryRow): Schemas["Entry"] => ({
  ...row,
  occurredAt: row.occurredAt.toISOString(),
  receivedAt: row.receivedAt.toISOString(),
  ...(relatedEntryId && { relatedEntryId }),
  ...((relatedEntryId || suspectedDeliveries) &&
    row.state === "pending" && { suspectedDuplicate: true }),
  // Dentro do JSON, o banco escreve a hora no formato dele.
  ...(suspectedDeliveries && {
    suspectedDeliveries: suspectedDeliveries.map((delivery) => ({
      ...delivery,
      receivedAt: new Date(delivery.receivedAt).toISOString(),
    })),
  }),
});

// Dia e destino, na chegada, na reapresentação e na correção. A resposta não diz se o lote existe.
// O gasto com lote e sem atividade aceita lote de qualquer uma.
// Quem não pode usar um destino, quando houver essa regra, cai aqui.
export async function assertAcceptable(client: PoolClient, { day, operation }: Fact) {
  const today = farmDay(new Date());
  const weighedOn = operation.kind === "weighing" ? operation.weight.weighedOn : day;
  if (day > today || weighedOn > today) throw new ApiError(422, "FUTURE_DAY");
  for (const { lotId, activity, unit } of destinations(operation)) {
    if (lotId === null) continue;
    const { rowCount } = await client.query(
      `SELECT FROM lots WHERE id = $1 AND ($2::text IS NULL OR activity = $2)
         AND ($3::text IS NULL OR unit = $3)`,
      [lotId, activity, unit],
    );
    if (!rowCount) throw new ApiError(422, "INVALID_DESTINATION");
  }
}

// Guarda a versão que o registro acabou de ganhar, lida dele mesmo, na mesma transação.
export async function appendRevision(
  client: PoolClient,
  access: Access,
  id: string,
  reason: Schemas["Reason"] | null,
  distinctConfirmed = false,
  sameDeliveryId?: string,
) {
  await client.query(
    `INSERT INTO entry_revisions
       (entry_id, version, actor_id, reason, day, operation, state, distinct_confirmed,
        delivery_id)
     SELECT id, version, $2, $3, day, operation, state, $4, $5 FROM entries WHERE id = $1`,
    [id, access.session.person.id, reason, distinctConfirmed, sameDeliveryId],
  );
}

// Entra pendente e não toca no estoque: só a conferência lança efeito.
function addEntry(pool: Pool, sign: Sign, access: Access, key: string, input: EntryInput) {
  const occurredAt = utcInstant(input.occurredAt);
  const { day, operation } = input;
  const recordId = randomUUID();
  const fingerprint = sign("addEntry", canonical({ occurredAt, day, operation }));
  return runCommand(pool, access, { key, fingerprint, recordId, version: 1 }, async (client) => {
    await lockDays(client, [day]);
    await assertAcceptable(client, input);
    // Por dia, para o relógio do aparelho alguns minutos adiantado não prender o registro.
    if (farmDay(new Date(occurredAt)) > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
    await client.query(
      "INSERT INTO entries (id, author_id, occurred_at, day, operation) VALUES ($1, $2, $3, $4, $5)",
      [recordId, access.session.person.id, occurredAt, day, operation],
    );
    await appendRevision(client, access, recordId, null);
    await touchDay(client, access, day, [partOf(operation)]);
  });
}

export async function getEntry(pool: Pool, access: Access, id: string) {
  if (!uuid.test(id)) throw notFound();
  const { rows } = await pool.query<EntryRow>(`${visible} AND e.id = $3`, [...scope(access), id]);
  if (!rows[0]) throw notFound();
  return toEntry(rows[0]);
}

async function searchEntries(
  pool: Pool,
  sign: Sign,
  access: Access,
  { cursor, limit = 20, day, activity, state, kind }: EntrySearch,
): Promise<Schemas["EntryPage"]> {
  const filters = [day, activity, state, kind];
  const page = cursorFor(sign, access, "searchEntries", ...filters.map((filter) => filter ?? ""));
  const [occurredAt, id] = page.read(cursor);
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<EntryRow>(
    `${visible}
       AND ($3::date IS NULL OR e.day = $3)
       AND ($4::text IS NULL OR e.activity = $4)
       AND ($5::text IS NULL OR e.state = $5)
       AND ($6::text IS NULL OR $6 =
         CASE WHEN e.kind IN ('expense', 'no_activity') THEN e.kind ELSE 'production' END)
       AND ($7::timestamptz IS NULL OR (e.occurred_at, e.id) < ($7, $8::uuid))
     ORDER BY e.occurred_at DESC, e.id DESC LIMIT $9`,
    [...scope(access), ...filters, occurredAt, id, limit + 1],
  );
  const items = rows.slice(0, limit).map(toEntry);
  const last = items.at(-1);
  return {
    items,
    nextCursor: last && rows.length > limit ? page.write(last.occurredAt, last.id) : null,
  };
}

export function registerEntries(
  everyone: FastifyInstance,
  { pool, sign }: { pool: Pool; sign: Sign },
) {
  everyone.post<{ Body: EntryInput }>(
    "/entries",
    { schema: { body: entryInput } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { created, receipt } = await addEntry(pool, sign, accessOf(request), key, request.body);
      return reply.code(created ? 201 : 200).send(receipt);
    },
  );
  everyone.post<{ Body: EntrySearch }>(
    "/entries/search",
    { schema: { body: entrySearch } },
    (request) => searchEntries(pool, sign, accessOf(request), request.body),
  );
  everyone.get<{ Params: { id: string } }>("/entries/:id", (request) =>
    getEntry(pool, accessOf(request), request.params.id),
  );
}
