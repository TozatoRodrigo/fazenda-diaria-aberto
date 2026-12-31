import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { lockDays, touchDay } from "./day-changes.js";
import { ApiError, notFound, versionConflict } from "./errors.js";
import { assertSplit, type ExpensePlan, split } from "./expenses.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { cents, day, idempotencyKey, uuid, version } from "./validation.js";

type Context = { pool: Pool; sign: Sign };
type PurchaseUse = components["schemas"]["PurchaseUse"];

const purchaseUse = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "amountCents", "split"],
  properties: { expectedVersion: version, day, amountCents: cents, split },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// A categoria da compra é a do custo de cada uso. Se ela troca, estes são os dias que mudam.
export async function recategorizedDays(client: PoolClient, entryId: string, plan?: ExpensePlan) {
  const { rows } = await client.query<{ day: string }>(
    `SELECT DISTINCT c.day::text AS day
     FROM consumptions c JOIN expenses x ON x.id = c.expense_id
     WHERE x.entry_id = $1 AND x.category <> $2 ORDER BY day`,
    [entryId, plan?.category],
  );
  return rows.map(({ day }) => day);
}

// O que foi usado não se desfaz: a compra continua compra, cobre os usos e não passa para depois deles.
// Trava a compra e só então lê os usos, em outra consulta: a da trava não enxerga o uso gravado enquanto
// esperava. Se ele caiu em um dia que muda e que ninguém travou, a gestão precisa ler de novo.
export async function assertCoversUses(
  client: PoolClient,
  entryId: string,
  day: string,
  plan: ExpensePlan | undefined,
  lockedDays: string[],
) {
  const { rows } = await client.query<{ id: string }>(
    "SELECT id FROM expenses WHERE entry_id = $1 FOR UPDATE",
    [entryId],
  );
  const days = await recategorizedDays(client, entryId, plan);
  if (days.some((day) => !lockedDays.includes(day))) throw versionConflict();
  const { rowCount } = await client.query(
    `SELECT FROM consumptions WHERE expense_id = $1
     HAVING sum(amount_cents) > $2::bigint OR min(day) < $3::date`,
    [rows[0]?.id, plan?.treatment.type === "purchase" ? plan.amountCents : 0, day],
  );
  if (rowCount) throw invalidState();
}

// Grava só na compra: o apontamento, que a equipe lê, e as parcelas ficam como estão.
function consumePurchase(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: PurchaseUse,
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, day, amountCents, split } = input;
  const command = {
    key,
    fingerprint: sign("consumePurchase", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    await lockDays(client, [day]);
    const { rows } = await client.query<{ version: number }>(
      "SELECT version FROM expenses WHERE id = $1 AND treatment = 'purchase' FOR UPDATE",
      [id],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].version !== expectedVersion) throw versionConflict();
    if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
    // Outra consulta, pelo mesmo motivo da correção.
    const { rowCount } = await client.query(
      `SELECT FROM expenses x JOIN entries e ON e.id = x.entry_id
       WHERE x.id = $1 AND e.day <= $2::date AND x.amount_cents - $3::bigint
         >= (SELECT coalesce(sum(amount_cents), 0) FROM consumptions WHERE expense_id = x.id)`,
      [id, day, amountCents],
    );
    if (!rowCount) throw invalidState();
    await client.query("UPDATE expenses SET version = version + 1 WHERE id = $1", [id]);
    await client.query(
      `WITH used AS (
         INSERT INTO consumptions (expense_id, actor_id, day, amount_cents, criterion)
         VALUES ($1, $2, $3, $4, $5) RETURNING id
       )
       INSERT INTO consumption_parts (consumption_id, activity, amount_cents)
       SELECT used.id, part.* FROM used, unnest($6::text[], $7::bigint[]) AS part`,
      [
        id,
        access.session.person.id,
        day,
        amountCents,
        split.criterion,
        split.parts.map((part) => part.activity),
        split.parts.map((part) => part.amountCents),
      ],
    );
    // O uso cria custo no dia dele.
    await touchDay(client, access, day, ["expenses"]);
  });
}

export function registerPurchases(managers: FastifyInstance, context: Context) {
  managers.post<{ Params: { id: string }; Body: PurchaseUse }>(
    "/purchases/:id/uses",
    { schema: { body: purchaseUse } },
    async (request, reply) => {
      assertSplit(request.body.split, request.body.amountCents);
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { created, receipt } = await consumePurchase(
        context,
        accessOf(request),
        key,
        request.params.id,
        request.body,
      );
      return reply.code(created ? 201 : 200).send(receipt);
    },
  );
}
