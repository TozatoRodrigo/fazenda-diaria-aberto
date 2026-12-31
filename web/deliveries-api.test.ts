import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { connect, refusalOf, suspicionsOf } from "./api.js";
import type { Collection } from "./collections-api.js";
import {
  canClose,
  closeSale,
  createSteps,
  type DeliveryDraft,
  type DeliveryRecord,
  deliver,
  deliveryPages,
  exceeds,
  exitOf,
  factsOf,
  isDelivery,
  isUnsure,
  noDelivery,
  noLink,
  readDelivery,
  readLink,
  readOpenSales,
  readSources,
  type Source,
  searchDeliveries,
  whyNotLinked,
} from "./deliveries-api.js";
import { isEntry, type RecordEntry } from "./entries-api.js";
import { createForms } from "./forms.js";
import { measure } from "./numbers.js";
import { answerOf, isRevision, review } from "./review-api.js";
import { isSale, type Sale, tellEndReason } from "./sales-api.js";
import { cancelled, cattleSale, coffeeSale, milkSale, tankSale } from "./sales-testing.js";
import { id, open, reply, said, serve, session } from "./testing.js";

const today = "2026-06-10";
const manager = { ...session, role: "manager" } as const;
const manage = () =>
  connect(
    manager,
    new AbortController().signal,
    () => {},
    () => {},
  );
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T19:35:00Z`) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const receipt = { id: id(961), version: 1, receivedAt: "2026-06-10T19:35:00.000Z" };
const bodyOf = (call: { init: RequestInit } | undefined) => JSON.parse(String(call?.init.body));
const keyOf = (call: { init: RequestInit } | undefined) =>
  new Headers(call?.init.headers).get("Idempotency-Key");
const refusal = (code: string) => ({ code, requestId: "pedido-ficticio" });
const page = (items: object[], nextCursor: string | null = null) =>
  reply(200, { items, nextCursor });

/** 8 das 20 sacas já saíram. */
const partly: Sale = {
  ...coffeeSale,
  version: 2,
  state: "part_delivered",
  reservedRemaining: "12",
  delivered: "8",
};
const milk: Sale = {
  ...tankSale,
  subject: { product: "milk", source: "tank", lotId: id(301), lotVersion: 2, litres: "500" },
  original: { ...tankSale.original, pricedQuantity: "500" },
  reservedRemaining: "500",
};
const byHead: Sale = {
  ...cattleSale,
  offer: {
    ...cattleSale.offer,
    data: {
      ...cattleSale.offer.data,
      price: { product: "beef", unit: "head", unitPriceCents: 450_000 },
    },
  },
};

const first: DeliveryRecord = {
  id: id(961),
  day: "2026-06-09",
  quantity: "8",
  unit: "bag60kg",
  entryId: null,
  collectionId: null,
  carcassKg: null,
  acceptedLitres: null,
  reservedRemaining: "12",
  receivedAt: "2026-06-09T19:35:00.000Z",
};
const second: DeliveryRecord = {
  ...first,
  id: id(962),
  day: today,
  quantity: "12",
  reservedRemaining: "0",
  receivedAt: "2026-06-10T19:35:00.000Z",
};
const listed = (items: object[], nextCursor: string | null, saleVersion: number) =>
  reply(200, { items, nextCursor, saleVersion });

const collection = (order: number, part: Partial<Collection> = {}): Collection => ({
  id: id(900 + order),
  version: 1,
  lotId: id(301),
  day: today,
  collectedLitres: "500",
  acceptedLitres: null,
  disputedLitres: null,
  status: "pending",
  saleId: null,
  originId: id(700 + order),
  ...part,
});
const exit = (order: number, part: Partial<RecordEntry> = {}): RecordEntry => ({
  id: id(700 + order),
  version: 2,
  author: { id: id(3), alias: "Beto" },
  occurredAt: "2026-06-10T19:20:00.000Z",
  receivedAt: "2026-06-10T19:22:00.000Z",
  day: today,
  operation: { kind: "cattle_out", lotId: id(305), heads: 3, unit: "head" },
  state: "reviewed",
  reason: null,
  ...part,
});

const draft = (part: Partial<DeliveryDraft> = {}): DeliveryDraft => ({ ...noDelivery, ...part });
const wrongOf = (part: Partial<DeliveryDraft>, sale: Sale, asks = false) => {
  const read = readDelivery(draft(part), sale, asks, today);
  return "wrong" in read ? said(read.wrong) : null;
};

describe("o que a pessoa escreve na entrega", () => {
  test("F21-CA1 • 8 das 20 sacas em 9 de junho, com a versão que a pessoa viu e nada além", () => {
    expect(
      readDelivery(draft({ quantity: "8", day: "2026-06-09" }), coffeeSale, false, today),
    ).toEqual({
      body: { expectedVersion: 1, day: "2026-06-09", quantity: "8", unit: "bag60kg" },
    });
  });
  test("F21-CA1 • sem mudar o dia, a entrega é de hoje, e a vírgula vale nas sacas", () => {
    expect(readDelivery(draft({ quantity: "11,5" }), partly, false, today)).toEqual({
      body: { expectedVersion: 2, day: today, quantity: "11.5", unit: "bag60kg" },
    });
  });
  test("F21-CA2 • 3 cabeças por arroba levam os 702 kg, e as arrobas nunca entram na conta de cabeças", () => {
    expect(readDelivery(draft({ quantity: "3", kg: "702" }), cattleSale, false, today)).toEqual({
      body: { expectedVersion: 1, day: today, quantity: "3", unit: "head", carcassKg: "702" },
    });
    // A venda tem 24 arrobas. O que falta entregar são 3 cabeças.
    expect(wrongOf({ quantity: "24", kg: "702" }, cattleSale)?.quantity).toContain(
      measure("3", "head"),
    );
    expect(wrongOf({ quantity: "2,5", kg: "702" }, cattleSale)?.quantity).toMatch(
      /número inteiro de cabeças/,
    );
  });
  test("F21-CA2 • a carcaça só é obrigatória no preço por arroba, e a errada não segue", () => {
    expect(wrongOf({ quantity: "3" }, cattleSale)).toEqual({
      kg: expect.stringMatching(/preço desta venda é por arroba/),
    });
    expect(readDelivery(draft({ quantity: "3" }), byHead, false, today)).toEqual({
      body: { expectedVersion: 1, day: today, quantity: "3", unit: "head" },
    });
    expect(wrongOf({ quantity: "3", kg: "zero" }, byHead)).toEqual({
      kg: expect.stringMatching(/como 702/),
    });
  });
  test.each([
    ["vazia", "", /Escreva quanto saiu/],
    ["zero", "0", /maior que zero/],
    ["com texto", "8 sacas", /só o número/],
    ["acima do que falta", "12,001", /não pode passar disso/],
  ])("F21-CA4 • a quantidade %s não vira pedido", (_name, quantity, why) => {
    expect(wrongOf({ quantity }, partly)?.quantity).toMatch(why);
  });
  test.each([
    ["antes da venda", "2026-06-07", /A venda é de 8 de junho/],
    ["que não chegou", "2026-06-11", /ainda não chegou/],
    ["pela metade", "", /Escolha o dia da entrega/],
  ])("F21-CA4 • o dia %s não vira pedido", (_name, day, why) => {
    expect(wrongOf({ quantity: "8", day }, coffeeSale)?.day).toMatch(why);
  });
  test("F21-CA4 • a comparação com o que falta não perde a terceira casa", () => {
    expect(exceeds("12.001", "12")).toBe(true);
    expect(exceeds("12", "12.000")).toBe(false);
    expect(exceeds("9", "12")).toBe(false);
  });
});

describe("a saída que já foi conferida", () => {
  const taken: Source = {
    entryId: id(701),
    day: "2026-06-09",
    quantity: "500",
    accepted: "495",
    name: () => "500 L",
  };
  test("F21-CA3 • a coleta dá a quantidade e o dia, e o aceite que ela já tem não se repete", () => {
    expect(readDelivery(draft({ source: taken, accepted: "1" }), milk, true, today)).toEqual({
      body: {
        expectedVersion: 1,
        day: "2026-06-09",
        quantity: "500",
        unit: "litre",
        entryId: id(701),
      },
    });
  });
  test("F21-CA3 • sem resposta do laticínio, o aceite pode ir junto ou esperar", () => {
    const source = { ...taken, accepted: null };
    expect(readDelivery(draft({ source, accepted: "495" }), milk, true, today)).toMatchObject({
      body: { quantity: "500", acceptedLitres: "495" },
    });
    const waits = readDelivery(draft({ source }), milk, true, today);
    expect("body" in waits && Object.keys(waits.body)).not.toContain("acceptedLitres");
    expect(wrongOf({ source, accepted: "501" }, milk, true)?.accepted).toMatch(/não passa do que/);
  });
  test("F21-CA3 • leite sem coleta escolhida não se entrega", () => {
    expect(wrongOf({ quantity: "500" }, milk, true)).toMatchObject({
      source: "Escolha a coleta.",
    });
  });
  test("F21-CA8 • o gado que já saiu vai com o registro dele, para não sair duas vezes", () => {
    const source = { ...taken, quantity: "3", accepted: null };
    expect(readDelivery(draft({ source, kg: "702" }), cattleSale, true, today)).toEqual({
      body: {
        expectedVersion: 1,
        day: "2026-06-09",
        quantity: "3",
        unit: "head",
        entryId: id(701),
        carcassKg: "702",
      },
    });
    expect(wrongOf({ quantity: "3", kg: "702" }, cattleSale, true)?.source).toMatch(/já saiu/);
    expect(
      readDelivery(draft({ source: "none", quantity: "3", kg: "702" }), cattleSale, true, today),
    ).toMatchObject({ body: { day: today, quantity: "3" } });
    expect(
      wrongOf({ source: { ...source, quantity: "4" }, kg: "702" }, cattleSale, true)?.source,
    ).toMatch(/Ela não cabe nesta venda/);
  });
  test("F21-CA3 • só as coletas livres deste tanque, do dia da venda em diante, aparecem", async () => {
    const calls = serve(
      page(
        [
          collection(1, { acceptedLitres: "495", disputedLitres: "5", status: "disputed" }),
          collection(2, { saleId: id(955) }),
          collection(3, { lotId: id(302) }),
        ],
        "parte 2",
      ),
      page([collection(4, { day: "2026-06-07" }), collection(5)]),
    );
    const { farm } = open();
    const found = await readSources(farm, milk, "");
    expect(found.map(({ entryId, accepted }) => [entryId, accepted])).toEqual([
      [id(701), "495"],
      [id(705), null],
    ]);
    expect(found[0]?.name()).toBe(
      `${measure("500", "litre")}, coleta de 10 de junho, ${measure("495", "litre")} aceitos`,
    );
    expect(calls.map(({ path }) => path)).toEqual([
      "/api/collections/search",
      "/api/collections/search",
    ]);
    expect(bodyOf(calls[1])).toMatchObject({
      from: "2026-06-08",
      lotId: id(301),
      cursor: "parte 2",
    });
  });
  test("F21-CA8 • das saídas conferidas do dia, só as deste lote aparecem, com quem anotou", async () => {
    const calls = serve(
      page([
        exit(1),
        exit(2, { operation: { kind: "cattle_out", lotId: id(306), heads: 2, unit: "head" } }),
        exit(3, { operation: { kind: "cattle_in", lotId: id(305), heads: 3, unit: "head" } }),
      ]),
    );
    const found = await readSources(manage(), cattleSale, today);
    expect(found).toEqual([
      expect.objectContaining({ entryId: id(701), quantity: "3", day: today }),
    ]);
    expect(found[0]?.name()).toBe(`Já saiu: ${measure("3", "head")}, por Beto, às 16h20`);
    expect(bodyOf(calls[0])).toMatchObject({ day: today, state: "reviewed" });
  });
  test("F21-CA8 • café, leite já retirado e dia que não serve não fazem busca nenhuma", async () => {
    const calls = serve();
    const { farm } = open();
    await expect(readSources(farm, coffeeSale, today)).resolves.toEqual([]);
    await expect(readSources(farm, milkSale, "")).resolves.toEqual([]);
    await expect(readSources(farm, cattleSale, "2026-06-07")).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("a saída que ainda espera conferência", () => {
  test("F21-CA2 • só a saída de gado e a coleta podem ser de uma venda", () => {
    expect(exitOf(exit(1))).toEqual({ lot: id(305), quantity: "3" });
    expect(
      exitOf({
        operation: { kind: "milk_collection", lotId: id(301), quantity: "500", unit: "litre" },
      }),
    ).toEqual({ lot: id(301), quantity: "500" });
    expect(
      exitOf({ operation: { kind: "cattle_in", lotId: id(305), heads: 3, unit: "head" } }),
    ).toBeNull();
    // Sem saber quantas cabeças foram, não há entrega para conferir.
    expect(
      exitOf({ operation: { kind: "cattle_out", lotId: id(305), heads: null, unit: "head" } }),
    ).toBeNull();
  });
  test("F21-CA2 • a aprovação leva a venda, a versão dela e o peso. Dia e cabeças são os do registro", () => {
    expect(readLink({ kg: "702", accepted: "" }, cattleSale, "3")).toEqual({
      body: { saleId: cattleSale.id, expectedSaleVersion: 1, carcassKg: "702" },
    });
    expect(said(readLink({ kg: "", accepted: "" }, cattleSale, "3"))).toEqual({
      wrong: { kg: expect.stringMatching(/por arroba/) },
    });
  });
  test("F21-CA3 • na coleta, o aceite pode ir junto, até o que saiu do tanque", () => {
    expect(readLink({ kg: "", accepted: "495" }, milk, "500")).toEqual({
      body: { saleId: milk.id, expectedSaleVersion: 1, acceptedLitres: "495" },
    });
    expect(readLink({ kg: "", accepted: "" }, milk, "500")).toEqual({
      body: { saleId: milk.id, expectedSaleVersion: 1 },
    });
    expect(readLink({ kg: "", accepted: "501" }, milk, "500")).toHaveProperty("wrong.accepted");
  });
  test("F21-CA4 • a saída maior que o resto ou de antes da venda não se liga, e a tela diz por quê", () => {
    expect(whyNotLinked(cattleSale, { day: today, quantity: "3" })).toBeNull();
    expect(whyNotLinked(cattleSale, { day: today, quantity: "4" })).toMatch(/não cabe nesta venda/);
    expect(whyNotLinked(cattleSale, { day: "2026-06-07", quantity: "3" })).toMatch(
      /antes da venda/,
    );
  });
  test("F21-CA4 • das vendas do lote, só as que ainda esperam entrega aparecem", async () => {
    const calls = serve(
      page([cattleSale, { ...cancelled(cattleSale, "3"), id: id(955) }], "parte 2"),
      page([
        { ...cattleSale, id: id(956), reservedRemaining: "0", delivered: "3", state: "delivered" },
      ]),
    );
    const { farm } = open();
    await expect(readOpenSales(farm, id(305))).resolves.toEqual([cattleSale]);
    expect(bodyOf(calls[0])).toMatchObject({ lotId: id(305), limit: 50 });
    expect(bodyOf(calls[1])).toMatchObject({ cursor: "parte 2" });
  });
});

describe("o pedido", () => {
  test("F21-CA1 • grava com a chave e aceita o recibo, que é da entrega e não da venda", async () => {
    const calls = serve(reply(201, receipt));
    const { farm } = open();
    const body = { expectedVersion: 1, day: today, quantity: "8", unit: "bag60kg" } as const;
    await expect(deliver(farm, coffeeSale.id, body, id(1))).resolves.toEqual(receipt);
    expect(calls[0]?.path).toBe(`/api/sales/${coffeeSale.id}/deliveries`);
    expect(keyOf(calls[0])).toBe(id(1));
    expect(bodyOf(calls[0])).toEqual(body);
  });
  test("F21-CA9 • sem sinal ou sem permissão, sai um pedido só e nada fica para depois", async () => {
    const calls = serve(reply(403, refusal("FORBIDDEN")));
    const { farm } = open();
    const body = { expectedVersion: 1, day: today, quantity: "8", unit: "bag60kg" } as const;
    await expect(deliver(farm, coffeeSale.id, body, id(1))).rejects.toMatchObject({
      problem: "FORBIDDEN",
    });
    await expect(deliver(farm, coffeeSale.id, body, id(1))).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
    expect(calls).toHaveLength(2);
  });
  test("F21-CA12 • encerrar leva só a versão vista e o motivo, e confere o recibo da venda", async () => {
    const closed = { id: partly.id, version: 3, receivedAt: receipt.receivedAt };
    const calls = serve(reply(200, closed), reply(200, { ...closed, version: 2 }));
    const { farm } = open();
    await expect(closeSale(farm, partly, "buyer_withdrew", id(1))).resolves.toEqual(closed);
    expect(calls[0]?.path).toBe(`/api/sales/${partly.id}/closures`);
    expect(keyOf(calls[0])).toBe(id(1));
    expect(bodyOf(calls[0])).toEqual({ expectedVersion: 2, reason: "buyer_withdrew" });
    // O recibo da mesma versão não diz que algo mudou.
    await expect(closeSale(farm, partly, "other", id(2))).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
  });
});

describe("a entrega que espera", () => {
  const body = { expectedVersion: 1, day: today, quantity: "8", unit: "bag60kg" } as const;
  const place = `#/vendas/${coffeeSale.id}`;
  const steps = (forms = createForms()) => createSteps(forms, place, noDelivery);

  test("F21-CA4 • sem resposta, quem sai e volta manda o mesmo pedido com a mesma chave", () => {
    const forms = createForms();
    const held = steps(forms);
    held.edit({ quantity: "8", body });
    const key = held.start();
    held.settle(String(key), "NO_ANSWER");
    held.leave();
    const again = steps(forms);
    expect(isUnsure(again.read())).toBe(true);
    expect(again.read().fields.body).toBe(body);
    expect(again.start()).toBe(key);
  });
  test("F21-CA4 • o segundo toque não abre outro envio, e corrigir espera a resposta", () => {
    const held = steps();
    held.edit({ quantity: "8", body });
    expect(held.start()).not.toBeNull();
    expect(held.start()).toBeNull();
    held.edit({ quantity: "9" });
    held.drop();
    held.leave();
    expect(held.read()).toMatchObject({ busy: true, fields: { quantity: "8", body } });
  });
  test("F21-CA4 • voltar da conferência não grava e mantém o que foi escrito", () => {
    const held = steps();
    held.edit({ quantity: "8", day: "2026-06-09", body });
    held.edit();
    expect(held.read()).toMatchObject({
      key: "",
      fields: { quantity: "8", day: "2026-06-09", body: null },
    });
  });
  test.each(["VERSION_CONFLICT", "INVALID_STATE", "FORBIDDEN"] as const)(
    "F21-CA4 • recusada por %s, o escrito fica e a próxima tentativa tem outra chave",
    (code) => {
      const held = steps();
      held.edit({ quantity: "8", body });
      const key = String(held.start());
      held.settle(key, code);
      expect(isUnsure(held.read())).toBe(false);
      held.edit();
      expect(held.read()).toMatchObject({ refusal: null, fields: { quantity: "8", body: null } });
      expect(held.start()).not.toBe(key);
    },
  );
  test("F21-CA4 • fechar apaga o que foi escrito, e a saída anotada tem o lugar dela", () => {
    const forms = createForms();
    const held = steps(forms);
    held.edit({ quantity: "8" });
    expect(forms.pending()).toBe(place);
    const link = createSteps(forms, `#/pendencias/${id(701)}`, noLink);
    link.edit({ sale: cattleSale.id });
    held.drop();
    expect(held.read().fields).toBe(noDelivery);
    expect(forms.pending()).toBe(`#/pendencias/${id(701)}`);
    link.drop();
    expect(forms.pending()).toBeNull();
  });
});

