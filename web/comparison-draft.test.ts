import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Asked,
  ask,
  blank,
  type Draft,
  filled,
  offersIn,
  othersIn,
  readDraft,
} from "./comparison-draft.js";
import {
  asOf,
  coffee,
  estimateA,
  offerA,
  offerB,
  quote,
  reference,
  unopened,
} from "./comparison-testing.js";
import type { Base, Question } from "./comparisons-api.js";
import { createForms } from "./forms.js";
import { parseRoute } from "./route.js";
import { type Simulated, simulated } from "./simulated.js";
import { id, open, reply, said } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const place = simulated.coffee as Simulated;
const lot = coffee();
const small = coffee(6, { physical: "10", reserved: "0", free: "10", availableToSell: "10" });
const base: Base = {
  lot,
  others: [small],
  quotes: [quote(0, reference), quote(1, offerA), quote(2, offerB)],
  cut: false,
};
const both: Draft = { ...blank, first: id(701), second: id(702) };
const read = (draft: Partial<Draft>, from = base) =>
  readDraft({ ...both, ...draft }, from, place, asOf);
const askedOf = (draft: Partial<Draft>, from = base) => {
  const answer = read(draft, from);
  if ("wrong" in answer) throw new Error(JSON.stringify(answer.wrong));
  return answer.asked;
};
const wrongOf = (draft: Partial<Draft>, from = base) => {
  const answer = read(draft, from);
  return "wrong" in answer ? Object.keys(answer.wrong) : [];
};

describe("o que a tela propõe", () => {
  it("F17-CA1 • hoje, tudo o que está livre e a referência que vale, sem escolher oferta", () => {
    expect(filled(blank, base, asOf)).toMatchObject({
      day: asOf,
      quantity: "80",
      reference: id(700),
      first: "",
      second: "",
    });
    const { asked } = readDraft(blank, base, place, asOf) as { asked: Asked };
    expect(asked).toMatchObject({ asOf, quantity: "80", offers: [], lots: [lot] });
  });

  it("F17-CA4 • referência vencida não é proposta, mas a pessoa pode escolher como hipótese", () => {
    const old = { ...base, quotes: [quote(0, reference, "expired")] };
    expect(filled(blank, old, asOf).reference).toBe("");
    expect(said(readDraft(blank, old, place, asOf))).toMatchObject({
      wrong: { reference: expect.any(String) },
    });
    expect(askedOf({ first: "", second: "", reference: id(700) }, old).reference?.id).toBe(id(700));
  });

  it("F17-CA5 • lote sem saldo informado não propõe quantidade", () => {
    expect(filled(blank, { ...base, lot: coffee(3, unopened) }, asOf).quantity).toBe("");
  });
});

describe("o que a pessoa escolheu", () => {
  it("F17-CA3 • a mesma quantidade vale para as duas ofertas, e o lote continua", () => {
    expect(askedOf({ quantity: " 40,5 " })).toMatchObject({
      quantity: "40.5",
      offers: [
        { letter: "A", quote: { id: id(701) } },
        { letter: "B", quote: { id: id(702) } },
      ],
      lots: [lot],
    });
  });

  it("F17-CA3 • quantidade que não é maior que zero, dia futuro e oferta repetida param aqui", () => {
    for (const quantity of ["", "0", "-1", "oitenta", "1,2345"])
      expect(wrongOf({ quantity }), quantity).toEqual(["quantity"]);
    expect(wrongOf({ day: "2026-06-09" })).toEqual(["day"]);
    expect(wrongOf({ day: "" })).toEqual(["day"]);
    expect(wrongOf({ second: id(701) })).toEqual(["second"]);
    expect(wrongOf({ reference: "", first: "", second: "" })).toEqual(["reference"]);
    // Se há saldo para tudo isso, quem diz é o servidor.
    expect(askedOf({ quantity: "81" }).quantity).toBe("81");
  });

  it("F17-CA9 • só uma oferta, sem referência, já é uma pergunta válida", () => {
    const asked = askedOf({ reference: "", first: "" });
    expect(asked.reference).toBeNull();
    expect(asked.offers.map(({ letter }) => letter)).toEqual(["B"]);
  });

  it("F17-CA5 e CA10 • a soma só aceita lote de sacas com algo livre, e só com referência", () => {
    const none = coffee(7, { free: "0", availableToSell: "0" });
    const drying = coffee(8, { definition: { product: "coffee", unit: "kgHarvest" } });
    const more = { ...base, others: [small, none, drying] };
    expect(othersIn(more, place)).toEqual([small]);
    const others = [small.id, small.id, none.id, drying.id];
    expect(askedOf({ others }, more).lots, "o mesmo lote duas vezes conta uma").toEqual([
      lot,
      small,
    ]);
    expect(askedOf({ others, reference: "" }, more).lots).toEqual([lot]);
  });
});

