import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { ApiError, notFound, versionConflict } from "./errors.js";
import { lockExpenses } from "./expenses.js";
import { farmDay } from "./farm-day.js";
import { assertAddsUp, cents, dues, lockSale } from "./sales.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import { milli, quantity } from "./stock.js";
import { day, idempotencyKey, reason, uuid, version } from "./validation.js";

type Schemas = components["schemas"];
type Context = { pool: Pool; sign: Sign };
type Input = Schemas["Settlement"];
type Sale = NonNullable<Awaited<ReturnType<typeof lockSale>>>;
type Milk = { day: string; status: Schemas["Collection"]["status"]; accepted: string | null };

const settlement = {
  type: "object",
  additionalProperties: false,
  required: ["expectedVersion", "day", "amountCents", "installments"],
  properties: {
    expectedVersion: version,
    day,
    referenceMonth: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" },
    reason,
    acceptedLitres: quantity,
    amountCents: cents,
    bonusCents: { ...cents, minimum: 0 },
    deductionsCents: { ...cents, minimum: 0 },
    installments: dues,
  },
  dependencies: { referenceMonth: ["acceptedLitres"], acceptedLitres: ["referenceMonth"] },
};

const invalidState = () => new ApiError(422, "INVALID_STATE");
const incomplete = () => new ApiError(422, "INCOMPLETE_DATA");

// As coletas da venda: a do leite já aceito, ou as das retiradas que a venda do tanque entregou. Ficam
// travadas até o fim, e um aceite ao mesmo tempo espera.
async function lockMilk(client: PoolClient, { id, collectionId }: Sale) {
  const { rows } = await client.query<Milk>(
    `SELECT day::text AS day, status, accepted_litres AS accepted FROM collections
     WHERE id = $1 OR origin_id IN (SELECT entry_id FROM deliveries WHERE sale_id = $2)
     ORDER BY id FOR UPDATE`,
    [collectionId, id],
  );
  return rows;
}

// O mês é o de uma coleta da venda, e os litros são os aceitos em todas, somados aqui.
function assertMilk(collections: Milk[], { referenceMonth, acceptedLitres }: Input) {
  if (collections.some(({ status }) => status === "disputed")) throw invalidState();
  if (referenceMonth === undefined || acceptedLitres === undefined) throw incomplete();
  let total = 0n;
  for (const { accepted } of collections) {
    if (accepted === null) throw incomplete();
    total += milli(accepted);
  }
  if (total !== milli(acceptedLitres)) throw invalidState();
  if (!collections.some(({ day }) => day.startsWith(referenceMonth))) throw invalidState();
}

// O que saiu, já saiu: o acerto não mexe em lote, movimento, entrega nem coleta.
function settleSale(
  { pool, sign }: Context,
  access: Access,
  key: string,
  id: string,
  input: Input,
) {
  if (!uuid.test(id)) throw notFound();
  const { expectedVersion, day, amountCents, installments } = input;
  const command = {
    key,
    fingerprint: sign("settleSale", id, canonical(input)),
    recordId: id,
    // O recibo guarda a versão em 32 bits. Uma maior nunca é a atual, e a conferência a recusa.
    version: Math.min(expectedVersion + 1, 2 ** 31 - 1),
  };
  return runCommand(pool, access, command, async (client) => {
    const sale = await lockSale(client, id);
    if (!sale) throw notFound();
    if (sale.version !== expectedVersion) throw versionConflict();
    const cancelled = sale.ended && !sale.delivered;
    if (sale.settled || cancelled || sale.remaining !== "0") throw invalidState();
    const collections = await lockMilk(client, sale);
    if (sale.activity === "milk") assertMilk(collections, input);
    else if (input.referenceMonth !== undefined) throw invalidState();
    const before = [
      sale.day,
      sale.lastDelivery,
      ...collections.map((collection) => collection.day),
    ];
    if (before.some((last) => last !== null && day < last)) throw invalidState();
    if (amountCents !== sale.netCents && !input.reason) throw incomplete();
    if (day > farmDay(new Date())) throw new ApiError(422, "FUTURE_DAY");

    await lockExpenses(client);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO settlements (sale_id, sale_version, actor_id, day, amount_cents, reference_month,
         accepted_litres, reason, bonus_cents, deductions_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        id,
        expectedVersion,
        access.session.person.id,
        day,
        amountCents,
        input.referenceMonth,
        input.acceptedLitres,
        input.reason,
        input.bonusCents,
        input.deductionsCents,
      ],
    );
    await client.query(
      `INSERT INTO installments (settlement_id, due_on, amount_cents, position)
       SELECT $1, * FROM unnest($2::date[], $3::bigint[]) WITH ORDINALITY`,
      [
        rows[0]?.id,
        installments.map((due) => due.dueOn),
        installments.map((due) => due.amountCents),
      ],
    );
    await client.query("UPDATE sales SET version = version + 1 WHERE id = $1", [id]);
    // Todo total a receber é parte desta soma. Acima do maior inteiro exato, sairia arredondado.
    const { rowCount } = await client.query(
      "SELECT FROM settlements HAVING sum(amount_cents) > $1::bigint",
      [Number.MAX_SAFE_INTEGER],
    );
    if (rowCount) throw invalidState();
  });
}

export function registerSettlements(managers: FastifyInstance, context: Context) {
  managers.post<{ Params: { id: string }; Body: Input }>(
    "/sales/:id/settlements",
    { schema: { body: settlement } },
    async (request, reply) => {
      const { body } = request;
      assertAddsUp(body.amountCents, body.installments);
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { id } = request.params;
      const { created, receipt } = await settleSale(context, accessOf(request), key, id, body);
      return reply.code(created ? 201 : 200).send(receipt);
    },
  );
}