describe("o que já saiu", () => {
  test("F21-CA7 • uma parte por vez, da mais nova para a primeira, com o restante de cada data", async () => {
    const calls = serve(listed([second], "b", 3), listed([first], null, 3));
    const { farm } = open();
    await expect(searchDeliveries(farm, coffeeSale.id, 1)).resolves.toEqual({
      items: [second],
      nextCursor: "b",
      saleVersion: 3,
    });
    await expect(searchDeliveries(farm, coffeeSale.id, 1, "b")).resolves.toMatchObject({
      items: [first],
      nextCursor: null,
    });
    expect(calls.map(bodyOf)).toEqual([{ limit: 1 }, { limit: 1, cursor: "b" }]);
  });
  test("F21-CA7 • a venda que muda entre as partes avisa e não mistura as listas", async () => {
    serve(listed([second], "b", 3), listed([first], null, 4));
    const { farm } = open();
    const opened = vi.fn();
    const moved = vi.fn();
    const pages = deliveryPages(farm, coffeeSale.id, { opened, moved });
    await pages.load();
    expect(opened).toHaveBeenCalledWith(3);
    await pages.loadMore();
    expect(moved).toHaveBeenCalledTimes(1);
    expect(pages.read()).toMatchObject({ items: [second] });
  });
  test("F21-CA7 • a posição que o servidor recusa também faz a lista recomeçar", async () => {
    serve(listed([second], "b", 3), reply(409, refusal("VERSION_CONFLICT")));
    const { farm } = open();
    const moved = vi.fn();
    const pages = deliveryPages(farm, coffeeSale.id, { opened: () => {}, moved });
    await pages.load();
    await pages.loadMore();
    expect(moved).toHaveBeenCalledTimes(1);
  });
  test("F21-CA11 • sem permissão, nada da lista fica", async () => {
    serve(reply(403, refusal("FORBIDDEN")));
    const { farm } = open();
    const pages = deliveryPages(farm, coffeeSale.id, { opened: () => {}, moved: () => {} });
    await pages.load();
    expect(pages.read()).toMatchObject({ state: "failed", problem: "FORBIDDEN" });
  });
  test.each([
    ["sem o restante", { reservedRemaining: null }],
    ["de zero", { quantity: "0" }],
    ["em arrobas", { unit: "arroba" }],
    ["de café com carcaça", { carcassKg: "702" }],
    ["de café com aceite", { acceptedLitres: "495" }],
    ["sem dizer se há registro", { entryId: undefined }],
  ])("F21-CA7 • a entrega %s não chega à tela", (_name, more) => {
    expect(isDelivery(first)).toBe(true);
    expect(isDelivery({ ...first, ...more })).toBe(false);
  });
  test("F21-CA8 • gado com carcaça e leite com aceite zero são entregas inteiras", () => {
    expect(isDelivery({ ...first, unit: "head", quantity: "3", carcassKg: "702" })).toBe(true);
    expect(isDelivery({ ...first, unit: "litre", quantity: "500", acceptedLitres: "0" })).toBe(
      true,
    );
  });
});

