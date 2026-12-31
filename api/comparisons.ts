import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { positiveHeads, weight } from "./cattle.js";
import { ApiError, invalidInput, versionConflict } from "./errors.js";
import { farmDay } from "./farm-day.js";
import { nameKey } from "./lots.js";
import { priceUnits, stateOn } from "./quotes.js";
import { availability, decimal, maximum, milli, positiveQuantity, type Stock } from "./stock.js";
import { day, version } from "./validation.js";

type Schemas = components["schemas"];
type Missing = Schemas["Missing"];
type Offer = Extract<Schemas["QuoteInput"], { kind: "offer" }>;
type Subject = Schemas["Subject"];
type Beef = Extract<Subject, { product: "beef" }>;
type Comparison = {
  subject: Subject;
  referenceId?: string;
  referenceYieldBps?: number;
  offers: Schemas["Candidate"][];
  asOf: string;
};
// O lote, a coleta que houver e uma cotação do pedido, lidos juntos. A versão é a do que se compara.
type Pair = Stock & {
  activity: Schemas["Activity"];
  version: number;
  quoteId: string;
  data: Schemas["QuoteInput"];
  sameMarket: boolean;
  sameQuality: boolean;
  sameCategory: boolean;
  acceptedLitres: string | null;
  disputedLitres: string | null;
  referenceMonth: string | null;
};
// Milésimos da unidade do preço, em fração exata: numerador e denominador.
type Fraction = [bigint, bigint];

// O formato sozinho aceita o prefixo "urn:uuid:".
const id = { type: "string", format: "uuid", maxLength: 36 };
const yieldBps = { type: "integer", minimum: 1, maximum: 10000 };
const only = (value: string) => ({ type: "string", enum: [value] });
const lotRead = { lotId: id, lotVersion: version };
const subjectOf = (fields: object, optional: object = {}) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(fields),
  properties: { ...fields, ...optional },
});
export const subject = {
  oneOf: [
    subjectOf({ product: only("coffee"), ...lotRead, bags: positiveQuantity }),
    subjectOf(
      { product: only("beef"), ...lotRead, heads: positiveHeads },
      { weight, weighedHeads: positiveHeads },
    ),
    subjectOf({
      product: only("milk"),
      source: only("tank"),
      ...lotRead,
      litres: positiveQuantity,
    }),
    subjectOf({
      product: only("milk"),
      source: only("accepted"),
      collectionId: id,
      collectionVersion: version,
    }),
  ],
};
export const candidate = {
  type: "object",
  additionalProperties: false,
  required: ["offerId"],
  properties: { offerId: id, yieldBps },
};
const comparison = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "offers", "asOf"],
  properties: {
    subject,
    referenceId: id,
    referenceYieldBps: yieldBps,
    offers: { type: "array", maxItems: 3, items: candidate },
    asOf: day,
  },
  anyOf: [
    { required: ["referenceId"] },
    { properties: { referenceYieldBps: false, offers: { minItems: 1 } } },
  ],
};

const invalidState = () => new ApiError(422, "INVALID_STATE");

// Uma instrução só: saldo, versão e cotações são do mesmo instante. Texto ausente não é igual a nada.
const pairs = `SELECT l.activity, coalesce(c.version, l.version) AS version, l.unit, l.physical, l.reserved,
    l.eligible_heads AS "eligibleHeads", q.id AS "quoteId", q.data,
    coalesce(${nameKey("l.market")} = ${nameKey("q.data->>'market'")}, false) AS "sameMarket",
    coalesce(${nameKey("l.quality")} = ${nameKey("q.data->>'quality'")}, false) AS "sameQuality",
    coalesce(${nameKey("l.category")} = ${nameKey("q.data->>'category'")}, false) AS "sameCategory",
    trim_scale(c.accepted_litres)::text AS "acceptedLitres",
    CASE c.status WHEN 'disputed' THEN trim_scale(c.collected_litres - c.accepted_litres)::text
      WHEN 'resolved' THEN '0' END AS "disputedLitres",
    to_char(c.day, 'YYYY-MM') AS "referenceMonth"
  FROM lots l LEFT JOIN collections c ON c.id = $3 AND c.active
    JOIN quotes q ON q.id = ANY ($2::uuid[])
  WHERE l.id = coalesce($1, c.lot_id)`;

