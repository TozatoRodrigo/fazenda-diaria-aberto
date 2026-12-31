import type { PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { ApiError, invalidInput } from "./errors.js";
import type { Operation } from "./operations.js";
import { center, cents, day, text } from "./validation.js";

type Schemas = components["schemas"];
export type ExpensePlan = Schemas["ExpensePlan"];

const object = (properties: Record<string, object>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
const list = (maxItems: number, items: object) => ({ type: "array", minItems: 1, maxItems, items });

export const split = object({
  criterion: text(80),
  parts: list(4, object({ activity: center, amountCents: cents })),
});
export const expensePlan = object({
  amountCents: cents,
  category: text(80),
  treatment: {
    oneOf: [
      object({
        type: { type: "string", enum: ["cost"] },
        split,
      }),
      object({ type: { type: "string", enum: ["purchase", "investment"] } }),
    ],
  },
  installments: list(120, {
    ...object({ dueOn: day, amountCents: cents }),
    properties: {
      id: { type: "string", format: "uuid", maxLength: 36 },
      dueOn: day,
      amountCents: cents,
    },
  }),
});

// Com o teto por valor, 120 parcelas somam muito menos que o maior inteiro exato.
const total = (parts: { amountCents: number }[]) =>
  parts.reduce((sum, { amountCents }) => sum + amountCents, 0);

const partsOf = ({ treatment }: ExpensePlan) =>
  treatment.type === "cost" ? treatment.split.parts : [];

// O que o pedido já mostra errado sozinho, antes de olhar a chave e o registro.
export function assertSplit({ parts }: Schemas["Split"], amountCents: number) {
  if (total(parts) !== amountCents) throw invalidInput();
  if (new Set(parts.map((part) => part.activity)).size < parts.length) throw invalidInput();
}
export function assertAddsUp({ amountCents, installments, treatment }: ExpensePlan) {
  if (total(installments) !== amountCents) throw invalidInput();
  const ids = installments.flatMap(({ id }) => id?.toLowerCase() ?? []);
  if (new Set(ids).size < ids.length) throw invalidInput();
  if (treatment.type === "cost") assertSplit(treatment.split, amountCents);
}

// Gasto só vale com plano, e só gasto tem plano. Completar ou mudar o valor pede motivo.
export function assertPlanned(operation: Operation, plan?: ExpensePlan, reason?: string | null) {
  if (operation.kind !== "expense") {
    if (plan) throw new ApiError(422, "INVALID_STATE");
    return;
  }
  if (!plan || (plan.amountCents !== operation.amountCents && !reason)) {
    throw new ApiError(422, "INCOMPLETE_DATA");
  }
}

// Uma decisão de gasto por vez, sempre depois da trava dos registros: a segunda enxerga a primeira ao
// procurar repetido e ao somar.
export const lockExpenses = (client: PoolClient) =>
  client.query("SELECT pg_advisory_xact_lock(4120, 11)");

// Depois da decisão sobre o apontamento: grava o plano que passa a valer, ou retira o que deixou de valer.
export async function syncExpense(client: PoolClient, entryId: string, plan?: ExpensePlan) {
  if (!plan) {
    const mine = "(SELECT id FROM expenses WHERE entry_id = $1)";
    await client.query(`DELETE FROM allocations WHERE expense_id = ${mine}`, [entryId]);
    await client.query(`DELETE FROM installments WHERE expense_id = ${mine}`, [entryId]);
    await client.query("DELETE FROM expenses WHERE entry_id = $1", [entryId]);
    return;
  }
  const { amountCents, category, treatment, installments } = plan;
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO expenses (entry_id, amount_cents, category, treatment, criterion)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (entry_id) DO UPDATE SET version = expenses.version + 1,
       amount_cents = excluded.amount_cents, category = excluded.category,
       treatment = excluded.treatment, criterion = excluded.criterion
     RETURNING id`,
    [
      entryId,
      amountCents,
      category,
      treatment.type,
      treatment.type === "cost" ? treatment.split.criterion : null,
    ],
  );
  const id = rows[0]?.id;
  const parts = partsOf(plan);
  await client.query("DELETE FROM allocations WHERE expense_id = $1", [id]);
  await client.query(
    `INSERT INTO allocations (expense_id, activity, amount_cents)
     SELECT $1, * FROM unnest($2::text[], $3::bigint[])`,
    [id, parts.map((part) => part.activity), parts.map((part) => part.amountCents)],
  );
  // A parcela é a mesma pelo id, em qualquer posição. A que não veio sai, e a versão só sobe na que mudou.
  const dues = [
    id,
    installments.map((due) => due.id ?? null),
    installments.map((due) => due.dueOn),
    installments.map((due) => due.amountCents),
  ];
  await client.query(
    `DELETE FROM installments WHERE expense_id = $1
       AND id <> ALL (array_remove($2::uuid[], NULL))`,
    dues.slice(0, 2),
  );
  const listed = `unnest($2::uuid[], $3::date[], $4::bigint[]) WITH ORDINALITY
    AS due (id, due_on, amount_cents, position)`;
  await client.query(
    `UPDATE installments i SET position = due.position, due_on = due.due_on,
       amount_cents = due.amount_cents, version = i.version
         + ((i.due_on, i.amount_cents) <> (due.due_on, due.amount_cents))::integer
     FROM ${listed} WHERE i.expense_id = $1 AND i.id = due.id`,
    dues,
  );
  await client.query(
    `INSERT INTO installments (expense_id, due_on, amount_cents, position)
     SELECT $1, due_on, amount_cents, position FROM ${listed} WHERE id IS NULL`,
    dues,
  );
  // O id é da parcela que vale agora, e o histórico guarda só o que foi combinado.
  const agreed = installments.map(({ dueOn, amountCents }) => ({ dueOn, amountCents }));
  await client.query(
    `INSERT INTO expense_revisions (entry_id, version, plan)
     SELECT id, version, $2 FROM entries WHERE id = $1`,
    [entryId, { ...plan, installments: agreed }],
  );
  // Todo total é parte desta soma. Acima do maior inteiro exato, a resposta sairia arredondada.
  const { rowCount } = await client.query(
    "SELECT FROM expenses HAVING sum(amount_cents) > $1::bigint",
    [Number.MAX_SAFE_INTEGER],
  );
  if (rowCount) throw new ApiError(422, "INVALID_STATE");
}