describe("encerrar o restante", () => {
  const closed: Sale = {
    ...partly,
    version: 4,
    state: "delivered",
    reservedRemaining: "0",
    delivered: "18",
    ended: {
      kind: "closure",
      quantity: "2",
      reason: "buyer_withdrew",
      actor: { id: id(2), alias: "Gestão" },
      at: "2026-06-10T19:40:00.000Z",
    },
  };
  test("F21-CA10 • só a venda com entrega e com resto se encerra", () => {
    expect(canClose(coffeeSale)).toBe(false);
    expect(canClose(partly)).toBe(true);
    expect(canClose({ ...partly, reservedRemaining: "0", delivered: "20" })).toBe(false);
    expect(canClose(milkSale)).toBe(false);
  });
  test("F21-CA10 • café, gado e leite do tanque se encerram do mesmo jeito", () => {
    for (const sale of [coffeeSale, cattleSale, tankSale])
      expect(canClose({ ...sale, delivered: "1", state: "part_delivered" })).toBe(true);
  });
  test("F21-CA14 • encerrada ou cancelada não se encerra de novo", () => {
    expect(isSale(closed)).toBe(true);
    expect(canClose(closed)).toBe(false);
    expect(canClose(cancelled(coffeeSale, "20"))).toBe(false);
  });
  test("F21-CA12 • a desistência do comprador vale também para o resto", () => {
    expect(tellEndReason("buyer_withdrew")).toBe("Motivo: o comprador desistiu.");
  });
});

