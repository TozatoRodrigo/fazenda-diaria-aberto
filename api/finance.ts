import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { cursorFor } from "./cursor.js";
import { invalidInput } from "./errors.js";
import { categoryKey } from "./operations.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { center, day, paging, text } from "./validation.js";

type Schemas = components["schemas"];
type Query = Schemas["FinanceQuery"];
type Line = Schemas["BalanceLine"];
type Row = Pick<
  Schemas["FinancePage"],
  | "costs"
  | "expensesByCategory"
  | "investmentCents"
  | "payableCents"
  | "receivableCents"
  | "paidCents"
  | "receivedCents"
> & {
  items: (Line & { at: string })[];
  asOf: Date;
};

const financeQuery = {
  type: "object",
  additionalProperties: false,
  required: ["from", "to"],
  properties: {
    ...paging,
    from: day,
    to: day,
    activity: center,
    category: text(80),
    kind: { type: "string", enum: ["cost", "expense", "cash", "due", "purchase"] },
  },
};

// As linhas que cada filtro mostra.
const shown: Record<NonNullable<Query["kind"]>, Line["kind"][]> = {
  cost: ["cost", "use"],
  expense: ["cost", "purchase", "investment"],
  purchase: ["purchase"],
  due: ["payable", "receivable"],
  cash: ["paid", "received"],
};

// O que falta pagar e a atividade do título "t". Ficam fora de "titles" para o banco os calcular só nas
// linhas escolhidas: dentro dele, achar as baixas de um dia calculava os dois em todos os títulos.
const remaining = `(t.amount_cents - (SELECT coalesce(sum(amount_cents), 0) FROM cash_moves
    WHERE installment_id = t.id)::bigint)`;
const titleActivity = `coalesce(t.activity, (SELECT min(activity) FROM allocations
    WHERE expense_id = t.expense_id HAVING count(*) = 1))`;

// Uma fonte só para as linhas e os totais. "at" é a data que põe a linha no período: o dia do fato, ou o
// vencimento quando se procura o que vence. O título só tem atividade se o custo é todo de uma.
// Uso e baixa não mudam depois de gravados: a versão deles é sempre 1. O que resta na compra é o que
// falta usar. No título e em cada baixa dele, é o que ainda está em aberto, e a baixa aponta para o título.
const lines = `SELECT a.id, x.version, x.entry_id AS origin_id, e.day, e.day AS at, 'cost' AS kind,
    a.amount_cents, a.activity, x.category, NULL::date AS due_on, NULL::bigint AS remaining_cents
  FROM allocations a JOIN expenses x ON x.id = a.expense_id JOIN entries e ON e.id = x.entry_id
  UNION ALL
  SELECT x.id, x.version, x.entry_id, e.day, e.day, x.treatment, x.amount_cents,
    NULL, x.category, NULL, CASE x.treatment WHEN 'purchase' THEN x.amount_cents
      - (SELECT coalesce(sum(amount_cents), 0) FROM consumptions WHERE expense_id = x.id)::bigint END
  FROM expenses x JOIN entries e ON e.id = x.entry_id WHERE x.treatment <> 'cost'
  UNION ALL
  SELECT p.id, 1, x.entry_id, c.day, c.day, 'use', p.amount_cents, p.activity, x.category, NULL, NULL
  FROM consumption_parts p JOIN consumptions c ON c.id = p.consumption_id
    JOIN expenses x ON x.id = c.expense_id
  UNION ALL
  SELECT t.id, t.version, t.origin_id, t.day, CASE WHEN $5 = 'due' THEN t.due_on ELSE t.day END,
    t.kind, t.amount_cents, ${titleActivity}, t.category, t.due_on, ${remaining}
  FROM titles t WHERE $5 IS DISTINCT FROM 'due' OR ${remaining} > 0
  UNION ALL
  SELECT m.id, 1, t.id, m.day, m.day, CASE t.kind WHEN 'payable' THEN 'paid' ELSE 'received' END,
    m.amount_cents, ${titleActivity}, t.category, t.due_on, ${remaining}
  FROM cash_moves m JOIN titles t ON t.id = m.installment_id`;

