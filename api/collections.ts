import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { lockDays, touchDay } from "./day-changes.js";
import { ApiError, invalidInput, notFound, versionConflict } from "./errors.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { milli, quantity } from "./stock.js";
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
type Collection = Schemas["Collection"];
type Acceptance = Schemas["MilkAcceptance"];
type CollectionSearch = SearchBody & { from: string; to: string; lotId?: string };
type RevisionRow = Omit<Schemas["CollectionRevision"], "changedAt"> & { changedAt: Date };

const collectionSearch = {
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
const historySearch = { type: "object", additionalProperties: false, properties: paging };
const acceptance = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "acceptedLitres", "decision", "reason"],
  properties: {
    expectedVersion: version,
    acceptedLitres: quantity,
    decision: { type: "string", enum: ["dispute", "resolve"] },
    reason,
  },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// Com aceite, contestado ou resolvido, a retirada não se corrige nem se liga a outra. A coleta fica
// travada até o fim da decisão: um aceite ao mesmo tempo espera e encontra a versão nova.
export async function assertNotAccepted(client: PoolClient, originId: string) {
  const { rows } = await client.query<{ status: Collection["status"] }>(
    "SELECT status FROM collections WHERE origin_id = $1 FOR UPDATE",
    [originId],
  );
  if (rows[0] && rows[0].status !== "pending") throw invalidState();
}

// Guarda a versão que a coleta acabou de ganhar, lida dela mesma, na mesma transação.
async function appendRevision(
  client: PoolClient,
  access: Access,
  id: string,
  reason: Schemas["Reason"] | null,
) {
  await client.query(
    `INSERT INTO collection_revisions
       (collection_id, version, actor_id, reason, accepted_litres, disputed_litres, status)
     SELECT id, version, $2, $3, accepted_litres, collected_litres - accepted_litres, status
     FROM collections WHERE id = $1`,
    [id, access.session.person.id, reason],
  );
}

