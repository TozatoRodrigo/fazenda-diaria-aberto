import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { DatabaseError, type Pool, type PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import {
  assertEligible,
  currentWeight,
  eligibleCorrection,
  eligibleHeads,
  weight,
} from "./cattle.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { lockDays, touchDay } from "./day-changes.js";
import { ApiError, invalidInput, notFound, versionConflict } from "./errors.js";
import { farmDay } from "./farm-day.js";
import { manualMoves, moveByHand } from "./moves.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { availability, opening, openingRefusal, type Stock } from "./stock.js";
import { appendMove, lockLots } from "./stock-effects.js";
import {
  activity,
  day,
  idempotencyKey,
  nullable,
  paging,
  reason,
  type SearchBody,
  text,
  uuid,
  version,
} from "./validation.js";

type Schemas = components["schemas"];
type LotSearch = SearchBody & { activity?: Schemas["Activity"] };
type HistorySearch = SearchBody & { from: string; to: string };

const lotDefinition = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["product", "unit"],
      properties: {
        product: { type: "string", enum: ["coffee"] },
        unit: { type: "string", enum: ["kgHarvest", "bag60kg"] },
        plot: text(60),
        crop: text(40),
        quality: text(80),
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["product", "unit", "category", "eligibleHeads", "weight"],
      properties: {
        product: { type: "string", enum: ["beef"] },
        unit: { type: "string", enum: ["head"] },
        category: text(60),
        eligibleHeads: nullable(eligibleHeads),
        weight: nullable(weight),
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["product", "unit"],
      properties: {
        product: { type: "string", enum: ["milk"] },
        unit: { type: "string", enum: ["litre"] },
      },
    },
  ],
};
const lotInput = {
  type: "object",
  additionalProperties: false,
  required: ["label", "definition"],
  properties: { label: text(60), definition: lotDefinition, opening, market: text(80) },
};
const stockCorrection = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["expectedVersion", "kind", "opening"],
      properties: {
        expectedVersion: version,
        kind: { type: "string", enum: ["opening"] },
        opening,
      },
    },
    eligibleCorrection,
    ...manualMoves,
  ],
};
const lotEdit = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion"],
  properties: {
    expectedVersion: version,
    market: text(80),
    quality: text(80),
    // Sem "privacy": o histórico guarda o valor antigo.
    reason: { type: "string", enum: reason.enum.filter((value) => value !== "privacy") },
  },
  anyOf: [{ required: ["market"] }, { required: ["quality"] }],
};
const optionSearch = { type: "object", additionalProperties: false, properties: paging };
const lotSearch = { ...optionSearch, properties: { ...paging, activity } };
const historySearch = {
  ...optionSearch,
  required: ["from", "to"],
  properties: { ...paging, from: day, to: day },
};

type LotRow = Stock & {
  id: string;
  version: number;
  label: string;
  market: string | null;
  plot: string | null;
  crop: string | null;
  quality: string | null;
  category: string | null;
  weight: Schemas["Weight"] | null;
  weighedHeads: string | null;
  openingDay: string | null;
  openingQuantity: string | null;
  asOf: Date;
};

// Uma instrução só: saldo, abertura e versão saem do mesmo instante, que é o "asOf" devolvido.
const lots = `SELECT l.id, l.version, l.label, l.unit, l.market, l.plot, l.crop, l.quality, l.category,
    l.eligible_heads AS "eligibleHeads",
    CASE WHEN w.weight IS NOT NULL THEN w.weight::json
      WHEN l.weight_basis IS NOT NULL THEN json_build_object('basis', l.weight_basis,
      'kg', trim_scale(l.weight_kg)::text, 'weighedOn', l.weighed_on::text) END AS weight,
    CASE WHEN w.weight IS NOT NULL THEN w.heads
      WHEN l.weight_basis IS NOT NULL THEN o.quantity END AS "weighedHeads",
    trim_scale(l.physical) AS physical, trim_scale(l.reserved) AS reserved,
    o.day::text AS "openingDay", trim_scale(o.quantity) AS "openingQuantity", now() AS "asOf"
  FROM lots l LEFT JOIN stock_moves o ON o.lot_id = l.id AND o.kind = 'opening'
  ${currentWeight}`;

// Do mais recente ao mais antigo. O cursor leva só o id, porque a equipe também o recebe em opções e
// não deve ler nele a hora em que o lote foi aberto. Lote não é apagado, então a posição sempre existe.
const page = (last: string, size: string) => `
  (${last}::uuid IS NULL OR
    (l.created_at, l.id) < (SELECT created_at, id FROM lots WHERE id = ${last}::uuid))
  ORDER BY l.created_at DESC, l.id DESC LIMIT ${size}`;