// Fração exata ao centavo mais próximo, empate para longe de zero. Só recebe valor positivo ou zero.
const rounded = (numerator: bigint, denominator: bigint) =>
  (2n * numerator + denominator) / (2n * denominator);

// O contrato não leva número maior que o maior inteiro exato.
function cents(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw invalidState();
  return number;
}

// O que o esquema não alcança, por comparar um campo com outro.
export function assertCoherent({ subject, offers, referenceYieldBps }: Omit<Comparison, "asOf">) {
  if (new Set(offers.map(({ offerId }) => offerId.toLowerCase())).size < offers.length) {
    throw invalidInput();
  }
  const herd = subject.product === "beef" ? subject : undefined;
  const basis = herd?.weight?.basis;
  const yields = [referenceYieldBps, ...offers.map((offer) => offer.yieldBps)];
  if ((!herd || basis === "carcass") && yields.some((value) => value !== undefined)) {
    throw invalidInput();
  }
  if (herd?.weighedHeads === undefined) return;
  if (basis !== "total_live" && basis !== "carcass") throw invalidInput();
  if (herd.weighedHeads < herd.heads) throw invalidInput();
}

function incompatibilities(pair: Pair) {
  const { activity, unit, data } = pair;
  const units: string[] = unit === "head" ? priceUnits.beef : [unit];
  const found: Missing[] = [];
  if (data.price.product !== activity) found.push("product");
  if (!units.includes(data.price.unit)) found.push("unit");
  if (!pair.sameMarket) found.push("market");
  if (activity === "beef" && !pair.sameCategory) found.push("category");
  if (activity === "coffee" && !pair.sameQuality) found.push("quality");
  return found;
}

// A quantidade do gado na unidade do preço, ou o que falta para saber.
function herdQuantity(
  { heads, weight, weighedHeads = heads }: Beef,
  unit: Schemas["Unit"],
  yieldBps?: number,
): Fraction | Missing {
  // Preço de outro produto também para aqui: a conta dele não aparece.
  if (unit !== "kgLive" && unit !== "arroba") return [BigInt(heads) * 1000n, 1n];
  if (!weight) return "weight";
  const kg = milli(weight.kg);
  if (weight.basis === "carcass") {
    // Carcaça não diz o peso vivo e não se divide entre os animais.
    return unit === "kgLive" || weighedHeads > heads ? "weight" : [kg, 15n];
  }
  const live = kg * BigInt(heads);
  const herds = weight.basis === "total_live" ? BigInt(weighedHeads) : 1n;
  if (unit === "kgLive") return [live, herds];
  return yieldBps === undefined ? "yield" : [live * BigInt(yieldBps), herds * 10000n * 15n];
}

// O que o pedido quer do saldo. O leite aceito já saiu do tanque e não pede nada.
export function wantedOf(subject: Subject) {
  if (subject.product === "beef") return `${subject.heads}`;
  if (subject.product === "coffee") return subject.bags;
  return subject.source === "tank" ? subject.litres : null;
}

function quantityOf(subject: Subject, pair: Pair, yieldBps?: number): Fraction | Missing {
  if (subject.product === "beef") return herdQuantity(subject, pair.data.price.unit, yieldBps);
  const units = wantedOf(subject) ?? pair.acceptedLitres;
  return units === null ? "acceptance" : [milli(units), 1n];
}

// O que impede a conta, com a cotação incompatível à parte, e a quantidade que ela cobra.
function pricing(subject: Subject, pair: Pair, yieldBps?: number) {
  const blocked = incompatibilities(pair);
  const incompatible = blocked.length > 0;
  if (pair.physical === null) blocked.push("opening");
  if (pair.unit === "head" && pair.eligibleHeads === null) blocked.push("eligible");
  const found = quantityOf(subject, pair, yieldBps);
  if (typeof found === "string") blocked.push(found);
  const quantity: Fraction = typeof found === "string" ? [0n, 1n] : found;
  return { incompatible, blocked, quantity };
}

