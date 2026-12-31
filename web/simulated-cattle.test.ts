import { afterEach, describe, expect, it, vi } from "vitest";
import {
  arrobaEstimate,
  boardPrice,
  byArroba,
  byHead,
  byKg,
  headEstimate,
  herd,
  kgEstimate,
  weightOf,
} from "./comparison-cattle-testing.js";
import {
  type Asked,
  ask,
  blank,
  type Draft,
  filled,
  needsYield,
  othersIn,
  readDraft,
  slotsOf,
} from "./comparison-draft.js";
import { gapBetween } from "./comparison-gap.js";
import { asOf } from "./comparison-testing.js";
import { tellMissing } from "./comparison-words.js";
import { type Base, compare, type Question } from "./comparisons-api.js";
import type { Lot } from "./lots-api.js";
import { type Simulated, simulated } from "./simulated.js";
import { cattle, lackOf } from "./simulated-cattle.js";
import { open, reply, said, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const quotes = [byHead, byKg, byArroba, boardPrice];
const baseOf = (lot: Lot = herd()): Base => ({ lot, others: [], quotes, cut: false });
/** As três bases ao mesmo tempo, sem referência. */
const three: Draft = {
  ...blank,
  reference: "",
  first: byHead.id,
  second: byKg.id,
  third: byArroba.id,
  yield: "52",
};
const read = (draft: Partial<Draft> = {}, lot?: Lot) =>
  readDraft({ ...three, ...draft }, baseOf(lot), cattle, asOf);
const askedOf = (draft: Partial<Draft> = {}, lot?: Lot): Asked => {
  const answer = read(draft, lot);
  if ("wrong" in answer) throw new Error(JSON.stringify(answer.wrong));
  return answer.asked;
};
const wrongOf = (draft: Partial<Draft>, lot?: Lot) => {
  const answer = read(draft, lot);
  return "wrong" in answer ? Object.keys(answer.wrong) : [];
};

describe("a pesagem que vai na pergunta", () => {
  it("F18-CA1 • vai a do lote, com peso, base e dia, e quantas cabeças inteiras", () => {
    const lot = herd();
    expect(cattle.subject(lot, "12")).toEqual({
      product: "beef",
      lotId: lot.id,
      lotVersion: 4,
      heads: 12,
      weight: { basis: "average", kg: "450", weighedOn: "2026-06-05" },
    });
  });

  it("F18-CA1 • o peso do conjunto vai com as cabeças pesadas, também para uma parte delas", () => {
    for (const basis of ["total_live", "carcass"] as const) {
      const weight = weightOf("2808", basis);
      expect(cattle.subject(herd(weight), "6"), basis).toMatchObject({
        heads: 6,
        weight,
        weighedHeads: 12,
      });
    }
  });

  it("F18-CA3 • sem pesagem que sirva, o peso não vai, e a oferta por cabeça continua", () => {
    const total = weightOf("5400", "total_live");
    for (const [name, lot] of Object.entries({
      "sem pesagem": herd(null),
      "não se sabe quantas": (({ weighedHeads: _gone, ...lot }) => lot)(herd(total)),
      "pesadas de menos": herd(total, { weighedHeads: 10 }),
    })) {
      expect(cattle.subject(lot, "12"), name).toEqual({
        product: "beef",
        lotId: lot.id,
        lotVersion: 4,
        heads: 12,
      });
      expect(lackOf(lot, "12", "head"), name).toBeNull();
      expect(lackOf(lot, "12", "kgLive"), name).toEqual(expect.any(String));
      expect(lackOf(lot, "12", "arroba"), name).toEqual(expect.any(String));
    }
  });

  it("F18-CA3 • a carcaça só vale para os animais pesados e não diz o peso vivo", () => {
    const lot = herd(weightOf("2808", "carcass"));
    expect(lackOf(lot, "12", "arroba")).toBeNull();
    expect(lackOf(lot, "12", "kgLive")).toBe("O lote só tem carcaça pesada, e falta o peso vivo.");
    expect(lackOf(lot, "6", "arroba")).toBe(
      "O peso é de 12\u00a0cabeças, e a conta é para 6\u00a0cabeças. Carcaça só vale para os animais pesados.",
    );
    // Peso vivo de uma parte se estima pela média.
    expect(lackOf(herd(weightOf("5400", "total_live")), "6", "kgLive")).toBeNull();
  });
});

describe("o que a pessoa escolhe", () => {
  it("F18-CA2 • até três ofertas, cada uma com a sua base e nenhuma repetida", () => {
    expect(askedOf().offers.map(({ letter, quote }) => [letter, quote.data.price.unit])).toEqual([
      ["A", "head"],
      ["B", "kgLive"],
      ["C", "arroba"],
    ]);
    expect(said(read({ third: byKg.id }))).toEqual({
      wrong: { third: "Esta já é a oferta B. Escolha outra." },
    });
    // O café continua com duas.
    expect(slotsOf(simulated.coffee as Simulated).map(([, letter]) => letter)).toEqual(["A", "B"]);
  });

  it("F18-CA2 e CA3 • o rendimento só é pedido com preço por arroba e sem carcaça pesada", () => {
    const asks = (draft: Partial<Draft>, lot?: Lot) => {
      const base = baseOf(lot);
      return needsYield(filled({ ...three, ...draft }, base, asOf), base, cattle);
    };
    expect(asks({})).toBe(true);
    expect(asks({ third: "" })).toBe(false);
    expect(asks({ third: "", reference: boardPrice.id }), "só na referência").toBe(true);
    expect(asks({}, herd(null)), "sem pesagem").toBe(false);
    expect(asks({}, herd(weightOf("2808", "carcass"))), "carcaça").toBe(false);
  });

  it("F18-CA3 • rendimento em branco é uma pergunta válida, e nunca vira um número", () => {
    expect(askedOf({ yield: " " })).not.toHaveProperty("yieldBps");
    expect(askedOf({ yield: "52,5" }).yieldBps).toBe(5250);
    // O que ficou escrito de antes não entra quando nada pede rendimento.
    expect(askedOf({ third: "" })).not.toHaveProperty("yieldBps");
    expect(askedOf({}, herd(weightOf("2808", "carcass")))).not.toHaveProperty("yieldBps");
  });

  it("F18-CA4 • 1,5 cabeça e 101% param no campo, e 13 de 12 quem recusa é o servidor", () => {
    for (const quantity of ["", "0", "-1", "1,5", "doze"])
      expect(wrongOf({ quantity }), quantity).toEqual(["quantity"]);
    for (const share of ["101", "100,01", "0", "-5", "meio"])
      expect(wrongOf({ yield: share }), share).toEqual(["yield"]);
    expect(askedOf({ yield: "100%" }).yieldBps).toBe(10_000);
    expect(askedOf({ quantity: "13" }).quantity).toBe("13");
  });

  it("F18-CA4 • propõe as cabeças para vender, e nenhum outro lote entra na soma", () => {
    const eight = herd(weightOf("450"), { availableToSell: "8" });
    expect(filled(blank, baseOf(eight), asOf).quantity).toBe("8");
    expect(othersIn({ ...baseOf(), others: [eight] }, cattle)).toEqual([]);
  });
});

describe("a pergunta e a resposta", () => {
  const answer = (
    question: Question,
    alternatives = [headEstimate, kgEstimate, arrobaEstimate],
  ) => ({
    subject: question.subject,
    reference: null,
    alternatives,
    computedAt: "2026-06-08T19:35:00.000Z",
  });

  it("F18-CA2 • o rendimento vai só na oferta por arroba, e nenhum total junta as três", async () => {
    const asked = askedOf();
    const question = {
      subject: cattle.subject(herd(), "12"),
      offers: [
        { offerId: byHead.id },
        { offerId: byKg.id },
        { offerId: byArroba.id, yieldBps: 5200 },
      ],
      asOf,
    };
    const calls = serve(reply(200, answer(question)));
    const shown = await ask(open().farm, cattle, asked);
    expect(calls.map(({ init }) => JSON.parse(String(init.body)))).toEqual([question]);
    expect(shown.main.alternatives.map(({ netCents }) => netCents)).toEqual([
      6_300_000, 6_318_000, 6_304_800,
    ]);
    expect(shown.subtotal).toBeNull();
  });

  it("F18-CA2 • a referência por arroba leva o mesmo rendimento, e só ela", async () => {
    const calls = serve();
    const asked = askedOf({ reference: boardPrice.id, third: "" });
    await expect(ask(open().farm, cattle, asked)).rejects.toMatchObject({ problem: "NO_ANSWER" });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      referenceId: boardPrice.id,
      referenceYieldBps: 5200,
      offers: [{ offerId: byHead.id }, { offerId: byKg.id }],
    });
  });

  it("F18-CA1 • resposta com outra pesagem nunca passa pela desta conta", async () => {
    const question: Question = {
      subject: cattle.subject(herd(weightOf("5400", "total_live")), "12"),
      offers: [{ offerId: byKg.id }],
      asOf,
    };
    const send = (subject: object) => {
      serve(reply(200, { ...answer(question, [kgEstimate]), subject }));
      return compare(open().farm, question);
    };
    await expect(send(question.subject)).resolves.toBeTruthy();
    const { weight: _none, ...light } = question.subject as { weight: unknown };
    for (const [name, subject] of Object.entries({
      "outro peso": { ...question.subject, weight: weightOf("5000", "total_live") },
      "outra base": { ...question.subject, weight: weightOf("5400", "carcass") },
      "outras cabeças pesadas": { ...question.subject, weighedHeads: 20 },
      "sem peso": light,
    }))
      await expect(send(subject), name).rejects.toMatchObject({ problem: "NO_ANSWER" });
  });

  it("F18-PO1 • a carcaça estimada só vale como quantidade e a partir do peso vivo", async () => {
    const send = (kg: unknown, lot = herd()) => {
      const question: Question = {
        subject: cattle.subject(lot, "12"),
        offers: [{ offerId: byArroba.id }],
        asOf,
      };
      serve(reply(200, { ...answer(question, [arrobaEstimate]), estimatedCarcassKg: kg }));
      return compare(open().farm, question);
    };
    await expect(send("2808")).resolves.toMatchObject({ estimatedCarcassKg: "2808" });
    await expect(send("2807.999")).resolves.toMatchObject({ estimatedCarcassKg: "2807.999" });
    await expect(send(undefined)).resolves.not.toHaveProperty("estimatedCarcassKg");
    for (const wrong of [null, 2808, "", "2.808,5", "2808 kg", "-1", "2808.0001"])
      await expect(send(wrong), String(wrong)).rejects.toMatchObject({ problem: "NO_ANSWER" });
    for (const lot of [herd(weightOf("2808", "carcass")), herd(null)])
      await expect(send("2808", lot)).rejects.toMatchObject({ problem: "NO_ANSWER" });
  });

  it("F18-CA2 • kg vivo deixa R$ 132 a mais que arroba, R$ 11 por cabeça e 28 dias antes", () => {
    expect(gapBetween(kgEstimate, arrobaEstimate, "12")).toMatchObject({
      lead: kgEstimate,
      cents: 13_200,
      perUnitCents: 1100,
      days: -28,
    });
  });

  it("F18-CA9 • preço de outra categoria diz a do lote e a do preço", () => {
    const calves = { ...byHead.data, category: "Bezerros" };
    expect(tellMissing("category", herd(), calves, asOf)).toBe(
      "A categoria não é a mesma. No lote: Garrotes. No preço: Bezerros.",
    );
  });
});
