import { afterEach, describe, expect, test, vi } from "vitest";
import { byArroba, byHead, herd } from "./comparison-cattle-testing.js";
import type { Priced, Shown } from "./comparison-draft.js";
import {
  asOf,
  coffee,
  estimateA,
  estimateB,
  incomplete,
  offerA,
  offerB,
  quote,
  reference,
} from "./comparison-testing.js";
import { createForms } from "./forms.js";
import { isReason, reasons } from "./review-api.js";
import { parseRoute } from "./route.js";
import {
  canCancel,
  cancelSale,
  choicesOf,
  commitSale,
  confirmPlace,
  endReasons,
  type Intent,
  isSale,
  isUnsure,
  pendingSale,
  quantityOf,
  readSale,
  searchSales,
  simulationPlace,
  sourceOf,
  tellEndReason,
  tellState,
  whyNot,
} from "./sales-api.js";
import { cancelled, cattleSale, coffeeSale, milkSale, tankSale } from "./sales-testing.js";
import { id, open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const priced = (order: number, data: typeof offerA) => quote(order, data) as Priced;
const shown = (more: Partial<Shown> = {}): Shown => {
  const subject = {
    product: "coffee",
    lotId: id(303),
    lotVersion: 2,
    bags: "80",
  } as const;
  const main = {
    subject,
    reference: null,
    alternatives: [estimateA, estimateB],
    computedAt: "2026-06-08T19:35:00.000Z",
  };
  return {
    asOf,
    quantity: "80",
    reference: null,
    offers: [
      { letter: "A", quote: priced(1, offerA) },
      { letter: "B", quote: priced(2, offerB) },
    ],
    lots: [coffee()],
    answers: [],
    main,
    subtotal: null,
    ...more,
  };
};
const origin = { name: "Conilon", back: `#/lotes/${id(303)}/simular` };
const receipt = { id: id(951), version: 1, receivedAt: "2026-06-08T19:35:00.000Z" };
const bodyOf = (call: { init: RequestInit } | undefined) => JSON.parse(String(call?.init.body));
const keyOf = (call: { init: RequestInit } | undefined) =>
  new Headers(call?.init.headers).get("Idempotency-Key");
const intentOf = (from = shown()): Intent => {
  const intent = choicesOf(from, origin, asOf)[1]?.intent;
  if (!intent) throw new Error("a oferta B devia poder virar venda");
  return intent;
};

describe("o pedido", () => {
  test("F20-CA8 • devolve as parcelas como a simulação trouxe, na mesma ordem e sem refazer centavo", () => {
    // A ordem é a da oferta, não a do calendário, e o resto do centavo já veio na última.
    const expected = [
      { dueOn: "2026-08-08", amountCents: 2_200_001 },
      { dueOn: "2026-06-10", amountCents: 2_199_999 },
      { dueOn: "2026-07-08", amountCents: 2_200_000 },
    ];
    const from = shown();
    const { body } = intentOf({
      ...from,
      main: { ...from.main, alternatives: [estimateA, { ...estimateB, expected }] },
    });
    expect(body).toEqual({
      subject: from.main.subject,
      candidate: { offerId: id(702) },
      agreedNetCents: 6_600_000,
      expectedPayments: expected,
    });
  });

  test("F20-CA1 • confirma com a chave, o dia escolhido e nada além do que o contrato pede", async () => {
    const calls = serve(reply(201, receipt));
    const { farm } = open();
    const { body } = intentOf();
    await expect(commitSale(farm, { ...body, day: asOf }, id(1))).resolves.toEqual(receipt);
    expect(calls.map(({ path }) => path)).toEqual(["/api/sales"]);
    expect(keyOf(calls[0])).toBe(id(1));
    expect(bodyOf(calls[0])).toEqual({ ...body, day: asOf });
  });

  test("F20-CA8 • no gado, o rendimento da conta vai só com a oferta por arroba", () => {
    const from = shown();
    const subject = { product: "beef", lotId: id(309), lotVersion: 4, heads: 12 } as const;
    const choices = choicesOf(
      {
        ...from,
        quantity: "12",
        yieldBps: 5200,
        offers: [
          { letter: "A", quote: byHead as Priced },
          { letter: "B", quote: byArroba as Priced },
        ],
        lots: [herd()],
        main: { ...from.main, subject },
      },
      origin,
      asOf,
    );
    expect(choices.map(({ intent }) => intent?.body.candidate)).toEqual([
      { offerId: byHead.id },
      { offerId: byArroba.id, yieldBps: 5200 },
    ]);
  });

  test("F20-CA6 • sem sinal ou sem permissão, sai um pedido só e nada fica para depois", async () => {
    const calls = serve(reply(403, { code: "FORBIDDEN", requestId: "pedido-ficticio" }));
    const { farm } = open();
    const sale = { ...intentOf().body, day: asOf };
    await expect(commitSale(farm, sale, id(1))).rejects.toMatchObject({ problem: "FORBIDDEN" });
    await expect(commitSale(farm, sale, id(1))).rejects.toMatchObject({ problem: "NO_ANSWER" });
    expect(calls).toHaveLength(2);
  });
});

describe("o que pode virar venda", () => {
  const valid = quote(2, offerB);
  test("F20-CA3 • a oferta que vale, com a conta completa e valor a receber, pode", () => {
    expect(whyNot(estimateB, valid, undefined, asOf)).toBeNull();
    expect(whyNot(estimateB, valid, "0", asOf)).toBeNull();
  });
  test.each([
    ["hipótese", { ...estimateB, status: "hypothesis" as const }, valid, /só uma hipótese/],
    ["conta incompleta", incomplete(["freight"]), valid, /Falta informação/],
    ["líquido zero", { ...estimateB, netCents: 0, expected: [] }, valid, /não sobra valor/],
    ["líquido negativo", { ...estimateB, netCents: -1, expected: [] }, valid, /não sobra valor/],
    ["oferta vencida", estimateB, quote(2, offerB, "expired"), /valia até/],
    ["oferta futura", estimateB, quote(2, offerB, "future"), /só vale a partir/],
    [
      "oferta sem validade",
      estimateB,
      quote(2, { ...offerB, validThrough: null }, "unverified"),
      /não diz até quando vale/,
    ],
  ])("F20-CA3 • %s não pode, e a tela diz por quê", (_name, estimate, offer, why) => {
    expect(whyNot(estimate, offer, undefined, asOf)).toMatch(why);
  });
  test("F20-CA3 • litros em discussão não viram venda", () => {
    expect(whyNot(estimateB, valid, "5", asOf)).toMatch(/^Há 5\s\S+ em discussão/);
  });
  test("F20-CA8 • a conta de um dia em que a oferta valia não serve depois que ela vence", () => {
    expect(whyNot(estimateB, valid, undefined, "2026-06-11")).toMatch(/valia até/);
  });
  test("F20-CA3 • só com o preço de referência não há o que confirmar", () => {
    const from = shown({ reference: quote(9, reference), offers: [] });
    expect(choicesOf({ ...from, main: { ...from.main, alternatives: [] } }, origin, asOf)).toEqual(
      [],
    );
  });
  test("F20-CA3 • cada oferta tem a sua resposta, e a recusada não leva pedido", () => {
    const from = shown();
    const [first, second] = choicesOf(
      { ...from, main: { ...from.main, alternatives: [incomplete(["freight"]), estimateB] } },
      origin,
      asOf,
    );
    expect(first).toMatchObject({ letter: "A", intent: null });
    expect(first?.refusal).toMatch(/Falta informação/);
    expect(second).toMatchObject({ letter: "B", refusal: null });
  });
});

describe("a confirmação que espera", () => {
  test("F20-CA2 • sem resposta, quem sai e volta manda o mesmo pedido com a mesma chave", () => {
    const forms = createForms();
    const first = pendingSale(forms, id(303));
    first.begin(intentOf());
    const key = first.start();
    first.settle(String(key), "NO_ANSWER");
    first.leave();
    const again = pendingSale(forms, id(303));
    expect(isUnsure(again.read())).toBe(true);
    expect(again.read().fields.intent).toEqual(intentOf());
    expect(again.start()).toBe(key);
  });
  test("F20-CA2 • o segundo toque não abre outro envio", () => {
    const held = pendingSale(createForms(), id(303));
    held.begin(intentOf());
    expect(held.start()).not.toBeNull();
    expect(held.start()).toBeNull();
  });
  test("F20-CA2 • quem sai com o pedido a caminho ainda o encontra", () => {
    const forms = createForms();
    const held = pendingSale(forms, id(303));
    held.begin(intentOf());
    const key = String(held.start());
    held.leave();
    expect(isUnsure(pendingSale(forms, id(303)).read())).toBe(true);
    held.settle(key, null);
    expect(isUnsure(held.read())).toBe(false);
  });
  test.each(["UNAVAILABLE", "RATE_LIMITED", "UNAUTHENTICATED"] as const)(
    "F20-CA2 • %s não diz se o envio anterior chegou, e ele continua em dúvida",
    (refusal) => {
      const held = pendingSale(createForms(), id(303));
      held.begin(intentOf());
      held.settle(String(held.start()), refusal);
      held.leave();
      expect(isUnsure(held.read())).toBe(true);
    },
  );
  test.each([
    "VERSION_CONFLICT",
    "INSUFFICIENT_STOCK",
    "INVALID_STATE",
    "EXPIRED_OFFER",
    "FORBIDDEN",
  ] as const)("F20-CA3 • recusada por %s, ela acaba quando a pessoa vai rever", (refusal) => {
    const forms = createForms();
    const held = pendingSale(forms, id(303));
    held.begin(intentOf());
    held.settle(String(held.start()), refusal);
    expect(isUnsure(held.read())).toBe(false);
    held.leave();
    expect(held.read().fields.intent).toBeNull();
    expect(forms.pending()).toBeNull();
  });
  test("F20-CA2 • a venda refeita depois da recusa começa com outra chave e sem dúvida", () => {
    const held = pendingSale(createForms(), id(303));
    held.begin(intentOf());
    const key = String(held.start());
    // A recusa chegou depois que a pessoa já tinha saído da tela.
    held.leave();
    held.settle(key, "VERSION_CONFLICT");
    held.begin(intentOf());
    expect(isUnsure(held.read())).toBe(false);
    expect(held.start()).not.toBe(key);
  });
  test("F20-CA2 • cada lote tem a sua, e o endereço dela abre a tela de confirmar", () => {
    const forms = createForms();
    pendingSale(forms, id(303)).begin(intentOf());
    expect(pendingSale(forms, id(304)).read().fields.intent).toBeNull();
    expect(forms.pending()).toBe(confirmPlace(id(303)));
    expect(parseRoute(confirmPlace(id(303)))).toEqual({
      screen: "sales",
      at: { task: "confirm", id: id(303) },
    });
  });
});

describe("a venda do leite já retirado", () => {
  const taken = {
    product: "milk",
    source: "accepted",
    collectionId: id(901),
    collectionVersion: 3,
  } as const;
  const source = `coleta/${id(901)}`;

  test("F20-CA10 • a coleta tem a própria confirmação, e o lote continua com a dele", () => {
    expect(sourceOf(taken)).toBe(source);
    expect(sourceOf(tankSale.subject)).toBe(id(301));
    expect(parseRoute(confirmPlace(source))).toEqual({
      screen: "sales",
      at: { task: "confirm", id: source },
    });
    expect(parseRoute("#/vendas/nova/coleta/qualquer")).toEqual({ screen: "home" });
    const forms = createForms();
    pendingSale(forms, source).begin(intentOf());
    expect(forms.pending()).toBe(confirmPlace(source));
    expect(pendingSale(forms, id(901)).read().fields.intent).toBeNull();
  });
  test("F20-CA10 • rever volta à conta de onde a venda saiu", () => {
    expect(simulationPlace(source)).toBe(`#/coletas/${id(901)}/simular`);
    expect(simulationPlace(id(301))).toBe(`#/lotes/${id(301)}/simular`);
  });
  test("F20-CA10 • o pedido leva só a coleta com a versão, e a tela guarda o tanque e o dia dela", () => {
    const from = shown();
    const [, second] = choicesOf(
      { ...from, main: { ...from.main, subject: taken, disputedLitres: "0" } },
      { name: "Tanque 1", back: simulationPlace(source), since: asOf },
      asOf,
    );
    expect(second?.intent).toMatchObject({
      name: "Tanque 1",
      since: asOf,
      body: { subject: taken },
    });
    expect(Object.keys(second?.intent?.body ?? {}).sort()).toEqual([
      "agreedNetCents",
      "candidate",
      "expectedPayments",
      "subject",
    ]);
  });
});

describe("a venda guardada", () => {
  test("F20-CA1 • abre com os termos do dia da confirmação", async () => {
    serve(reply(200, coffeeSale));
    const { farm } = open();
    await expect(readSale(farm, coffeeSale.id)).resolves.toEqual(coffeeSale);
    expect(quantityOf(coffeeSale.subject, coffeeSale.original)).toEqual({
      quantity: "20",
      unit: "bag60kg",
    });
    expect(tellState(coffeeSale)).toBe("Reservada");
  });
  test("F20-CA1 • a resposta com a venda de outro endereço não entra", async () => {
    serve(reply(200, milkSale));
    const { farm } = open();
    await expect(readSale(farm, coffeeSale.id)).rejects.toMatchObject({ problem: "NO_ANSWER" });
  });
  test.each([
    ["sem a oferta", { offer: undefined }],
    ["com a conta de outra oferta", { original: { ...coffeeSale.original, offerId: id(709) } }],
    ["com hipótese", { original: { ...coffeeSale.original, status: "hypothesis" } }],
    ["com oferta de outro produto", { offer: milkSale.offer }],
    ["com situação que não existe", { state: "sold" }],
    ["cancelada sem dizer por quem", { state: "cancelled" }],
    ["com reserva sem número", { reservedRemaining: null }],
  ])("F20-CA1 • %s, a resposta não vira venda na tela", (_name, more) => {
    expect(isSale({ ...coffeeSale, ...more })).toBe(false);
  });
  test("F20-CA4 • gado e leite do tanque se leem na unidade em que o lote é contado", () => {
    expect([cattleSale, tankSale].map(isSale)).toEqual([true, true]);
    expect(quantityOf(cattleSale.subject, cattleSale.original)).toEqual({
      quantity: "3",
      unit: "head",
    });
    expect(quantityOf(tankSale.subject, tankSale.original)).toEqual({
      quantity: "5",
      unit: "litre",
    });
  });
  test("F20-CA4 • no leite já retirado falta só o acerto", () => {
    expect(isSale(milkSale)).toBe(true);
    expect(tellState(milkSale)).toBe("Leite já retirado. Falta o acerto");
    expect(quantityOf(milkSale.subject, milkSale.original)).toEqual({
      quantity: "495",
      unit: "litre",
    });
  });
  test("F20-CA7 • a lista pede uma parte por vez e recusa a que repete o cursor", async () => {
    const calls = serve(
      reply(200, { items: [milkSale, coffeeSale], nextCursor: "b" }),
      reply(200, { items: [], nextCursor: "b" }),
    );
    const { farm } = open();
    await expect(searchSales(farm, 20)).resolves.toMatchObject({ nextCursor: "b" });
    await expect(searchSales(farm, 20, "b")).rejects.toMatchObject({ problem: "NO_ANSWER" });
    expect(bodyOf(calls[1])).toMatchObject({ limit: 20, cursor: "b" });
  });
});

describe("cancelar", () => {
  test("F20-CA5 • leva a versão que a pessoa viu e o motivo, e confere o recibo", async () => {
    const calls = serve(reply(200, { ...receipt, version: 2 }), reply(200, receipt));
    const { farm } = open();
    await expect(cancelSale(farm, coffeeSale, "buyer_withdrew", id(1))).resolves.toMatchObject({
      version: 2,
    });
    expect(calls[0]?.path).toBe(`/api/sales/${coffeeSale.id}/cancellations`);
    expect(keyOf(calls[0])).toBe(id(1));
    expect(bodyOf(calls[0])).toEqual({ expectedVersion: 1, reason: "buyer_withdrew" });
    // O recibo da mesma versão não diz que algo mudou.
    await expect(cancelSale(farm, coffeeSale, "other", id(2))).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
  });
  test("F20-CA5 • a desistência do comprador só existe no cancelamento", () => {
    expect(endReasons()[0]).toEqual(["buyer_withdrew", "O comprador desistiu"]);
    expect(tellEndReason("buyer_withdrew")).toBe("Motivo: o comprador desistiu.");
    expect(tellEndReason("other")).toMatch(/^Motivo: /);
    expect(reasons().map(([reason]) => reason)).not.toContain("buyer_withdrew");
    expect(isReason("buyer_withdrew")).toBe(false);
  });
  test("F20-CA5 • só se desfaz a reserva sem entrega e o leite retirado antes do acerto", () => {
    expect(canCancel(coffeeSale)).toBe(true);
    expect(canCancel(milkSale)).toBe(true);
    expect(canCancel({ ...coffeeSale, state: "part_delivered", delivered: "5" })).toBe(false);
    expect(canCancel({ ...coffeeSale, state: "delivered", delivered: "20" })).toBe(false);
    expect(canCancel({ ...milkSale, state: "settled" })).toBe(false);
    expect(canCancel(cancelled(coffeeSale, "20"))).toBe(false);
  });
  test("F20-CA5 • a cancelada continua com o combinado, quem desfez e por quê", () => {
    const sale = cancelled(coffeeSale, "20");
    expect(isSale(sale)).toBe(true);
    expect(tellState(sale)).toBe("Cancelada");
    expect(sale.original).toEqual(coffeeSale.original);
    expect(isSale({ ...sale, state: "reserved" })).toBe(false);
  });
});

test("F20-CA7 • cada endereço de Vendas abre a sua tela", () => {
  expect(parseRoute("#/vendas")).toEqual({ screen: "sales", at: { task: "list", id: null } });
  expect(parseRoute(`#/vendas/${id(951)}`)).toEqual({
    screen: "sales",
    at: { task: "read", id: id(951) },
  });
  expect(parseRoute("#/vendas/qualquer")).toEqual({ screen: "home" });
});