// Linhas e totais no mesmo comando, para saírem do mesmo instante. Os totais não seguem o tipo nem a página.
// Com $10, só esses tipos são lidos: o banco descarta os outros antes de montar as linhas.
// Categorias que só mudam na escrita somam juntas, com o nome do gasto mais recente do período. Cada
// escrita é somada antes, para a regra rodar uma vez por escrita e não uma por linha.
const search = `WITH titles AS NOT MATERIALIZED (
    SELECT i.id, i.version, x.entry_id AS origin_id, e.day, 'payable' AS kind, i.due_on,
      i.amount_cents, x.category, NULL AS activity, x.id AS expense_id
    FROM installments i JOIN expenses x ON x.id = i.expense_id JOIN entries e ON e.id = x.entry_id
    UNION ALL
    SELECT i.id, i.version, a.id, a.day, 'receivable', i.due_on, i.amount_cents,
      CASE l.activity WHEN 'coffee' THEN 'Acerto de café' WHEN 'beef' THEN 'Acerto de gado'
        ELSE 'Acerto de leite' END, l.activity, NULL
    FROM installments i JOIN settlements a ON a.id = i.settlement_id JOIN sales s ON s.id = a.sale_id
      JOIN lots l ON l.id = s.lot_id
  ), matching AS (
    SELECT * FROM (${lines}) l
    WHERE at BETWEEN $1 AND $2 AND ($3::text IS NULL OR activity = $3)
      AND ($4::text IS NULL OR ${categoryKey("category")} = ${categoryKey("$4::text")})
      AND ($10::text[] IS NULL OR kind = ANY ($10))
  ), page AS (
    SELECT * FROM matching
    WHERE ($6::text[] IS NULL OR kind = ANY ($6))
      AND ($7::date IS NULL OR (at, id) < ($7::date, $8::uuid))
    ORDER BY at DESC, id DESC LIMIT $9
  ), costs AS (SELECT * FROM matching WHERE kind IN ('cost', 'use'))
  SELECT now() AS "asOf",
    (SELECT coalesce(json_agg(json_build_object('id', id, 'version', version, 'originId', origin_id,
        'day', day, 'kind', kind, 'amountCents', amount_cents, 'activity', activity,
        'category', category, 'dueOn', due_on, 'remainingCents', remaining_cents, 'at', at)
        ORDER BY at DESC, id DESC), '[]') FROM page) AS items,
    (SELECT json_build_object(
        'coffeeCents', coalesce(sum(amount_cents) FILTER (WHERE activity = 'coffee'), 0),
        'beefCents', coalesce(sum(amount_cents) FILTER (WHERE activity = 'beef'), 0),
        'milkCents', coalesce(sum(amount_cents) FILTER (WHERE activity = 'milk'), 0),
        'generalCents', coalesce(sum(amount_cents) FILTER (WHERE activity = 'general'), 0),
        'totalCents', coalesce(sum(amount_cents), 0)) FROM costs) AS costs,
    (SELECT coalesce(json_agg(json_build_object('category', category, 'amountCents', spent)
        ORDER BY spent DESC, category), '[]')
      FROM (SELECT (array_agg(category ORDER BY latest DESC))[1] AS category, sum(spent) AS spent
        FROM (SELECT category, sum(amount_cents) AS spent, max(at::text || id::text) AS latest
          FROM costs GROUP BY category) written
        GROUP BY ${categoryKey("category")}) c
    ) AS "expensesByCategory",
    (SELECT coalesce(sum(amount_cents), 0) FROM matching WHERE kind = 'investment')::float8
      AS "investmentCents",
    (SELECT coalesce(sum(remaining_cents), 0) FROM matching WHERE kind = 'payable')::float8
      AS "payableCents",
    (SELECT coalesce(sum(remaining_cents), 0) FROM matching WHERE kind = 'receivable')::float8
      AS "receivableCents",
    (SELECT coalesce(sum(amount_cents), 0) FROM matching WHERE kind = 'paid')::float8
      AS "paidCents",
    (SELECT coalesce(sum(amount_cents), 0) FROM matching WHERE kind = 'received')::float8
      AS "receivedCents"`;

// Só os totais dos tipos pedidos, sem as linhas. Os outros vêm zerados. A fonte é a do detalhe, para os
// números do painel serem os mesmos que ele abre.
export async function financeTotals(
  client: PoolClient,
  { from, to, kind }: Pick<Query, "from" | "to" | "kind">,
  read: Line["kind"][],
) {
  const { rows } = await client.query<Row>(search, [
    ...[from, to, null, null, kind],
    ...[null, null, null, 0, read],
  ]);
  if (!rows[0]) throw new Error("Consulta sem linha.");
  return rows[0];
}

async function searchFinance(
  { pool, sign }: { pool: Pool; sign: Sign },
  access: Access,
  { cursor, limit = 20, from, to, activity, category, kind }: Query,
): Promise<Schemas["FinancePage"]> {
  if (from > to) throw invalidInput();
  const filters = [from, to, activity, category, kind];
  const page = cursorFor(sign, access, "searchFinance", ...filters.map((filter) => filter ?? ""));
  const [at, id] = page.read(cursor);
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<Row>(search, [
    ...filters,
    kind && shown[kind],
    at,
    id,
    limit + 1,
    null,
  ]);
  if (!rows[0]) throw new Error("Consulta sem linha.");
  const { items, asOf, ...totals } = rows[0];
  const last = items[limit - 1];
  return {
    ...totals,
    items: items.slice(0, limit).map(({ at: _at, ...line }) => line),
    nextCursor: last && items.length > limit ? page.write(last.at, last.id) : null,
    asOf: asOf.toISOString(),
  };
}

export function registerFinance(managers: FastifyInstance, context: { pool: Pool; sign: Sign }) {
  managers.post<{ Body: Query }>("/finance/search", { schema: { body: financeQuery } }, (request) =>
    searchFinance(context, accessOf(request), request.body),
  );
}
