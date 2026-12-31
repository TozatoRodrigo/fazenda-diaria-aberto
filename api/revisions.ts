import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { notFound, versionConflict } from "./errors.js";
import { type NoteRow, scope, toNote, visible } from "./notes.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { idempotencyKey, paging, text, uuid, version } from "./validation.js";

type Schemas = components["schemas"];
type Context = { pool: Pool; sign: Sign };
type HistorySearch = { cursor?: string; limit?: number };
type NoteRoute<Body> = { Params: { id: string }; Body: Body };

const historySearch = { type: "object", additionalProperties: false, properties: paging };
// Sem "privacy": por privacidade a nota se retira, porque corrigir guarda o texto antigo.
const reasons: Schemas["NoteEdit"]["reason"][] = [
  "wrong_unit",
  "wrong_quantity",
  "wrong_date",
  "wrong_destination",
  "wrong_value",
  "wrong_text",
  "missing_data",
  "duplicate",
  "mismatch",
  "other",
];
const noteEdit = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "text", "reason"],
  properties: {
    expectedVersion: version,
    text: text(8000),
    reason: { type: "string", enum: reasons },
  },
};
const restriction = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "reason"],
  properties: { expectedVersion: version, reason: { type: "string", enum: ["privacy"] } },
};

// A versão atual na forma do histórico. A primeira é da autora, na chegada e sem motivo.
const current = `SELECT id AS note_id, version, coalesce(changed_by, author_id) AS actor_id,
    coalesce(changed_at, received_at) AS changed_at, reason, text FROM notes`;

// Do mais recente ao original. Uma instrução só: a nota e as versões saem do mesmo instante.
async function noteHistory(
  { pool, sign }: Context,
  access: Access,
  id: string,
  { cursor, limit = 20 }: HistorySearch,
): Promise<Schemas["NoteDetail"]> {
  if (!uuid.test(id)) throw notFound();
  const position = cursorFor(sign, access, "noteHistory", id);
  const [before] = position.read(cursor);
  const { rows } = await pool.query<NoteRow & { history: Schemas["NoteRevision"][] }>(
    `SELECT note.*, (
       SELECT json_agg(json_build_object('version', r.version,
         'actor', json_build_object('id', a.id, 'alias', a.alias),
         'changedAt', r.changed_at, 'reason', r.reason, 'text', r.text) ORDER BY r.version DESC)
       FROM (
         SELECT * FROM (TABLE note_revisions UNION ALL ${current}) versions
         WHERE note_id = note.id AND ($4::integer IS NULL OR version < $4)
         ORDER BY version DESC LIMIT $5
       ) r JOIN users a ON a.id = r.actor_id
     ) AS history
     FROM (${visible} AND n.id = $3) note`,
    [...scope(access), id, before, limit + 1],
  );
  const [row] = rows;
  if (!row) throw notFound();
  const history = row.history.slice(0, limit).map((revision) => ({
    ...revision,
    changedAt: new Date(revision.changedAt).toISOString(),
  }));
  const last = history.at(-1);
  return {
    note: toNote(row),
    history,
    nextCursor: last && row.history.length > limit ? position.write(String(last.version)) : null,
  };
}

// Correção e retirada conferem a versão com a nota travada. Quem esperou uma retirada recebe 404.
async function changeNote(
  { pool, sign }: Context,
  operation: "correctNote" | "restrictNote",
  request: FastifyRequest<NoteRoute<Schemas["NoteEdit"] | Schemas["Restriction"]>>,
  effect: (client: PoolClient, id: string, actor: string) => Promise<unknown>,
) {
  const access = accessOf(request);
  const key = idempotencyKey(request.headers["idempotency-key"]);
  const { id } = request.params;
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion } = request.body;
  const command = {
    key,
    fingerprint: sign(operation, id, canonical(request.body)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência abaixo a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  const change = async (client: PoolClient) => {
    const { rows } = await client.query<{ version: number }>(
      "SELECT version FROM notes WHERE id = $1 AND withdrawn_at IS NULL FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].version !== expectedVersion) throw versionConflict();
    await effect(client, id, access.session.person.id);
  };
  // Repetir a correção de uma nota já retirada é 404. Repetir a própria retirada devolve o recibo.
  const { receipt } = await runCommand(pool, access, command, change, async (client) => {
    if (operation === "restrictNote") return;
    const found = await client.query("SELECT FROM notes WHERE id = $1 AND withdrawn_at IS NULL", [
      id,
    ]);
    if (!found.rowCount) throw notFound();
  });
  return receipt;
}

export function registerRevisions(
  everyone: FastifyInstance,
  managers: FastifyInstance,
  context: Context,
) {
  everyone.post<NoteRoute<HistorySearch>>(
    "/notes/:id/history",
    { schema: { body: historySearch } },
    (request) => noteHistory(context, accessOf(request), request.params.id, request.body),
  );
  managers.post<NoteRoute<Schemas["NoteEdit"]>>(
    "/notes/:id/corrections",
    { schema: { body: noteEdit } },
    (request) =>
      changeNote(context, "correctNote", request, async (client, id, actor) => {
        await client.query(
          `INSERT INTO note_revisions (note_id, version, actor_id, changed_at, reason, text)
           ${current} WHERE id = $1`,
          [id],
        );
        await client.query(
          `UPDATE notes SET version = version + 1, text = $2, reason = $3, changed_by = $4,
             changed_at = now() WHERE id = $1`,
          [id, request.body.text, request.body.reason, actor],
        );
      }),
  );
  managers.post<NoteRoute<Schemas["Restriction"]>>(
    "/notes/:id/restrict",
    { schema: { body: restriction } },
    (request) =>
      changeNote(context, "restrictNote", request, (client, id, actor) =>
        client.query(
          `UPDATE notes SET version = version + 1, withdrawn_by = $2, withdrawn_at = now()
           WHERE id = $1`,
          [id, actor],
        ),
      ),
  );
}
