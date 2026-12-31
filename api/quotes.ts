import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { components } from "../contrato/generated.js";
import { canonical, runCommand } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { ApiError, invalidInput } from "./errors.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import { type Access, accessOf } from "./sessions.js";
import {
  activity,
  day,
  idempotencyKey,
  instant,
  nullable,
  paging,
  type SearchBody,
  text,
  utcInstant,
} from "./validation.js";

type Schemas = components["schemas"];
type QuoteInput = Schemas["QuoteInput"];
type Offer = Extract<QuoteInput, { kind: "offer" }>;
type QuoteSearch = SearchBody & {
  from: string;
  to: string;
  product?: Schemas["Activity"];
  buyerAlias?: string;
};
type QuoteRow = { id: string; seq: string; data: QuoteInput; consulted_at: Date };

const object = (properties: Record<string, object>, ...optional: string[]) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties,
});
const oneOf = (...values: string[]) => ({ type: "string", enum: values });
const cents = (minimum: number) => ({ type: "integer", minimum, maximum: Number.MAX_SAFE_INTEGER });
const share = { type: "integer", minimum: 1, maximum: 10000 };

const charge = (extra: Record<string, object>) => ({
  oneOf: [
    object({ status: oneOf("included", "unknown", "none") }),
    object({ status: oneOf("extra"), ...extra }),
  ],
});
const amount = charge({ amountCents: cents(1) });

const common = {
  source: text(100),
  market: text(80),
  quotedOn: day,
  validThrough: nullable(day),
  category: text(80),
  // Toda unidade do contrato passa aqui. A que não serve ao produto é regra, não formato.
  price: object({
    product: activity,
    unit: oneOf("kgHarvest", "bag60kg", "head", "kgLive", "arroba", "litre"),
    unitPriceCents: cents(1),
  }),
  conditions: text(300),
  consultedAt: instant,
  quality: text(80),
};
const quoteInput = {
  oneOf: [
    object({ ...common, kind: oneOf("reference") }, "consultedAt", "quality"),
    object(
      {
        ...common,
        kind: oneOf("offer"),
        buyerAlias: text(60),
        paymentSchedule: {
          type: "array",
          items: object({ dueOn: day, shareBps: share }),
          minItems: 1,
          maxItems: 120,
        },
        freight: amount,
        commission: charge({ rateBps: share }),
        bonusCents: nullable(cents(0)),
        discounts: {
          type: "array",
          items: object({ label: text(80), charge: amount }),
          maxItems: 20,
        },
        bonusStatus: oneOf("included", "none", "extra", "unknown"),
      },
      "consultedAt",
      "quality",
      "bonusStatus",
    ),
  ],
};
const quoteSearch = object(
  { ...paging, from: day, to: day, product: activity, buyerAlias: text(60) },
  "cursor",
  "limit",
  "product",
  "buyerAlias",
);

// O apelido inteiro, sem distinguir maiúsculas, espaço nas pontas ou a forma de escrever o acento.
const buyerKey = (alias: string) => alias.trim().toLowerCase().normalize("NFC");

function bonusMatches({ bonusStatus, bonusCents }: Offer) {
  if (bonusStatus === undefined) return true;
  if (bonusStatus === "unknown") return bonusCents === null;
  if (bonusStatus === "extra") return bonusCents !== null && bonusCents > 0;
  return bonusCents === 0;
}

// O que o esquema não alcança, por comparar um campo com outro.
function assertCoherent(input: QuoteInput) {
  if (input.validThrough !== null && input.validThrough < input.quotedOn) throw invalidInput();
  if (input.kind === "reference") return;
  const total = input.paymentSchedule.reduce((sum, { shareBps }) => sum + shareBps, 0);
  if (total !== 10000 || !bonusMatches(input)) throw invalidInput();
  if (input.paymentSchedule.some(({ dueOn }) => dueOn < input.quotedOn)) throw invalidInput();
}

