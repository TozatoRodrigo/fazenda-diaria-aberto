import type { PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import type { Fact, Operation } from "./operations.js";
import type { Access } from "./sessions.js";

type Activity = components["schemas"]["Activity"];
// O que a gestão confere no dia. Cada fato pertence a uma destas partes.
export type Part = Activity | "expenses";
type LockedDay = { id: string; day: string; version: number };

// A trava do dia, que o fechamento e todo fato tomam antes de qualquer outra: dias, em ordem, depois
// registros, coleta, gastos e lotes. O dia que ainda não tem linha ganha uma. Uma instrução só cria ou
// trava cada dia, e por isso dois pedidos cruzados não se prendem.
export async function lockDays(client: PoolClient, days: string[]) {
  const { rows } = await client.query<LockedDay>(
    `INSERT INTO days (day) SELECT DISTINCT day FROM unnest($1::date[]) AS day ORDER BY day
     ON CONFLICT (day) DO UPDATE SET version = days.version
     RETURNING id, day::text AS day, version`,
    [days],
  );
  return rows;
}

// O dia que o registro tinha na versão que a pessoa leu, para travar o dia antes do registro. Se a
// versão não existe, ninguém trava nada aqui, e quem trava o registro responde 404 ou 409.
export async function lockEntryDays(
  client: PoolClient,
  id: string,
  version: number,
  others: string[] = [],
) {
  const { rows } = await client.query<{ day: string }>(
    "SELECT day::text AS day FROM entry_revisions WHERE entry_id = $1 AND version = $2::bigint",
    [id, version],
  );
  await lockDays(client, [...rows.map(({ day }) => day), ...others]);
}

// Algo mudou no dia, que já está travado: versão nova, as partes afetadas voltam a pedir conferência e
// o fechamento cai. A reabertura fica no histórico, com quem fez a mudança.
export async function touchDay(client: PoolClient, access: Access, day: string, undone: Part[]) {
  await client.query(
    `INSERT INTO day_decisions (day, action, undone, actor_id)
     SELECT day, 'reopen', $2, $3 FROM days WHERE day = $1 AND status = 'closed'`,
    [day, [...new Set(undone)], access.session.person.id],
  );
  await client.query(
    `UPDATE days SET version = version + 1, closed_at = NULL,
       status = CASE status WHEN 'closed' THEN 'reopened' ELSE status END,
       expenses_checked = expenses_checked AND 'expenses' <> ALL ($2::text[])
     WHERE day = $1`,
    [day, undone],
  );
  await client.query("DELETE FROM activity_checks WHERE day = $1 AND activity = ANY ($2)", [
    day,
    undone,
  ]);
}

export function partOf(operation: Operation): Part {
  if (operation.kind === "expense") return "expenses";
  if (operation.kind === "no_activity") return operation.activity;
  // Mesma regra da coluna "activity" do registro.
  const [product] = operation.kind.split("_");
  return product === "milk" || product === "coffee" ? product : "beef";
}

// O registro saiu de um dia e entrou em outro, ou mudou no mesmo dia, que então muda uma vez só.
export async function touchEntryDays(
  client: PoolClient,
  access: Access,
  before: Fact,
  after: Fact,
) {
  for (const day of new Set([before.day, after.day])) {
    const facts = [before, after].filter((fact) => fact.day === day);
    await touchDay(
      client,
      access,
      day,
      facts.map(({ operation }) => partOf(operation)),
    );
  }
}

// Se há produção anotada ou movimento feito à mão em um lote. Repetido, gasto, ausência, saldo inicial,
// acerto de elegíveis e reserva de venda não são movimento, e a linha que veio de um registro vale pelo registro.
export async function hasMovement(client: PoolClient, day: string, activity: Activity) {
  const { rowCount } = await client.query(
    `SELECT FROM entries WHERE day = $1 AND activity = $2 AND state <> 'duplicate'
       AND kind NOT IN ('expense', 'no_activity')
     UNION ALL
     SELECT FROM stock_moves m JOIN lots l ON l.id = m.lot_id
     WHERE m.day = $1 AND l.activity = $2 AND m.kind NOT IN ('opening', 'eligible', 'reservation', 'release')
       AND NOT EXISTS (SELECT FROM entries WHERE id = m.origin_id)
     LIMIT 1`,
    [day, activity],
  );
  return Boolean(rowCount);
}