function definitionOf(row: LotRow): Schemas["LotDefinition"] {
  const { unit, plot, crop, quality, category, eligibleHeads, weight } = row;
  if (unit === "litre") return { product: "milk", unit };
  if (unit === "head") {
    return {
      product: "beef",
      unit,
      category: category ?? "",
      eligibleHeads: eligibleHeads === null ? null : Number(eligibleHeads),
      weight,
    };
  }
  return {
    product: "coffee",
    unit,
    ...(plot !== null && { plot }),
    ...(crop !== null && { crop }),
    ...(quality !== null && { quality }),
  };
}

const toLot = (row: LotRow): Schemas["Lot"] => ({
  id: row.id,
  version: row.version,
  label: row.label,
  definition: definitionOf(row),
  opening:
    row.openingDay === null || row.openingQuantity === null
      ? null
      : { day: row.openingDay, quantity: row.openingQuantity, unit: row.unit },
  physical: row.physical,
  reserved: row.reserved,
  ...availability(row),
  asOf: row.asOf.toISOString(),
  ...(row.market !== null && { market: row.market }),
  // Aberto com 0 cabeças, o peso do cadastro não é de nenhuma.
  ...(Number(row.weighedHeads) > 0 && { weighedHeads: Number(row.weighedHeads) }),
});

// Quem muda o saldo trava o lote aqui e confere versão e regra depois, com o que acabou de ler.
export async function lockLot(client: PoolClient, id: string, missing = notFound()) {
  const { rows } = await client.query<
    Stock & { id: string; version: number; activity: Schemas["Activity"] }
  >(
    `SELECT id, version, activity, unit, physical, reserved, eligible_heads AS "eligibleHeads"
     FROM lots WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw missing;
  return rows[0];
}

// A abertura não vem de outro registro: a origem é o próprio lote.
const appendOpening = (
  client: PoolClient,
  access: Access,
  id: string,
  { day, quantity }: Schemas["Opening"],
) =>
  appendMove(client, access, id, {
    originId: id,
    day,
    kind: "opening",
    direction: "in",
    quantity,
    reason: null,
  });

function assertHappened(day: string) {
  if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
}

function assertOpening(lot: Omit<Stock, "reserved">, opening: Schemas["Opening"]) {
  const refusal = openingRefusal(lot, opening);
  if (refusal) throw new ApiError(422, refusal);
  assertHappened(opening.day);
}

// A regra do nome do lote, para comparar outros textos do mesmo jeito. É a expressão do índice
// "lots_one_name", copiada porque uma migração aplicada não muda junto com o código.
export const nameKey = (value: string) => `lower(btrim(regexp_replace(normalize(${value}, NFC),
  E'[ \\t\\n\\u000B\\f\\r\\u00A0\\u1680\\u2000\\u2001\\u2002\\u2003\\u2004\\u2005\\u2006\\u2007\\u2008\\u2009\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+',
  ' ', 'g')) COLLATE pg_c_utf8)`;

// O banco decide, também entre dois pedidos ao mesmo tempo. Só o índice do nome vira recusa: qualquer
// outra repetição é defeito nosso e segue como erro interno.
function refuseTakenName(error: unknown): never {
  if (error instanceof DatabaseError && error.constraint === "lots_one_name") {
    throw new ApiError(409, "NAME_TAKEN");
  }
  throw error;
}

function addLot(pool: Pool, sign: Sign, access: Access, key: string, input: Schemas["LotInput"]) {
  const { label, definition, opening, market } = input;
  const coffee = definition.product === "coffee" ? definition : undefined;
  const beef = definition.product === "beef" ? definition : undefined;
  const id = randomUUID();
  const fingerprint = sign("addLot", canonical(input));
  return runCommand(
    pool,
    access,
    { key, fingerprint, recordId: id, version: 1 },
    async (client) => {
      if (opening) {
        const eligibleHeads = beef?.eligibleHeads?.toString() ?? null;
        assertOpening({ unit: definition.unit, physical: null, eligibleHeads }, opening);
      }
      if (beef?.weight) assertHappened(beef.weight.weighedOn);
      const inserted = client.query(
        `INSERT INTO lots (id, label, activity, unit, market, plot, crop, quality, category,
         eligible_heads, weight_basis, weight_kg, weighed_on, physical)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          id,
          label,
          definition.product,
          definition.unit,
          market,
          coffee?.plot,
          coffee?.crop,
          coffee?.quality,
          beef?.category,
          beef?.eligibleHeads,
          beef?.weight?.basis,
          beef?.weight?.kg,
          beef?.weight?.weighedOn,
          opening?.quantity,
        ],
      );
      await inserted.catch(refuseTakenName);
      if (opening) await appendOpening(client, access, id, opening);
    },
  );
}

