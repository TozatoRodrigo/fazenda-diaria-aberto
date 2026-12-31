import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { hasMovement, lockDays } from "./day-changes.js";
import { appendRevision } from "./entries.js";
import { ApiError, versionConflict } from "./errors.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { activity, day, idempotencyKey, version } from "./validation.js";

type Schemas = components["schemas"];
type WorkDay = Schemas["WorkDay"];
type DayCommand = Schemas["DayCommand"];
type ActivityCheck = Extract<DayCommand["action"], { type: "check_activity" }>;
type Context = { pool: Pool; sign: Sign };
type DayRow = Omit<WorkDay, Schemas["Activity"] | "lastReceivedAt" | "closedAt" | "checkedAt"> & {
  checks: Partial<Pick<WorkDay, Schemas["Activity"]>> | null;
  lastReceivedAt: Date | null;
  closedAt: Date | null;
  checkedAt: Date;
};

const dayStatus = {
  type: "object",
  additionalProperties: false,
  required: ["day"],
  properties: { day },
};
const dayCommand = {
  type: "object",
  additionalProperties: false,
  required: ["day", "expectedVersion", "action"],
  properties: {
    day,
    expectedVersion: version,
    action: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "activity", "outcome"],
          properties: {
            type: { type: "string", enum: ["check_activity"] },
            activity,
            outcome: { type: "string", enum: ["movement", "no_activity"] },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: { type: { type: "string", enum: ["check_expenses", "close"] } },
        },
      ],
    },
  },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// Uma instrução só, para tudo sair do mesmo instante. Com a atividade conferida, a ausência devolvida
// não pede mais nada. A última chegada é a da fazenda, e nota não é apontamento.
export async function readDay(client: Pool | PoolClient, day: string): Promise<WorkDay> {
  const { rows } = await client.query<DayRow>(
    `SELECT asked.day::text AS day, coalesce(d.version, 1) AS version,
       coalesce(d.status, 'open') AS status, coalesce(d.expenses_checked, false) AS "expensesChecked",
       d.closed_at AS "closedAt", now() AS "checkedAt",
       (SELECT max(received_at) FROM entries) AS "lastReceivedAt",
       (SELECT json_object_agg(activity, outcome) FROM activity_checks WHERE day = asked.day) AS checks,
       (SELECT count(*)::integer FROM entries e WHERE e.day = asked.day AND (e.state = 'pending'
          OR (e.state = 'returned' AND NOT (e.kind = 'no_activity' AND EXISTS (
            SELECT FROM activity_checks c WHERE c.day = e.day AND c.activity = e.activity)))))
       + (SELECT count(*)::integer FROM collections
          WHERE day = asked.day AND active AND status = 'disputed') AS unresolved
     FROM (SELECT $1::date AS day) asked LEFT JOIN days d ON d.day = asked.day`,
    [day],
  );
  if (!rows[0]) throw new Error("Situação do dia ausente.");
  const { checks, lastReceivedAt, closedAt, checkedAt, ...row } = rows[0];
  return {
    ...row,
    coffee: "unknown",
    beef: "unknown",
    milk: "unknown",
    ...checks,
    lastReceivedAt: lastReceivedAt?.toISOString() ?? null,
    closedAt: closedAt?.toISOString() ?? null,
    checkedAt: checkedAt.toISOString(),
  };
}

// A decisão sobre a atividade também resolve as ausências dela no dia. "Sem movimento" confirma as
// pendentes. "Com movimento" devolve as pendentes e as já conferidas, que o dia passou a contradizer.
async function checkActivity(
  client: PoolClient,
  access: Access,
  day: string,
  { activity, outcome }: ActivityCheck,
) {
  if ((await hasMovement(client, day, activity)) !== (outcome === "movement")) throw invalidState();
  await client.query(
    `INSERT INTO activity_checks (day, activity, outcome) VALUES ($1, $2, $3)
     ON CONFLICT (day, activity) DO UPDATE SET outcome = excluded.outcome`,
    [day, activity, outcome],
  );
  const [resolved, state, reason] =
    outcome === "movement"
      ? ([["pending", "reviewed"], "returned", "other"] as const)
      : ([["pending"], "reviewed", null] as const);
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM entries WHERE day = $1 AND activity = $2 AND kind = 'no_activity'
       AND state = ANY ($3) ORDER BY id FOR UPDATE`,
    [day, activity, resolved],
  );
  for (const { id } of rows) {
    await client.query(
      "UPDATE entries SET version = version + 1, state = $2, reason = $3 WHERE id = $1",
      [id, state, reason],
    );
    await appendRevision(client, access, id, reason);
  }
}

function assertClosable({ coffee, beef, milk, expensesChecked, unresolved }: WorkDay) {
  if ([coffee, beef, milk].includes("unknown") || !expensesChecked) {
    throw new ApiError(422, "INCOMPLETE_DATA");
  }
  if (unresolved > 0) throw invalidState();
}

async function checkDay({ pool, sign }: Context, access: Access, key: string, input: DayCommand) {
  const { day, expectedVersion, action } = input;
  // O recibo leva o id da linha do dia. Quem decide primeiro em um dia em branco cria a linha.
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM days WHERE day = $1", [day]);
  const recordId = rows[0]?.id ?? randomUUID();
  const command = {
    key,
    fingerprint: sign("checkDay", canonical(input)),
    recordId,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    await client.query("INSERT INTO days (id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      recordId,
      day,
    ]);
    const [locked] = await lockDays(client, [day]);
    // Outro id: alguém criou a linha depois da leitura acima, e a versão dela já não é a que se leu.
    if (locked?.id !== recordId || locked.version !== expectedVersion) throw versionConflict();
    if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
    // Outra consulta, depois da trava: enxerga o que chegou enquanto esperava.
    const current = await readDay(client, day);
    if (current.status === "closed") throw invalidState();
    if (action.type === "close") assertClosable(current);
    if (action.type === "check_activity") await checkActivity(client, access, day, action);
    await client.query(
      `UPDATE days SET version = version + 1,
         expenses_checked = expenses_checked OR $2 = 'check_expenses',
         status = CASE $2 WHEN 'close' THEN 'closed' ELSE status END,
         closed_at = CASE $2 WHEN 'close' THEN now() END
       WHERE day = $1`,
      [day, action.type],
    );
    const { activity = null, outcome = null } = action.type === "check_activity" ? action : {};
    await client.query(
      `INSERT INTO day_decisions (day, action, activity, outcome, actor_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [day, action.type, activity, outcome, access.session.person.id],
    );
  });
}

export function registerDays(managers: FastifyInstance, context: Context) {
  managers.post<{ Body: { day: string } }>(
    "/days/status",
    { schema: { body: dayStatus } },
    (request) => readDay(context.pool, request.body.day),
  );
  managers.post<{ Body: DayCommand }>(
    "/days/checks",
    { schema: { body: dayCommand } },
    async (request) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      return (await checkDay(context, accessOf(request), key, request.body)).receipt;
    },
  );
}
