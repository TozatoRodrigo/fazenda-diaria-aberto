import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { dayKey } from "../../web/time.js";
import { taking } from "./farm-collections.js";
import { query } from "./server.js";

type Schemas = components["schemas"];
type Offer = Extract<Schemas["QuoteInput"], { kind: "offer" }>;
export type Commit = Schemas["CommitSale"];

export const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;
/** Dia da fazenda, contado a partir de hoje. */
export const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Pede à API na sessão desta aba, cada vez com outra chave. Sem corpo, só consulta. */
export const ask = (page: Page, path: string, body?: object) =>
  page.evaluate(
    async ({ path, body }) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": crypto.randomUUID(),
      };
      const answer = await fetch(
        path,
        body && { method: "POST", headers, body: JSON.stringify(body) },
      );
      return { status: answer.status, body: await answer.json() };
    },
    { path, body },
  );
export async function keep(page: Page, path: string, body: object): Promise<string> {
  const answer = await ask(page, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.id;
}

export const addLot = (
  page: Page,
  market: string,
  definition: Schemas["LotDefinition"],
  quantity: string,
) =>
  keep(page, "/api/lots", {
    label: invent("Lote"),
    definition,
    opening: { day: dayAt(-7), quantity, unit: definition.unit },
    market,
  } satisfies Schemas["LotInput"]);
export const bags = { product: "coffee", unit: "bag60kg", quality: "Tipo A" } as const;
export const milk = { product: "milk", unit: "litre" } as const;

/** Uma oferta que vale hoje, com um pagamento daqui a dois dias e nada por fora. */
export const offerOf = (
  market: string,
  price: Offer["price"],
  more: Partial<Offer> = {},
): Offer => ({
  kind: "offer",
  source: "Telefone",
  buyerAlias: invent("Comprador"),
  market,
  quotedOn: dayAt(0),
  validThrough: dayAt(2),
  category: "Novilha",
  quality: "Tipo A",
  conditions: "Mesma qualidade",
  price,
  paymentSchedule: [{ dueOn: dayAt(2), shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
  ...more,
});
export const bag: Offer["price"] = { product: "coffee", unit: "bag60kg", unitPriceCents: 82_500 };
export const litre: Offer["price"] = { product: "milk", unit: "litre", unitPriceCents: 270 };

/** O que a venda devolve da simulação: o líquido inteiro no dia do pagamento. */
export const agreed = (cents: number) => ({
  day: dayAt(0),
  agreedNetCents: cents,
  expectedPayments: [{ dueOn: dayAt(2), amountCents: cents }],
});
export const twenty = (lotId: string, offerId: string, lotVersion = 1): Commit => ({
  subject: { product: "coffee", lotId, lotVersion, bags: "20" },
  candidate: { offerId },
  ...agreed(1_650_000),
});

/** O físico, o reservado e as vendas deste lote, com o que cada uma tem de situação. */
export const stored = async (lot: string) => {
  const [balance] = await query(
    `SELECT trim_scale(physical)::text AS physical, trim_scale(reserved)::text AS reserved,
       (SELECT count(*)::int FROM sales WHERE lot_id = $1) AS sales,
       (SELECT count(*)::int FROM sales WHERE lot_id = $1 AND ended_at IS NULL) AS open
     FROM lots WHERE id = $1`,
    [lot],
  );
  return balance;
};
/** 500 L que saíram de um tanque de 520 L, com 495 L aceitos pelo laticínio. */
export async function collected(page: Page, market: string) {
  const lot = await addLot(page, market, milk, "520");
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(-1), taking("milk_collection", "500", lot)],
  );
  if (!entry) throw new Error("O registro não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  const review = { expectedVersion: 1, decision: "approve" };
  expect((await ask(page, `/api/entries/${entry.id}/reviews`, review)).status).toBe(200);
  const [collection] = await query<{ id: string; version: number }>(
    "SELECT id, version FROM collections WHERE lot_id = $1",
    [lot],
  );
  if (!collection) throw new Error("A coleta não entrou no banco.");
  const { id, version } = collection;
  const acceptance = {
    expectedVersion: version,
    acceptedLitres: "495",
    decision: "resolve",
    reason: "mismatch",
  };
  expect((await ask(page, `/api/collections/${id}/acceptance`, acceptance)).status).toBe(200);
  return { lot, collection: { id, version: version + 1 } };
}
