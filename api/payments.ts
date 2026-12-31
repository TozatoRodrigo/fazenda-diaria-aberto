import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { ApiError, notFound, versionConflict } from "./errors.js";
import { type ExpensePlan, lockExpenses } from "./expenses.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { day, idempotencyKey, uuid, version } from "./validation.js";

type Context = { pool: Pool; sign: Sign };
type Payment = components["schemas"]["Payment"];

const payment = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "amountCents"],
  properties: {
    expectedVersion: version,
    day,
    // Aqui o contrato não usa o teto do gasto: valor acima dele passa do que resta, e não do formato.
    amountCents: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// O que foi pago não se desfaz: a parcela paga continua no plano, cobre o pago, e o gasto não muda de tipo.
// Parcela com id tem de ser deste gasto. Chamar depois de "lockExpenses", para enxergar toda baixa gravada.
export async function assertCoversPayments(
  client: PoolClient,
  entryId: string,
  plan?: ExpensePlan,
) {
  const kept = plan?.installments.filter((due) => due.id) ?? [];
  const { rowCount } = await client.query(
    `WITH mine AS (
       SELECT i.id, x.treatment,
         (SELECT sum(amount_cents) FROM cash_moves WHERE installment_id = i.id) AS paid
       FROM installments i JOIN expenses x ON x.id = i.expense_id WHERE x.entry_id = $1
     )
     SELECT FROM mine FULL JOIN unnest($2::uuid[], $3::bigint[]) AS kept (id, amount_cents) USING (id)
     WHERE mine.treatment IS NULL
       OR mine.paid > CASE WHEN mine.treatment = $4 THEN coalesce(kept.amount_cents, 0) ELSE 0 END`,
    [
      entryId,
      kept.map((due) => due.id),
      kept.map((due) => due.amountCents),
      plan?.treatment.type ?? null,
    ],
  );
  if (rowCount) throw invalidState();
}

// Paga a parcela do gasto ou recebe a do acerto. Grava só nela e no caixa: o apontamento, que a equipe lê,
// o gasto e o custo ficam como estão. A venda muda de estado, e por isso de versão.
function recordPayment(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Payment,
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, day, amountCents } = input;
  const command = {
    key,
    fingerprint: sign("recordPayment", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    // Trava a venda, se houver, antes do financeiro, como o acerto. Uma recusa desfaz a versão.
    await client.query(
      `UPDATE sales SET version = version + 1 WHERE id = (SELECT a.sale_id
         FROM installments i JOIN settlements a ON a.id = i.settlement_id WHERE i.id = $1)`,
      [id],
    );
    await lockExpenses(client);
    // Outra consulta: a da trava não enxerga o que foi gravado enquanto esperava.
    const { rows } = await client.query<{ version: number; fits: boolean }>(
      `SELECT version, amount_cents - $2::bigint
         >= (SELECT coalesce(sum(amount_cents), 0) FROM cash_moves WHERE installment_id = i.id) AS fits
       FROM installments i WHERE id = $1`,
      [id, amountCents],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].version !== expectedVersion) throw versionConflict();
    if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");
    if (!rows[0].fits) throw invalidState();
    await client.query("UPDATE installments SET version = version + 1 WHERE id = $1", [id]);
    await client.query(
      `INSERT INTO cash_moves (installment_id, actor_id, day, amount_cents)
       VALUES ($1, $2, $3, $4)`,
      [id, access.session.person.id, day, amountCents],
    );
  });
}

export function registerPayments(managers: FastifyInstance, context: Context) {
  managers.post<{ Params: { id: string }; Body: Payment }>(
    "/installments/:id/payments",
    { schema: { body: payment } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { created, receipt } = await recordPayment(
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