// Depois da decisão sobre o apontamento: a retirada conferida tem uma coleta com o tanque, o dia e os
// litros dela. A que deixou de valer sai da lista.
export async function syncCollection(
  client: PoolClient,
  access: Access,
  originId: string,
  reason: Schemas["Reason"] | null,
) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO collections (origin_id, lot_id, day, collected_litres)
     SELECT id, lot_id, day, (operation->>'quantity')::numeric FROM entries
     WHERE id = $1 AND kind = 'milk_collection' AND state = 'reviewed'
     ON CONFLICT (origin_id) DO UPDATE SET version = collections.version + 1,
       lot_id = excluded.lot_id, day = excluded.day, collected_litres = excluded.collected_litres
     RETURNING id`,
    [originId],
  );
  if (rows[0]) return appendRevision(client, access, rows[0].id, reason);
  await client.query("UPDATE collections SET active = false WHERE origin_id = $1", [originId]);
}

// A entrega ganha a coleta da retirada, uma vez só, e a versão nova faz a segunda aba reler. O aceite que
// vier com ela só entra se ainda não houver outro. Devolve se abriu uma discussão.
export async function linkCollection(
  client: PoolClient,
  access: Access,
  originId: string,
  accepted: string | undefined,
  reason: Schemas["Reason"] | null,
) {
  await client.query("SELECT FROM collections WHERE origin_id = $1 FOR UPDATE", [originId]);
  // Outra consulta: a da trava não enxerga a venda gravada enquanto esperava.
  const { rows } = await client.query<{
    id: string;
    collected: string;
    accepted: string | null;
    sold: boolean;
  }>(
    `SELECT id, collected_litres AS collected, accepted_litres AS accepted,
       EXISTS (SELECT FROM sales WHERE collection_id = c.id AND ended_at IS NULL) AS sold
     FROM collections c WHERE origin_id = $1 AND active`,
    [originId],
  );
  const collection = rows[0];
  if (!collection || collection.sold) throw invalidState();
  const { id, collected } = collection;
  if (accepted === undefined || collection.accepted !== null) {
    const differs = accepted !== undefined && milli(accepted) !== milli(collection.accepted ?? "0");
    if (differs) throw invalidState();
    await client.query("UPDATE collections SET version = version + 1 WHERE id = $1", [id]);
    return false;
  }
  if (milli(accepted) > milli(collected)) throw invalidState();
  const disputed = milli(accepted) < milli(collected);
  await client.query(
    `UPDATE collections SET version = version + 1, accepted_litres = $2, status = $3
     WHERE id = $1`,
    [id, accepted, disputed ? "disputed" : "resolved"],
  );
  await appendRevision(client, access, id, reason);
  return disputed;
}

// Contestar pede uma diferença. Resolver aceita qualquer volume até o retirado, até zero.
function assertAllowed(
  { status, collected }: { status: Collection["status"]; collected: string },
  { decision, acceptedLitres }: Acceptance,
) {
  const difference = milli(collected) - milli(acceptedLitres);
  if (status === "resolved" || difference < 0n) throw invalidState();
  if (decision === "dispute" && difference === 0n) throw invalidState();
}

// Grava só na coleta: o leite já saiu do tanque, e a diferença não volta.
function reviewMilk(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Acceptance,
) {
  if (!uuid.test(id)) throw notFound();
  const command = {
    key,
    fingerprint: sign("reviewMilk", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(input.expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    // Só a contestação mexe no dia. Ele é travado antes da coleta, com o dia lido sem trava.
    const disputed = input.decision === "dispute";
    const found = await client.query<{ day: string }>(
      "SELECT day::text AS day FROM collections WHERE id = $1 AND active AND $2",
      [id, disputed],
    );
    const days = found.rows.map(({ day }) => day);
    await lockDays(client, days);
    const { rows } = await client.query<{
      version: number;
      day: string;
      status: Collection["status"];
      collected: string;
    }>(
      `SELECT version, day::text AS day, status, collected_litres AS collected
       FROM collections WHERE id = $1 AND active FOR UPDATE`,
      [id],
    );
    const collection = rows[0];
    if (!collection) throw notFound();
    if (collection.version !== input.expectedVersion) throw versionConflict();
    // Uma correção trocou o dia enquanto este pedido esperava.
    if (disputed && !days.includes(collection.day)) throw versionConflict();
    assertAllowed(collection, input);
    await client.query(
      `UPDATE collections SET version = version + 1, accepted_litres = $2, status = $3
       WHERE id = $1`,
      [id, input.acceptedLitres, disputed ? "disputed" : "resolved"],
    );
    await appendRevision(client, access, id, input.reason);
    if (disputed) await touchDay(client, access, collection.day, ["milk"]);
  });
}

async function searchCollections(
  { pool, sign }: Context,
  access: Access,
  { cursor, limit = 20, from, to, lotId }: CollectionSearch,
): Promise<{ items: Collection[]; nextCursor: string | null }> {
  if (from > to) throw invalidInput();
  const page = cursorFor(sign, access, "searchCollections", from, to, lotId ?? "");
  const [lastDay, lastId] = page.read(cursor);
  // Resolvida, nada segue em discussão. A venda é a que vale: cancelada, a coleta fica livre para outra.
  // A retirada entregue por uma venda do tanque mostra essa venda.
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<Collection>(
    `SELECT id, version, lot_id AS "lotId", day::text AS day,
       trim_scale(collected_litres)::text AS "collectedLitres",
       trim_scale(accepted_litres)::text AS "acceptedLitres",
       CASE status WHEN 'disputed' THEN trim_scale(collected_litres - accepted_litres)::text
         WHEN 'resolved' THEN '0' END AS "disputedLitres",
       status,
       coalesce(
         (SELECT id FROM sales WHERE collection_id = collections.id AND ended_at IS NULL),
         (SELECT sale_id FROM deliveries WHERE entry_id = collections.origin_id)) AS "saleId",
       origin_id AS "originId"
     FROM collections
     WHERE active AND day BETWEEN $1 AND $2
       AND ($3::uuid IS NULL OR lot_id = $3)
       AND ($4::date IS NULL OR (day, id) < ($4::date, $5::uuid))
     ORDER BY collections.day DESC, id DESC LIMIT $6`,
    [from, to, lotId, lastDay, lastId, limit + 1],
  );
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: last && rows.length > limit ? page.write(last.day, last.id) : null };
}

// Da versão mais nova para a primeira.
async function collectionHistory(
  { pool, sign }: Context,
  access: Access,
  id: string,
  { cursor, limit = 20 }: SearchBody,
): Promise<{ items: Schemas["CollectionRevision"][]; nextCursor: string | null }> {
  if (!uuid.test(id)) throw notFound();
  const found = await pool.query("SELECT FROM collections WHERE id = $1 AND active", [id]);
  if (!found.rowCount) throw notFound();
  const page = cursorFor(sign, access, "collectionHistory", id.toLowerCase());
  const [last] = page.read(cursor);
  const { rows } = await pool.query<RevisionRow>(
    `SELECT r.version, r.changed_at AS "changedAt",
       json_build_object('id', u.id, 'alias', u.alias) AS actor, r.reason,
       trim_scale(r.accepted_litres)::text AS "acceptedLitres",
       trim_scale(r.disputed_litres)::text AS "disputedLitres", r.status
     FROM collection_revisions r JOIN users u ON u.id = r.actor_id
     WHERE r.collection_id = $1 AND ($2::integer IS NULL OR r.version < $2)
     ORDER BY r.version DESC LIMIT $3`,
    [id, last, limit + 1],
  );
  const items = rows
    .slice(0, limit)
    .map((row) => ({ ...row, changedAt: row.changedAt.toISOString() }));
  const end = items.at(-1);
  return { items, nextCursor: end && rows.length > limit ? page.write(`${end.version}`) : null };
}

export function registerCollections(managers: FastifyInstance, context: Context) {
  managers.post<{ Body: CollectionSearch }>(
    "/collections/search",
    { schema: { body: collectionSearch } },
    (request) => searchCollections(context, accessOf(request), request.body),
  );
  managers.post<{ Params: { id: string }; Body: Acceptance }>(
    "/collections/:id/acceptance",
    { schema: { body: acceptance } },
    async (request) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      return (await reviewMilk(context, accessOf(request), key, id, request.body)).receipt;
    },
  );
  managers.post<{ Params: { id: string }; Body: SearchBody }>(
    "/collections/:id/history",
    { schema: { body: historySearch } },
    (request) => collectionHistory(context, accessOf(request), request.params.id, request.body),
  );
}