const grossOf = ({ data }: Pair, [value, per]: Fraction) =>
  rounded(BigInt(data.price.unitPriceCents) * value, 1000n * per);

function marketValue(
  pair: Pair,
  { incompatible, blocked, quantity }: ReturnType<typeof pricing>,
  asOf: string,
): Schemas["MarketValue"] {
  const missing = [...blocked];
  const state = stateOn(asOf, pair.data);
  let status: Schemas["MarketValue"]["status"] = "current";
  if (blocked.length > 0) status = "incomplete";
  if (state !== "valid") status = state;
  if (incompatible) status = "incompatible";
  if (state !== "valid") missing.push("validity");
  const grossCents = status === "current" ? cents(grossOf(pair, quantity)) : null;
  return { referenceId: pair.quoteId, grossCents, asOf, status, missing };
}

// A quantidade só se arredonda para mostrar, e o contrato limita o tamanho dela.
function shownQuantity([value, per]: Fraction) {
  const quantity = rounded(value, per);
  if (quantity > maximum) throw invalidState();
  return decimal(quantity);
}

// O peso é dos animais, e não de um preço: sai uma vez só, e só quando o pedido traz um rendimento só.
function estimatedCarcass({ subject, offers, referenceYieldBps }: Comparison) {
  const asked = [referenceYieldBps, ...offers.map((offer) => offer.yieldBps)];
  const [yieldBps, another] = new Set(asked.filter((value) => value !== undefined));
  if (subject.product !== "beef" || yieldBps === undefined || another !== undefined) return;
  const live = herdQuantity(subject, "kgLive");
  if (typeof live === "string") return;
  return shownQuantity([live[0] * BigInt(yieldBps), live[1] * 10000n]);
}

const charged = (charge: Schemas["Charge"]) => {
  if (charge.status === "unknown") return null;
  return charge.status === "extra" ? BigInt(charge.amountCents) : 0n;
};

// Cada parcela é a diferença entre dois acumulados arredondados: a soma dá sempre o líquido, e nenhuma
// se afasta mais de 1 centavo da sua parte. A que não chega a 1 centavo não aparece.
function installments(schedule: Offer["paymentSchedule"], net: bigint): Schemas["Due"][] {
  if (net <= 0n) return [];
  let share = 0n;
  let before = 0n;
  return schedule.flatMap(({ dueOn, shareBps }) => {
    share += BigInt(shareBps);
    const until = rounded(net * share, 10000n);
    const amountCents = cents(until - before);
    before = until;
    return amountCents > 0 ? [{ dueOn, amountCents }] : [];
  });
}

function estimate(
  pair: Pair,
  offer: Offer,
  { blocked, quantity }: ReturnType<typeof pricing>,
  asOf: string,
): Schemas["Estimate"] {
  const { price, commission, bonusCents, discounts, paymentSchedule } = offer;
  const gross = grossOf(pair, quantity);
  const bonus = bonusCents === null ? null : BigInt(bonusCents);
  const freight = charged(offer.freight);
  // Do bruto exato, para arredondar uma vez só.
  const rate = commission.status === "extra" ? BigInt(commission.rateBps) : 0n;
  const fee =
    commission.status === "unknown"
      ? null
      : rounded(BigInt(price.unitPriceCents) * quantity[0] * rate, 1000n * quantity[1] * 10000n);
  const discount = discounts
    .map(({ charge }) => charged(charge))
    .reduce((sum, value) => (sum === null || value === null ? null : sum + value), 0n);

  const missing = [...blocked];
  if (freight === null) missing.push("freight");
  if (fee === null) missing.push("commission");
  if (discount === null) missing.push("discount");
  if (bonus === null) missing.push("bonus");
  const complete = missing.length === 0;
  const valid = stateOn(asOf, offer) === "valid";
  if (!valid) missing.push("validity");

  const net = complete
    ? gross + (bonus ?? 0n) - (freight ?? 0n) - (fee ?? 0n) - (discount ?? 0n)
    : null;
  const shown = (value: bigint | null) =>
    blocked.length > 0 || value === null ? null : cents(value);
  return {
    offerId: pair.quoteId,
    status: complete ? (valid ? "estimate" : "hypothesis") : "incomplete",
    pricedQuantity: blocked.length > 0 ? null : shownQuantity(quantity),
    unit: price.unit,
    grossCents: shown(gross),
    bonusCents: shown(bonus),
    freightCents: shown(freight),
    commissionCents: shown(fee),
    discountCents: shown(discount),
    netCents: shown(net),
    expected: net === null ? [] : installments(paymentSchedule, net),
    missing,
    ...(pair.referenceMonth && { referenceMonth: pair.referenceMonth }),
  };
}