function adjustStock(
  pool: Pool,
  sign: Sign,
  access: Access,
  key: string,
  id: string,
  input: Schemas["StockCorrection"],
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion } = input;
  const command = {
    key,
    fingerprint: sign("adjustStock", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência abaixo a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    if ("quantity" in input) await lockDays(client, [input.day]);
    const transfer = input.kind === "transfer" ? input : undefined;
    if (transfer) await lockLots(client, [id, transfer.toLotId]);
    const lot = await lockLot(client, id);
    if (lot.version !== expectedVersion) throw versionConflict();
    // 404 é só do lote do endereço. Destino que não serve é regra.
    const nowhere = new ApiError(422, "INVALID_DESTINATION");
    const target = transfer && (await lockLot(client, transfer.toLotId, nowhere));
    if (target?.version !== transfer?.toVersion) throw versionConflict();
    if ("quantity" in input) {
      await moveByHand(client, access, input, lot, target);
      // A transferência só liga lotes da mesma unidade, e por isso da mesma atividade.
      return touchDay(client, access, input.day, [lot.activity]);
    }
    if (input.kind === "eligible") {
      const { day, kind, eligibleHeads, reason } = input;
      await assertEligible(client, id, lot, input);
      await client.query(
        "UPDATE lots SET eligible_heads = $2, version = version + 1 WHERE id = $1",
        [id, eligibleHeads],
      );
      const move = { originId: id, day, kind, reason, eligibleBefore: lot.eligibleHeads } as const;
      return appendMove(client, access, id, { ...move, direction: "none", quantity: "0" });
    }
    const { opening } = input;
    assertOpening(lot, opening);
    await client.query("UPDATE lots SET physical = $2, version = version + 1 WHERE id = $1", [
      id,
      opening.quantity,
    ]);
    await appendOpening(client, access, id, opening);
  });
}

