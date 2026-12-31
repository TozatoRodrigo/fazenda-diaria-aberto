import { afterEach, describe, expect, it, vi } from "vitest";
import type { Collection } from "./collections-api.js";
import { type Asked, ask, blank, readDraft } from "./comparison-draft.js";
import { type Estimate, gapBetween } from "./comparison-gap.js";
import { asOf, coffee, estimateA, noValues, offerB, quote } from "./comparison-testing.js";
import { tellMissing } from "./comparison-words.js";
import type { Base } from "./comparisons-api.js";
import { blank as blankLot, readDraft as readLotDraft } from "./lots-api.js";
import type { Offer, QuoteInput } from "./quotes-api.js";
import { parseRoute } from "./route.js";
import { simulated, tellQuantity } from "./simulated.js";
import { readSettled, settlementOf, tank } from "./simulated-milk.js";
import { id, open, reply, said, serve } from "./testing.js";
import { nameMonth } from "./time.js";

afterEach(() => vi.unstubAllGlobals());

const market = "Norte do ES";
/** Dos 520 L contados, a coleta de 8 de junho levou 500 L. Ficam 20 L. */
const lot = coffee(1, {
  label: "Tanque 1",
  definition: { product: "milk", unit: "litre" },
  opening: { day: "2026-06-01", quantity: "520", unit: "litre" },
  physical: "20",
  reserved: "0",
  free: "20",
  availableToSell: "20",
  market,
});
const collection: Collection = {
  id: id(901),
  version: 2,
  lotId: lot.id,
  day: asOf,
  collectedLitres: "500",
  acceptedLitres: "495",
  disputedLitres: "5",
  status: "disputed",
  saleId: null,
  originId: id(701),
};
const unanswered = {
  ...collection,
  version: 1,
  acceptedLitres: null,
  disputedLitres: null,
} as const;
const pending: Collection = { ...unanswered, status: "pending" };