export const priceUnits: Record<Schemas["Activity"], string[]> = {
  coffee: ["bag60kg"],
  beef: ["head", "kgLive", "arroba"],
  milk: ["litre"],
};

function assertRules({ price, consultedAt }: QuoteInput) {
  if (!priceUnits[price.product].includes(price.unit)) throw new ApiError(422, "INCOMPATIBLE_UNIT");
  if (consultedAt && farmDay(new Date(consultedAt)) > farmDay(new Date())) {
    throw new ApiError(422, "FUTURE_DAY");
  }
}

function addQuote(pool: Pool, sign: Sign, access: Access, key: string, input: QuoteInput) {
  assertCoherent(input);
  const data = input.consultedAt ? { ...input, consultedAt: utcInstant(input.consultedAt) } : input;
  const fingerprint = sign("addQuote", canonical(data));
  const recordId = randomUUID();
  return runCommand(pool, access, { key, fingerprint, recordId, version: 1 }, async (client) => {
    assertRules(data);
    await client.query(
      `INSERT INTO quotes (id, quoted_on, consulted_at, product, buyer_key, data)
       VALUES ($1, $2, coalesce($3, now()), $4, $5, $6)`,
      [
        recordId,
        data.quotedOn,
        data.consultedAt,
        data.price.product,
        data.kind === "offer" ? buyerKey(data.buyerAlias) : null,
        data,
      ],
    );
  });
}

// Sem validade verificável, nunca é atual, nem quando a data ainda não chegou.
export function stateOn(
  today: string,
  { quotedOn, validThrough }: QuoteInput,
): Schemas["Quote"]["state"] {
  if (validThrough === null) return "unverified";
  if (quotedOn > today) return "future";
  return validThrough < today ? "expired" : "valid";
}

async function searchQuotes(
  pool: Pool,
  sign: Sign,
  access: Access,
  { cursor, limit = 20, from, to, product, buyerAlias }: QuoteSearch,
): Promise<Schemas["QuotePage"]> {
  if (from > to) throw invalidInput();
  const buyer = buyerAlias && buyerKey(buyerAlias);
  const page = cursorFor(sign, access, "searchQuotes", from, to, product ?? "", buyer ?? "");
  const [quotedOn, seq] = page.read(cursor);
  const asOf = new Date();
  const today = farmDay(asOf);
  // Uma linha a mais indica continuação.
  const { rows } = await pool.query<QuoteRow>(
    `SELECT id, seq, data, consulted_at FROM quotes
     WHERE quoted_on BETWEEN $1 AND $2
       AND ($3::text IS NULL OR product = $3)
       AND ($4::text IS NULL OR buyer_key = $4)
       AND ($5::date IS NULL OR (quoted_on, seq) < ($5::date, $6::bigint))
     ORDER BY quoted_on DESC, seq DESC LIMIT $7`,
    [from, to, product, buyer, quotedOn, seq, limit + 1],
  );
  const found = rows.slice(0, limit);
  const last = found.at(-1);
  return {
    items: found.map(({ id, data, consulted_at }) => ({
      id,
      data,
      state: stateOn(today, data),
      consultedAt: consulted_at.toISOString(),
    })),
    nextCursor: last && rows.length > limit ? page.write(last.data.quotedOn, last.seq) : null,
    asOf: asOf.toISOString(),
  };
}

export function registerQuotes(
  managers: FastifyInstance,
  { pool, sign }: { pool: Pool; sign: Sign },
) {
  managers.post<{ Body: QuoteInput }>(
    "/quotes",
    { schema: { body: quoteInput } },
    async (request, reply) => {
      const key = idempotencyKey(request.headers["idempotency-key"]);
      const { created, receipt } = await addQuote(pool, sign, accessOf(request), key, request.body);
      return reply.code(created ? 201 : 200).send(receipt);
    },
  );
  managers.post<{ Body: QuoteSearch }>(
    "/quotes/search",
    { schema: { body: quoteSearch } },
    (request) => searchQuotes(pool, sign, accessOf(request), request.body),
  );
}