// Praça e qualidade. O saldo, o dia e a venda não mudam, mas a versão nova faz a simulação aberta reler.
function correctLot(
  pool: Pool,
  sign: Sign,
  access: Access,
  key: string,
  id: string,
  input: Schemas["LotEdit"],
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, reason } = input;
  const command = {
    key,
    fingerprint: sign("correctLot", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência abaixo a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    const { rows } = await client.query<{
      version: number;
      activity: Schemas["Activity"];
      market: string | null;
      quality: string | null;
      selling: boolean;
    }>(
      `SELECT version, activity, market, quality, reserved > 0 AS selling
       FROM lots WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const lot = rows[0];
    if (!lot) throw notFound();
    if (lot.version !== expectedVersion) throw versionConflict();
    const { market = lot.market, quality = lot.quality } = input;
    const changed = [
      [lot.market, market],
      [lot.quality, quality],
    ].filter(([before, after]) => before !== after);
    const misplaced = input.quality !== undefined && lot.activity !== "coffee";
    if (misplaced || !changed.length) throw new ApiError(422, "INVALID_STATE");
    // Completar o que estava vazio não pede motivo nem espera a venda em aberto.
    const replaces = changed.some(([before]) => before !== null);
    if (replaces && !reason) throw new ApiError(422, "INCOMPLETE_DATA");
    if (replaces && lot.selling) throw new ApiError(422, "INVALID_STATE");
    await client.query(
      "UPDATE lots SET market = $2, quality = $3, version = version + 1 WHERE id = $1",
      [id, market, quality],
    );
    await client.query(
      `INSERT INTO lot_revisions (lot_id, version, market_before, market_after, quality_before,
         quality_after, reason, actor_id)
       SELECT id, version, $2, market, $3, quality, $4, $5 FROM lots WHERE id = $1`,
      [id, lot.market, lot.quality, reason, access.session.person.id],
    );
  });
}

async function getLot(pool: Pool, id: string) {
  if (!uuid.test(id)) throw notFound();
  const { rows } = await pool.query<LotRow>(`${lots} WHERE l.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  return toLot(rows[0]);
}

async function searchLots(
  pool: Pool,
  sign: Sign,
  access: Access,
  { cursor, limit = 20, activity }: LotSearch,
): Promise<Schemas["LotPage"]> {
  const position = cursorFor(sign, access, "searchLots", activity ?? "");
  const [last] = position.read(cursor);
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<LotRow>(
    `${lots} WHERE ($1::text IS NULL OR l.activity = $1) AND ${page("$2", "$3")}`,
    [activity, last, limit + 1],
  );
  const items = rows.slice(0, limit).map(toLot);
  const end = items.at(-1);
  return { items, nextCursor: end && rows.length > limit ? position.write(end.id) : null };
}

// A equipe também lê. Só estas 4 colunas saem do banco.
async function listOptions(
  pool: Pool,
  sign: Sign,
  access: Access,
  { cursor, limit = 20 }: SearchBody,
): Promise<Schemas["Options"]> {
  const position = cursorFor(sign, access, "listOptions");
  const [last] = position.read(cursor);
  const { rows } = await pool.query<Schemas["Options"]["destinations"][number]>(
    `SELECT l.id, l.label, l.activity, l.unit FROM lots l WHERE ${page("$1", "$2")}`,
    [last, limit + 1],
  );
  const destinations = rows.slice(0, limit);
  const end = destinations.at(-1);
  return { destinations, nextCursor: end && rows.length > limit ? position.write(end.id) : null };
}

async function lotHistory(
  pool: Pool,
  sign: Sign,
  access: Access,
  id: string,
  { cursor, limit = 20, from, to }: HistorySearch,
) {
  if (from > to) throw invalidInput();
  if (!uuid.test(id)) throw notFound();
  const position = cursorFor(sign, access, "lotHistory", id, from, to);
  const [day, seq] = position.read(cursor);
  // O lote vem junto para separar o que não existe do que só não tem movimento no período.
  const { rows } = await pool.query<{
    seq: string;
    line: Schemas["StockLine"] | null;
    otherLot: Schemas["StockLine"]["otherLot"] | null;
  }>(
    `SELECT m.seq, CASE WHEN m.id IS NOT NULL THEN jsonb_build_object('id', m.id,
         'originId', m.origin_id, 'day', m.day::text, 'kind', m.kind, 'direction', m.direction,
         'quantity', trim_scale(m.quantity)::text, 'unit', l.unit, 'reason', m.reason,
         'physicalAfter', trim_scale(m.physical_after)::text,
         'reservedAfter', trim_scale(m.reserved_after)::text) ||
         CASE WHEN m.eligible_after IS NULL THEN '{}' ELSE jsonb_build_object(
           'eligibleBefore', m.eligible_before, 'eligibleAfter', m.eligible_after) END END AS line,
       (SELECT json_build_object('id', o.id, 'label', o.label) FROM lots o
        WHERE o.id = m.other_lot_id) AS "otherLot"
     FROM lots l LEFT JOIN LATERAL (
       SELECT * FROM stock_moves
       WHERE lot_id = l.id AND day BETWEEN $2 AND $3
         AND ($4::date IS NULL OR (day, seq) < ($4::date, $5::bigint))
       ORDER BY day DESC, seq DESC LIMIT $6
     ) m ON true
     WHERE l.id = $1 ORDER BY m.day DESC, m.seq DESC`,
    [id, from, to, day, seq, limit + 1],
  );
  if (!rows[0]) throw notFound();
  const found = rows.flatMap(({ seq, line, otherLot }) =>
    line ? [{ seq, line: { ...line, ...(otherLot && { otherLot }) } }] : [],
  );
  const items = found.slice(0, limit);
  const end = items.at(-1);
  return {
    items: items.map(({ line }) => line),
    nextCursor: end && found.length > limit ? position.write(end.line.day, end.seq) : null,
  };
}

const confirm = (
  reply: FastifyReply,
  { created, receipt }: Awaited<ReturnType<typeof runCommand>>,
) => reply.code(created ? 201 : 200).send(receipt);

export function registerLots(
  everyone: FastifyInstance,
  managers: FastifyInstance,
  { pool, sign }: { pool: Pool; sign: Sign },
) {
  everyone.post<{ Body: SearchBody }>(
    "/options/search",
    { schema: { body: optionSearch } },
    (request) => listOptions(pool, sign, accessOf(request), request.body),
  );
  managers.post<{ Body: Schemas["LotInput"] }>(
    "/lots",
    { schema: { body: lotInput } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      return confirm(reply, await addLot(pool, sign, accessOf(request), key, request.body));
    },
  );
  managers.post<{ Body: LotSearch }>("/lots/search", { schema: { body: lotSearch } }, (request) =>
    searchLots(pool, sign, accessOf(request), request.body),
  );
  managers.get<{ Params: { id: string } }>("/lots/:id", (request) =>
    getLot(pool, request.params.id),
  );
  managers.post<{ Params: { id: string }; Body: Schemas["StockCorrection"] }>(
    "/lots/:id/moves",
    { schema: { body: stockCorrection } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      return confirm(
        reply,
        await adjustStock(pool, sign, accessOf(request), key, id, request.body),
      );
    },
  );
  managers.post<{ Params: { id: string }; Body: Schemas["LotEdit"] }>(
    "/lots/:id/corrections",
    { schema: { body: lotEdit } },
    async (request) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      return (await correctLot(pool, sign, accessOf(request), key, id, request.body)).receipt;
    },
  );
  managers.post<{ Params: { id: string }; Body: HistorySearch }>(
    "/lots/:id/history",
    { schema: { body: historySearch } },
    (request) => lotHistory(pool, sign, accessOf(request), request.params.id, request.body),
  );
}