const dairy = {
  source: "Telefone",
  market,
  quotedOn: asOf,
  validThrough: "2026-06-10",
  category: "Leite resfriado",
  conditions: "Coleta na fazenda",
  price: { product: "milk", unit: "litre", unitPriceCents: 250 },
} as const;
const reference: QuoteInput = { ...dairy, kind: "reference" };
/** R$ 2,50 por litro, com bônus de R$ 49,50 e desconto de R$ 25, para 10 de julho. */
const offer: Offer = {
  ...dairy,
  kind: "offer",
  buyerAlias: "Laticínio da serra",
  paymentSchedule: [{ dueOn: "2026-07-10", shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
  bonusCents: 4_950,
  bonusStatus: "extra",
  discounts: [{ label: "Desconto adicional", charge: { status: "extra", amountCents: 2_500 } }],
};
const base: Base = { lot, others: [], quotes: [quote(0, reference), quote(1, offer)], cut: false };
const chosen = { ...blank, first: id(701) };

const settled: Estimate = {
  ...estimateA,
  unit: "litre",
  pricedQuantity: "495",
  grossCents: 123_750,
  bonusCents: 4_950,
  freightCents: 0,
  commissionCents: 0,
  discountCents: 2_500,
  netCents: 126_200,
  expected: [{ dueOn: "2026-07-10", amountCents: 126_200 }],
  referenceMonth: "2026-06",
};
const answer = {
  subject: {
    product: "milk",
    source: "accepted",
    collectionId: collection.id,
    collectionVersion: 2,
  },
  reference: null,
  alternatives: [settled],
  computedAt: "2026-06-08T19:35:00.000Z",
  disputedLitres: "5",
};
/** A pergunta que a tela faria por esta coleta, só com a oferta. */
function askedOf(from: Collection): Asked {
  const read = readDraft({ ...chosen, reference: "" }, base, settlementOf(from), asOf);
  if ("wrong" in read) throw new Error(JSON.stringify(read.wrong));
  return read.asked;
}
const send = (from: Collection, body: unknown) => {
  const calls = serve(reply(200, body));
  return { calls, sent: ask(open().farm, settlementOf(from), askedOf(from)) };
};

describe("as duas bases do leite", () => {
  it("F19-CA1 • do tanque vão os litros que a pessoa escreveu, com a versão do lote", () => {
    expect(simulated.milk).toBe(tank);
    expect(tank.fits(lot)).toBe(true);
    expect(tank.given).toBeUndefined();
    expect(readDraft(chosen, base, tank, asOf)).toMatchObject({
      asked: { quantity: "20", lots: [lot] },
    });
    expect(tank.subject(lot, "20")).toEqual({
      product: "milk",
      source: "tank",
      lotId: lot.id,
      lotVersion: 2,
      litres: "20",
    });
    expect(tellQuantity(tank, "20", "litre")).toBe("20\u00a0L");
    for (const quantity of ["0", "", "-1"])
      expect(said(readDraft({ ...chosen, quantity }, base, tank, asOf))).toMatchObject({
        wrong: { quantity: expect.any(String) },
      });
  });

  it("F19-CA8 • do acerto vai só a coleta com a versão, sem litros nem o que está livre no tanque", async () => {
    const { calls, sent } = send(collection, answer);
    await expect(sent).resolves.toMatchObject({ quantity: "495", main: answer, subtotal: null });
    const body = JSON.parse(String(calls[0]?.init.body));
    expect(body).toEqual({ subject: answer.subject, offers: [{ offerId: id(701) }], asOf });
    expect(JSON.stringify(body)).not.toContain("litres");
  });

  it("F19-CA4 • o acerto não lê outros tanques, e a escolha dele não se mistura com a do tanque", async () => {
    const page = (items: unknown[]) =>
      reply(200, { items, nextCursor: null, asOf: "2026-06-08T19:30:00.000Z" });
    const calls = serve(page([collection]), reply(200, lot), page(base.quotes));
    await expect(readSettled(open().farm, collection.id)).resolves.toEqual({
      settled: { collection, base },
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/api/collections/search",
      `/api/lots/${lot.id}`,
      "/api/quotes/search",
    ]);
    expect(settlementOf(collection).given?.place).toBe(`#/coletas/${collection.id}/simular`);
    serve(page([]));
    await expect(readSettled(open().farm, id(999))).resolves.toEqual({ settled: null });
  });

  it("F19-CA1 e CA2 • cada conta tem o próprio endereço", () => {
    const simulation = { screen: "collections", collection: collection.id, simulate: true };
    expect(parseRoute(`#/coletas/${collection.id}/simular`)).toEqual(simulation);
    expect(parseRoute(`#/coletas/${collection.id}`)).toEqual({
      screen: "collections",
      collection: collection.id,
    });
    expect(parseRoute("#/coletas/1/simular")).not.toHaveProperty("simulate");
  });
});

describe("o aceite", () => {
  it("F19-CA3 • sem aceite a pergunta é feita, e nada do que foi retirado aparece como aceito", async () => {
    const place = settlementOf(pending);
    expect(askedOf(pending).quantity).toBe("");
    expect(tellQuantity(place, "", "litre")).toBe("litros ainda sem aceite");
    expect(JSON.stringify([place.given, place.subject(lot, "500")])).not.toContain("500");
    const blocked = {
      ...answer,
      subject: { ...answer.subject, collectionVersion: 1 },
      alternatives: [
        {
          ...settled,
          ...noValues,
          netCents: null,
          expected: [],
          status: "incomplete",
          missing: ["acceptance"],
        },
      ],
      disputedLitres: undefined,
    };
    await expect(send(pending, blocked).sent).resolves.toMatchObject({
      main: { alternatives: [{ grossCents: null, netCents: null, missing: ["acceptance"] }] },
    });
    expect(tellMissing("acceptance", lot, offer, asOf)).toBe(
      "Falta informar quantos litros o laticínio aceitou.",
    );
  });

  it("F19-CA3 e CA8 • se o aceite muda, a tela diz quanto é agora e que a conta não valeu", () => {
    const { given } = settlementOf({ ...collection, version: 3, acceptedLitres: "490" });
    expect(given?.now).toBe("Agora são 490\u00a0L aceitos.");
    expect(given?.changed("VERSION_CONFLICT")).toBe("O aceite desta coleta mudou");
    expect(given?.changed("INVALID_STATE")).toBe("A coleta ou um preço mudou");
    expect(settlementOf(pending).given?.changed("VERSION_CONFLICT")).toBe("Esta coleta mudou");
  });

  it("F19-CA2 • o mês é o da coleta, e resposta sem ele, ou com ele no tanque, não é desta conta", async () => {
    expect(nameMonth("2026-06")).toBe("junho de 2026");
    expect(nameMonth("2026-01")).toBe("janeiro de 2026");
    const { referenceMonth: _month, ...undated } = settled;
    const wrong = {
      "sem o mês": { alternatives: [undated] },
      "mês que não existe": { alternatives: [{ ...settled, referenceMonth: "2026-13" }] },
      "discussão sem número": { disputedLitres: "cinco" },
      "outra versão do aceite": { subject: { ...answer.subject, collectionVersion: 3 } },
      "sobre o tanque": { subject: tank.subject(lot, "495") },
    };
    for (const [name, part] of Object.entries(wrong))
      await expect(send(collection, { ...answer, ...part }).sent, name).rejects.toMatchObject({
        problem: "NO_ANSWER",
      });
    await expect(
      send(collection, { ...answer, disputedLitres: "0" }).sent,
      "diferença resolvida",
    ).resolves.toBeTruthy();

    const free = readDraft({ ...chosen, reference: "" }, base, tank, asOf) as { asked: Asked };
    const own = { ...answer, subject: tank.subject(lot, "20"), disputedLitres: undefined };
    serve(reply(200, { ...own, alternatives: [undated] }));
    await expect(ask(open().farm, tank, free.asked)).resolves.toBeTruthy();
    for (const part of [{ alternatives: [settled] }, { disputedLitres: "5" }]) {
      serve(reply(200, { ...own, alternatives: [undated], ...part }));
      await expect(ask(open().farm, tank, free.asked)).rejects.toMatchObject({
        problem: "NO_ANSWER",
      });
    }
  });

  it("F19-CA2 • nada aceito também tem conta, sem dividir a diferença por zero litros", () => {
    expect(askedOf({ ...collection, acceptedLitres: "0", disputedLitres: "500" }).quantity).toBe(
      "0",
    );
    const none = { ...settled, grossCents: 0, bonusCents: 0, discountCents: 0, netCents: 0 };
    const some = { ...none, bonusCents: 4_950, netCents: 4_950 };
    expect(gapBetween(some, none, "0")).toMatchObject({ cents: 4_950, perUnitCents: null });
  });
});

describe("da conta à venda", () => {
  it("F20-CA10 • o acerto diz em que dia a coleta saiu e a venda que ela já tem", () => {
    expect(settlementOf(collection).given).toMatchObject({
      day: asOf,
      sale: null,
    });
    expect(settlementOf({ ...collection, saleId: id(952) }).given?.sale).toBe(id(952));
  });
});

describe("a praça do tanque", () => {
  const typed = { ...blankLot, activity: "milk", label: "Tanque 1" } as const;
  const definition = { product: "milk", unit: "litre" };

  it("F19-CA1 • a praça informada vai no lote, e em branco não vira nada", () => {
    expect(readLotDraft({ ...typed, dairyMarket: ` ${market} ` }, asOf)).toEqual({
      input: { label: "Tanque 1", definition, market },
    });
    expect(readLotDraft(typed, asOf)).toEqual({ input: { label: "Tanque 1", definition } });
    expect(said(readLotDraft({ ...typed, dairyMarket: "x".repeat(81) }, asOf))).toMatchObject({
      wrong: { dairyMarket: expect.any(String) },
    });
  });

  it("F19-CA1 • preço de outra praça diz os dois lados", () => {
    const { market: _none, ...unplaced } = lot;
    expect(tellMissing("market", unplaced, { ...offerB, market }, asOf)).toBe(
      "A praça não é a mesma. No lote: não informada. No preço: Norte do ES.",
    );
  });
});
