import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { transaction } from "./database.js";
import { readDay } from "./days.js";
import { ApiError, invalidInput } from "./errors.js";
import { farmDay } from "./farm-day.js";
import { financeTotals } from "./finance.js";
import { latestNote } from "./notes.js";
import { type Access, accessOf } from "./sessions.js";
import { day } from "./validation.js";

type Today = components["schemas"]["Today"];
type Query = { day: string; from: string };

const todayQuery = {
  type: "object",
  additionalProperties: false,
  required: ["day", "from"],
  properties: { day, from: day },
};
// Antes deste dia, os 14 da série começariam antes do ano 1, que o contrato não escreve.
const firstDay = "0001-01-14";

// Os litros retirados nas coletas conferidas. Sem coleta, zero só se Leite está conferido no dia.
async function readMilk(client: PoolClient, day: string) {
  const { rows } = await client.query<Today["milkDeliveries"][number]>(
    `SELECT d.day::text AS day, trim_scale(coalesce(
       (SELECT sum(collected_litres) FROM collections WHERE active AND day = d.day),
       (SELECT 0 FROM activity_checks WHERE activity = 'milk' AND day = d.day)))::text AS litres
     FROM (SELECT $1::date - back AS day FROM generate_series(0, 13) back) d ORDER BY d.day`,
    [day],
  );
  return rows;
}

function hasTrend(series: Today["milkDeliveries"]) {
  return series.some((_, index) => {
    const three = series.slice(index, index + 3);
    return three.length === 3 && three.every(({ litres }) => litres !== null);
  });
}

// Os primeiros 14 dias desde a chegada do primeiro apontamento, seja qual for o dia consultado. Cada um
// entra quando vence o prazo dele, às 10h do dia seguinte na fazenda, e conta se está fechado até essa hora.
async function readDeadlines(client: PoolClient) {
  const { rows } = await client.query<Pick<Today, "daysObserved" | "daysClosedByDeadline">>(
    `SELECT count(*)::integer AS "daysObserved",
       (count(*) FILTER (WHERE d.status = 'closed' AND d.closed_at <= w.deadline))::integer
         AS "daysClosedByDeadline"
     FROM (
       SELECT f.day + n AS day,
         (f.day + n + 1 + time '10:00') AT TIME ZONE 'America/Sao_Paulo' AS deadline
       FROM (SELECT (min(received_at) AT TIME ZONE 'America/Sao_Paulo')::date AS day FROM entries) f
         CROSS JOIN generate_series(0, 13) n
     ) w LEFT JOIN days d ON d.day = w.day
     WHERE w.deadline <= now()`,
  );
  if (!rows[0]) throw new Error("Consulta sem linha.");
  return rows[0];
}

// Uma fotografia só do banco: um gasto que entra no meio da leitura aparece em todos os números ou em nenhum.
function readToday(pool: Pool, access: Access, { day, from }: Query): Promise<Today> {
  return transaction(pool, async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const workDay = await readDay(client, day);
    const { costs, asOf } = await financeTotals(client, { from, to: day }, ["cost", "use"]);
    const { paidCents } = await financeTotals(client, { from: day, to: day }, ["paid"]);
    const { payableCents } = await financeTotals(client, { from: day, to: day, kind: "due" }, [
      "payable",
    ]);
    const milkDeliveries = await readMilk(client, day);
    return {
      workDay,
      asOf: asOf.toISOString(),
      paidCents,
      dueTodayCents: payableCents,
      costs,
      costFrom: from,
      milkDeliveries,
      mostRecentNote: await latestNote(client, access),
      trendAvailable: hasTrend(milkDeliveries),
      ...(await readDeadlines(client)),
    };
  });
}

export function registerToday(managers: FastifyInstance, pool: Pool) {
  managers.post<{ Body: Query }>("/today", { schema: { body: todayQuery } }, (request) => {
    const { day, from } = request.body;
    if (from > day || day < firstDay) throw invalidInput();
    if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
    return readToday(pool, accessOf(request), request.body);
  });
}