// Exige um pedido que já passou por "assertCoherent". A venda chama com o que ela travou.
export async function compare(
  client: Pool | PoolClient,
  body: Comparison,
): Promise<Schemas["ComparisonResult"]> {
  const { subject, referenceId, referenceYieldBps, offers, asOf } = body;
  const offerIds = offers.map(({ offerId }) => offerId);
  const [lotId, collectionId, read] =
    "collectionId" in subject
      ? [null, subject.collectionId, subject.collectionVersion]
      : [subject.lotId, null, subject.lotVersion];
  const quoteIds = referenceId ? [referenceId, ...offerIds] : offerIds;
  const { rows } = await client.query<Pair>(pairs, [lotId, quoteIds, collectionId]);
  const quoted = new Map(rows.map((pair) => [pair.quoteId, pair]));
  const find = (quoteId: string, kind: Schemas["QuoteInput"]["kind"], yieldBps?: number) => {
    const pair = quoted.get(quoteId.toLowerCase());
    if (pair?.activity !== subject.product || pair.data.kind !== kind) throw invalidState();
    if (yieldBps !== undefined && pair.data.price.unit !== "arroba") throw invalidState();
    return { pair, priced: pricing(subject, pair, yieldBps) };
  };
  const reference = referenceId ? find(referenceId, "reference", referenceYieldBps) : null;
  const candidates = offers.map(({ offerId, yieldBps }) => find(offerId, "offer", yieldBps));

  const [lot] = rows;
  if (lot?.version !== read) throw versionConflict();
  const now = new Date();
  const today = farmDay(now);
  const weighedOn = subject.product === "beef" ? subject.weight?.weighedOn : undefined;
  if (asOf > today || (weighedOn && weighedOn > today)) throw new ApiError(422, "FUTURE_DAY");
  const { availableToSell } = availability(lot);
  const wanted = wantedOf(subject);
  // Café ainda em kg colhido não tem sacas a comparar: segue com "unit" em missing.
  if (wanted !== null && lot.unit !== "kgHarvest" && availableToSell !== null) {
    if (milli(wanted) > milli(availableToSell)) throw new ApiError(422, "INSUFFICIENT_STOCK");
  }

  const estimatedCarcassKg = estimatedCarcass(body);
  const value = reference && marketValue(reference.pair, reference.priced, asOf);
  return {
    subject,
    reference: value,
    alternatives: candidates.flatMap(({ pair, priced }) =>
      pair.data.kind === "offer" ? [estimate(pair, pair.data, priced, asOf)] : [],
    ),
    computedAt: now.toISOString(),
    ...(lot.disputedLitres !== null && { disputedLitres: lot.disputedLitres }),
    ...(estimatedCarcassKg !== undefined && { estimatedCarcassKg }),
    ...(value && {
      coverage: { calculated: value.status === "current", excluded: value.missing },
    }),
  };
}

// Consulta: não grava nada e não pede chave.
export function registerComparisons(managers: FastifyInstance, pool: Pool) {
  managers.post<{ Body: Comparison }>(
    "/comparisons",
    { schema: { body: comparison } },
    async (request) => {
      assertCoherent(request.body);
      return compare(pool, request.body);
    },
  );
}
