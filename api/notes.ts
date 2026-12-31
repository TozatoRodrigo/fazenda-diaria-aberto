import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { ApiError, notFound, unavailable } from "./errors.js";
import type { Sign } from "./secrets.js";
import { type Access, assertUnchanged, credentials, currentRole } from "./sessions.js";
import { utcInstant, uuid } from "./validation.js";

type Schemas = components["schemas"];
export type NoteRow = {
  id: string;
  version: number;
  occurred_at: Date;
  received_at: Date;
  text: string;
  author_id: string;
  alias: string;
};

// Regra única de leitura: a equipe alcança só o que escreveu, a gestão alcança tudo, e ninguém alcança
// a nota retirada. Vale antes de contar, paginar ou abrir. Parâmetros de "scope".
export const visible = `SELECT n.id, n.version, n.occurred_at, n.received_at, n.text, n.author_id, u.alias
  FROM notes n JOIN users u ON u.id = n.author_id
  WHERE ($1::boolean OR n.author_id = $2) AND n.withdrawn_at IS NULL`;
export const scope = ({ session }: Access) => [session.role === "manager", session.person.id];

export const toNote = (row: NoteRow): Schemas["Note"] => ({
  id: row.id,
  version: row.version,
  author: { id: row.author_id, alias: row.alias },
  occurredAt: row.occurred_at.toISOString(),
  receivedAt: row.received_at.toISOString(),
  text: row.text,
});

// O aparelho só apaga a cópia dele com esta resposta.
async function refuseWithdrawn(client: PoolClient, id: string) {
  const { rowCount } = await client.query(
    "SELECT FROM notes WHERE id = $1 AND withdrawn_at IS NOT NULL",
    [id],
  );
  if (rowCount) throw new ApiError(410, "RECORD_WITHDRAWN");
}

export function addNote(
  pool: Pool,
  sign: Sign,
  access: Access,
  key: string,
  input: Schemas["NoteInput"],
) {
  const occurredAt = utcInstant(input.occurredAt);
  const fingerprint = sign("addNote", input.text, occurredAt);
  const recordId = randomUUID();
  return runCommand(
    pool,
    access,
    { key, fingerprint, recordId, version: 1 },
    (client) =>
      client.query("INSERT INTO notes (id, author_id, occurred_at, text) VALUES ($1, $2, $3, $4)", [
        recordId,
        access.session.person.id,
        occurredAt,
        input.text,
      ]),
    refuseWithdrawn,
  );
}

export async function getNote(pool: Pool, access: Access, id: string) {
  if (!uuid.test(id)) throw notFound();
  const { rows } = await pool.query<NoteRow>(`${visible} AND n.id = $3`, [...scope(access), id]);
  if (!rows[0]) throw notFound();
  return toNote(rows[0]);
}

// A última que chegou, e não a do fato mais novo: a hora do fato vem do aparelho.
export async function latestNote(client: PoolClient, access: Access) {
  const { rows } = await client.query<NoteRow>(
    `${visible} ORDER BY n.received_at DESC, n.id DESC LIMIT 1`,
    scope(access),
  );
  return rows[0] ? toNote(rows[0]) : null;
}

// Filtros da busca, combinados por E. Parâmetros: palavra e dia, nulos quando não vieram.
// O termo vale como palavra inteira ou, com mais de uma, na mesma sequência. O índice acha as notas com
// todas as palavras, e um termo sem letra nem número não acha nenhuma. "strpos" confere a sequência.
// "lexemes" e "words" já vêm prontos do banco: refazê-los em cada nota achada passava do limite de tempo.
// O dia é o do fato na fazenda, do início dele ao início do seguinte.
const matching = `${visible}
  AND ($3::text IS NULL OR (
    n.lexemes @@ plainto_tsquery('simple', note_words($3))
    AND strpos(n.words, note_words($3)) > 0))
  AND ($4::date IS NULL OR (
    n.occurred_at >= $4::date::timestamp AT TIME ZONE 'America/Sao_Paulo'
    AND n.occurred_at < ($4::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))`;

// Buscas de uma pessoa ao mesmo tempo. O banco tem 5 conexões, e sem este teto uma só pessoa ocupava todas.
// Quem espera não segura conexão. O que passa da fila é recusado na hora, como na entrada.
const simultaneous = 2;
const queued = 16;
const searching = new Map<string, { running: number; waiting: (() => void)[] }>();

async function takeTurn<T>(person: string, work: () => Promise<T>) {
  const line = searching.get(person) ?? { running: 0, waiting: [] };
  if (line.waiting.length >= queued) throw unavailable();
  searching.set(person, line);
  if (line.running < simultaneous) line.running++;
  else await new Promise<void>((proceed) => line.waiting.push(proceed));
  try {
    return await work();
  } finally {
    // A vez passa direto ao próximo da fila. Só sobra vaga quando ninguém espera.
    const next = line.waiting.shift();
    if (next) next();
    else if (--line.running === 0) searching.delete(person);
  }
}

export async function searchNotes(
  pool: Pool,
  sign: Sign,
  access: Access,
  { word, day, cursor, limit = 20 }: Schemas["NoteSearch"],
): Promise<Schemas["NotePage"]> {
  // Na entrada, palavra e dia nunca são vazios: aqui o vazio só quer dizer "sem filtro".
  const page = cursorFor(sign, access, "searchNotes", word ?? "", day ?? "");
  const [occurredAt = null, id = null] = page.read(cursor);
  // Uma consulta só, para o total e a página saírem do mesmo instante. Uma linha a mais indica continuação.
  // A espera pela vez pode ser longa: o acesso é conferido de novo aqui, e sem ele nenhuma nota é lida.
  const { rows } = await takeTurn(access.session.person.id, () =>
    pool.query<NoteRow & { total: number; role: Access["session"]["role"] | null }>(
      `WITH reader AS MATERIALIZED (${currentRole("$8", "$9")}),
       matching AS NOT MATERIALIZED (${matching} AND (SELECT role FROM reader) = $10)
     SELECT (SELECT role FROM reader) AS role, counted.total, page.*
     FROM (SELECT count(*)::integer AS total FROM matching) counted
     LEFT JOIN (
       SELECT * FROM matching
       WHERE $5::timestamptz IS NULL OR (occurred_at, id) < ($5::timestamptz, $6::uuid)
       ORDER BY occurred_at DESC, id DESC LIMIT $7
     ) page ON true
     ORDER BY page.occurred_at DESC, page.id DESC`,
      [
        ...[...scope(access), word ?? null, day ?? null, occurredAt, id, limit + 1],
        ...[...credentials(access), access.session.role],
      ],
    ),
  );
  assertUnchanged(access, rows[0]?.role);
  const found = rows.filter((row) => row.id !== null).map(toNote);
  const items = found.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: last && found.length > limit ? page.write(last.occurredAt, last.id) : null,
    total: rows[0]?.total ?? 0,
  };
}