describe("o que se confere antes", () => {
  const body = { day: today, quantity: "3", unit: "head", carcassKg: "702" } as const;
  test("F21-CA2 • quantidade, dia, carcaça e quanto falta, cada número com a unidade", () => {
    expect(factsOf(body, null, "3")).toEqual([
      ["Quantidade", measure("3", "head")],
      ["Dia da entrega", "10 de junho"],
      ["Peso de carcaça", measure("702", "kgHarvest")],
      ["Falta entregar agora", measure("3", "head")],
    ]);
  });
  test("F21-CA3 • sem resposta do laticínio a tela diz isso, e nunca zero", () => {
    const litres = { day: today, quantity: "500", unit: "litre" } as const;
    expect(factsOf(litres, null, "500")).toContainEqual([
      "Aceito pelo laticínio",
      "ainda sem resposta",
    ]);
    expect(factsOf(litres, "0", "500")).toContainEqual([
      "Aceito pelo laticínio",
      measure("0", "litre"),
    ]);
  });
  test("F21-CA2 • a carcaça que não foi pesada aparece como não informada", () => {
    expect(factsOf({ day: today, quantity: "3", unit: "head" }, null, "3")).toContainEqual([
      "Peso de carcaça",
      "não informado",
    ]);
  });
});

describe("F21-CA15 • uma saída de gado, uma baixa", () => {
  const suspectedEntries = [
    { id: id(701), state: "pending" },
    { id: id(702), state: "reviewed" },
  ] as const;
  const delivered = { id: id(961), saleId: cattleSale.id, receivedAt: first.receivedAt };
  const suspectedDeliveries = [delivered, { ...delivered, id: id(962) }];
  const suspect = (data: object) => reply(422, { code: "DUPLICATE_SUSPECTED", ...data });
  const entry = exit(1, { state: "pending", author: session.person });
  const body = {
    unit: "head",
    expectedVersion: 1,
    quantity: "3",
    day: today,
    carcassKg: "702",
  } as const;
  const send = (farm = manage()) => deliver(farm, cattleSale.id, body, id(801));
  const approve = (farm = manage()) => review(farm, entry, { decision: "approve" }, id(802));

  test("a entrega recusada mostra apenas saídas válidas, a conferência apenas entregas", async () => {
    serve(
      suspect({ suspectedEntries }),
      suspect({ suspectedDeliveries }),
      suspect({ suspectedDeliveries }),
      suspect({ suspectedEntries }),
      suspect({ suspectedEntries, suspectedDeliveries }),
      suspect({ suspectedEntries: [suspectedEntries[1], { id: id(704), state: "returned" }] }),
      suspect({ suspectedDeliveries: [delivered, delivered] }),
      suspect({ suspectedDeliveries: [{ ...delivered, receivedAt: "sem hora" }] }),
    );
    expect(await send().catch(suspicionsOf)).toEqual({ suspectedEntries });
    expect(await approve().catch(suspicionsOf)).toEqual({ suspectedDeliveries });
    for (const ask of [send, approve, send, send, approve, approve])
      expect(await ask().catch(refusalOf)).toBe("REFUSED");
  });

  test("recusa não guarda a escolha anterior, mas uma resposta perdida preserva a mesma entrega", () => {
    const draft = createSteps(createForms(), "#/vendas/bois", noDelivery);
    draft.edit({ body });
    const rejected = draft.start() ?? "";
    draft.settle(rejected, "DUPLICATE_SUSPECTED", { suspectedEntries: [...suspectedEntries] });
    expect(draft.read().suspicions).toEqual({ suspectedEntries });
    const linked = { ...body, entryId: suspectedEntries[1].id };
    draft.edit({ body: linked });
    expect(draft.read().suspicions).toBeUndefined();
    const next = draft.start() ?? "";
    expect(next).not.toBe(rejected);
    draft.settle(next, "NO_ANSWER");
    expect(draft.start()).toBe(next);
    expect(draft.read().fields.body).toEqual(linked);
  });

  test("a gestão escolhe uma entrega ao aprovar ou corrigir, sem juntar outras decisões", async () => {
    const answer = () => reply(200, { ...receipt, id: entry.id, version: 3 });
    const calls = serve(answer(), answer(), answer(), answer());
    const same = answerOf(id(962));
    const distinct = answerOf(true);
    const correction = {
      decision: "correct",
      operation: entry.operation,
      day: entry.day,
      reason: "wrong_quantity",
    } as const;
    const farm = manage();
    await review(farm, entry, { decision: "approve", ...same }, id(810));
    await review(farm, entry, { decision: "approve", ...distinct }, id(811));
    await review(farm, entry, { ...correction, ...same }, id(812));
    await review(farm, entry, { ...correction, ...distinct }, id(813));
    expect(calls.map(bodyOf)).toEqual([
      { expectedVersion: 2, decision: "approve", sameDeliveryId: id(962) },
      { expectedVersion: 2, decision: "approve", distinctConfirmed: true },
      { expectedVersion: 2, ...correction, sameDeliveryId: id(962) },
      { expectedVersion: 2, ...correction, distinctConfirmed: true },
    ]);
    expect(answerOf(false)).toEqual({});
  });

  test("a equipe não recebe a suspeita, nem na recusa nem ao buscar o próprio registro", async () => {
    serve(suspect({ suspectedEntries }), suspect({ suspectedDeliveries }), page([exit(1)]));
    const { farm } = open();
    expect(await send(farm).catch(suspicionsOf)).toBeUndefined();
    expect(await approve(farm).catch(suspicionsOf)).toBeUndefined();
    await expect(readSources(farm, cattleSale, today)).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
    const pending = { ...entry, suspectedDuplicate: true, suspectedDeliveries };
    expect(isEntry(pending, manager)).toBe(true);
    expect(isEntry({ ...pending, state: "reviewed" }, manager)).toBe(false);
    expect(isEntry({ ...pending, suspectedDuplicate: false }, manager)).toBe(false);
    expect(isEntry({ ...pending, suspectedDeliveries: [] }, manager)).toBe(false);
    expect(isEntry(pending, session)).toBe(false);
    expect(isEntry(entry, session)).toBe(true);
  });

  test("histórico restrito, com a ligação na saída ou a confirmação com pessoa e hora na entrega", () => {
    const revision = {
      version: 3,
      actor: manager.person,
      changedAt: delivered.receivedAt,
      day: entry.day,
      operation: entry.operation,
      state: "reviewed",
      reason: null,
    };
    const same = { ...revision, sameDeliveryId: delivered.id };
    expect(isRevision(same, "manager")).toBe(true);
    expect(isRevision({ ...same, distinctConfirmed: true }, "manager")).toBe(false);
    expect(isRevision({ ...same, sameDeliveryId: "" }, "manager")).toBe(false);
    expect(isRevision(revision, "field")).toBe(true);
    for (const extra of [
      { sameDeliveryId: delivered.id },
      { suspectedDeliveries },
      { suspectedDuplicate: true },
      { distinctConfirmed: true },
      { buyerAlias: "Frigorífico fictício" },
    ]) {
      expect(isRevision({ ...revision, ...extra }, "field")).toBe(false);
      expect(isEntry({ ...entry, ...extra }, session)).toBe(false);
    }
    const distinctConfirmation = { actor: manager.person, at: delivered.receivedAt };
    const line = { ...first, unit: "head", quantity: "3", distinctConfirmation };
    expect(isDelivery(line)).toBe(true);
    expect(isDelivery({ ...first, distinctConfirmation })).toBe(false);
    expect(isDelivery({ ...line, distinctConfirmation: { actor: manager.person } })).toBe(false);
    expect(isDelivery({ ...line, distinctConfirmation: { at: delivered.receivedAt } })).toBe(false);
  });
});