/** Servidor que responde a cada pergunta, na ordem em que elas chegam. */
function comparing(...answers: ((question: Question) => Response)[]) {
  const questions: Question[] = [];
  vi.stubGlobal("fetch", async (_path: string, { body }: RequestInit) => {
    const question = JSON.parse(String(body)) as Question;
    questions.push(question);
    const answer = answers.shift();
    if (!answer) throw new TypeError("sem conexão");
    return answer(question);
  });
  return questions;
}
const market =
  (grossCents: number | null, missing: string[] = []) =>
  (question: Question) =>
    reply(200, {
      subject: question.subject,
      reference: {
        referenceId: id(700),
        grossCents,
        asOf,
        status: missing.length ? "incompatible" : "current",
        missing,
      },
      alternatives: question.offers.map(({ offerId }) => ({ ...estimateA, offerId })),
      computedAt: "2026-06-08T19:35:00.000Z",
      coverage: { calculated: !missing.length, excluded: missing },
    });

describe("a pergunta de cada lote", () => {
  it("F17-CA5 e CA10 • a soma vem de uma resposta por lote, e as ofertas são só do primeiro", async () => {
    const other = coffee(7, { availableToSell: "15" });
    const from = { ...base, others: [small, other] };
    const asked = askedOf({ others: [small.id, other.id] }, from);
    const questions = comparing(market(6_640_000), market(830_000), market(null, ["quality"]));
    const shown = await ask(open().farm, place, asked);
    expect(shown.subtotal).toEqual({ cents: 7_470_000, calculated: 2, of: 3 });
    expect(shown.answers.map(({ lot }) => lot.id)).toEqual([lot.id, small.id, other.id]);
    expect(questions.map(({ subject }) => "bags" in subject && subject.bags)).toEqual([
      "80",
      "10",
      "15",
    ]);
    expect(questions.map(({ offers }) => offers.length)).toEqual([2, 0, 0]);
  });

  it("F17-CA6 e CA10 • se a resposta de um lote falha ou está velha, não há conta nenhuma", async () => {
    const asked = askedOf({ others: [small.id] });
    comparing(market(6_640_000));
    await expect(ask(open().farm, place, asked)).rejects.toMatchObject({ problem: "NO_ANSWER" });
    comparing(market(6_640_000), () => reply(409, { code: "VERSION_CONFLICT" }));
    await expect(ask(open().farm, place, asked)).rejects.toMatchObject({
      rule: "VERSION_CONFLICT",
    });
  });

  it("F17-CA9 • sem referência não há soma", async () => {
    comparing(({ subject, offers }) =>
      reply(200, {
        subject,
        reference: null,
        alternatives: offers.map(({ offerId }) => ({ ...estimateA, offerId })),
        computedAt: "2026-06-08T19:35:00.000Z",
      }),
    );
    const shown = await ask(open().farm, place, askedOf({ reference: "" }));
    expect(shown.subtotal).toBeNull();
    expect(shown.main.alternatives).toHaveLength(2);
  });
});

it("F17-CA3 • a simulação tem endereço próprio, e o que foi escolhido espera a pessoa voltar", () => {
  expect(parseRoute(`#/lotes/${lot.id}/simular`)).toEqual({
    screen: "lots",
    at: { task: "simulate", lot: lot.id },
  });
  const forms = createForms();
  const visit = () => forms.form(`#/lotes/${lot.id}/simular`, blank);
  visit().write((before) => ({ ...before, quantity: "40", first: id(701) }));
  visit().leave();
  expect(visit().read().fields).toMatchObject({ quantity: "40", first: id(701) });
  expect(forms.form(`#/lotes/${small.id}/simular`, blank).read().fields, "outro lote").toBe(blank);
  // Outra pessoa entrou.
  forms.clear();
  expect(visit().read().fields).toBe(blank);
});

it("F17-CA2 • só oferta entra em A e B", () => {
  expect(offersIn(base).map(({ data }) => data.buyerAlias)).toEqual(["A", "B"]);
});
