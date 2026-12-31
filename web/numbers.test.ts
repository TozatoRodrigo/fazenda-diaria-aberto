import { afterEach, expect, test } from "vitest";
import { type Language, language } from "./language.js";
import {
  amount,
  asDraft,
  asTyped,
  exampleFor,
  measure,
  money,
  perUnit,
  readCents,
  readNumber,
  written,
} from "./numbers.js";
import { readShare } from "./quotes-api.js";
import { dayKey, nameDay } from "./time.js";

afterEach(() => language.put("pt-BR"));

test("lê o número como se escreve aqui e recusa o que deixa dúvida", () => {
  const read = (typed: string) => readNumber(typed, 3);
  expect(["40", " 40,5 ", "1.234,500", "0", "007", "0,125"].map(read)).toEqual([
    "40",
    "40.5",
    "1234.5",
    "0",
    "7",
    "0.125",
  ]);
  const refused = ["", "-1", "12.5", "1.23", "1,2345", "1,", ",5", "4 0", "1e3", "NaN", "40 L"];
  expect(refused.map(read)).toEqual(refused.map(() => null));
  expect(read("9".repeat(12))).toBe("9".repeat(12));
  expect(read("9".repeat(13))).toBeNull();
  expect(readNumber("1,5", 0)).toBeNull();
});

test("lê e escreve dinheiro em centavos, sem perder nenhum", () => {
  expect(["830", "R$ 13,4", "1.000,01", "0,07", "13,405", "R$", "-1"].map(readCents)).toEqual([
    83_000,
    1_340,
    100_001,
    7,
    null,
    null,
    null,
  ]);
  expect([83_000, 1_340, 100_001, 7].map(money)).toEqual([
    "R$\u00a0830",
    "R$\u00a013,40",
    "R$\u00a01.000,01",
    "R$\u00a00,07",
  ]);
});

test("escreve a quantidade com a unidade certa", () => {
  expect(["0", "1000", "1234567.5", "0.125", "40.500"].map(amount)).toEqual([
    "0",
    "1.000",
    "1.234.567,5",
    "0,125",
    "40,5",
  ]);
  expect(measure("100", "bag60kg")).toBe("100\u00a0sacas de 60\u00a0kg");
  expect(measure("1", "head")).toBe("1\u00a0cabeça");
  expect(measure("10", "head")).toBe("10\u00a0cabeças");
  expect(measure("40", "litre")).toBe("40\u00a0L");
});

test("o dia é o da fazenda em qualquer fuso do aparelho", () => {
  expect(dayKey("2026-06-09T02:30:00.000Z")).toBe("2026-06-08");
  expect(dayKey("2026-06-09T03:00:00.000Z")).toBe("2026-06-09");
  const today = Date.parse("2026-06-08T19:35:00.000Z");
  expect(nameDay("2026-06-01", today)).toBe("1º de junho");
  expect(nameDay("2025-12-31", today)).toBe("31 de dezembro de 2025");
});

/** O que a pessoa digita em um idioma, como o campo lê e como o contrato recebe. */
const typedIn = (spoken: Language, typed: string) => {
  language.put(spoken);
  const draft = asDraft(typed);
  return { sent: readNumber(draft, 3), example: exampleFor(draft) };
};
/** O rascunho que fica do que a pessoa digitou em um idioma. */
const asDraftIn = (spoken: Language, typed: string) => {
  language.put(spoken);
  return asDraft(typed);
};
const examples = {
  "pt-BR": "Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.",
  en: "Type 1,500 for one thousand five hundred, or 1.5 for one and a half.",
  es: "Escriba 1.500 para mil quinientos, o 1,5 para uno y medio.",
};

test.each([
  ["en", "1,500.50", "1500.5"],
  ["en", "1,500", "1500"],
  ["en", "1.5", "1.5"],
  ["en", "0.125", "0.125"],
  ["en", "1.234", "1.234"],
  ["en", "702.125", "702.125"],
  ["pt-BR", "1.500,50", "1500.5"],
  ["pt-BR", "1.500", "1500"],
  ["pt-BR", "0,125", "0.125"],
  ["es", "1.500,50", "1500.5"],
  ["es", "1.500", "1500"],
  ["es", "0,125", "0.125"],
] as const)("F28-CA7 • em %s, “%s” vale %s", (spoken, typed, sent) => {
  expect(typedIn(spoken, typed)).toEqual({ sent, example: null });
});

test.each([
  ["en", "1,5"],
  ["en", "1.500"],
  ["en", "0,125"],
  ["pt-BR", "0.125"],
  ["pt-BR", "12.5"],
  ["es", "0.125"],
  ["es", "12.5"],
] as const)(
  "F28-CA7, MVP-B6 • em %s, “%s” é recusado, com o exemplo dos dois jeitos",
  (spoken, typed) => {
    expect(typedIn(spoken, typed)).toEqual({ sent: null, example: examples[spoken] });
  },
);

test("MVP-B6 • dinheiro com ponto no lugar da vírgula também é recusado com o exemplo", () => {
  for (const [spoken, typed] of [
    ["pt-BR", "R$ 0.125"],
    ["es", "0.125"],
    ["en", "0,125"],
  ] as const) {
    language.put(spoken);
    expect(readCents(asDraft(typed)), typed).toBeNull();
    expect(exampleFor(asDraft(typed)), typed).toBe(examples[spoken]);
  }
});

test("F28-CA6 • trocar o idioma muda a escrita, nunca o valor", () => {
  const drafts = ["1.234,5", "702,125", "0,125", "1.500", "40", "1.234.567,125", "1,5"];
  for (const draft of drafts) {
    language.put("pt-BR");
    const before = readNumber(draft, 3);
    for (const spoken of ["en", "es", "pt-BR"] as const) {
      language.put(spoken);
      expect(asDraft(asTyped(draft)), `${draft} em ${spoken}`).toBe(draft);
      expect(readNumber(draft, 3), `${draft} em ${spoken}`).toBe(before);
    }
  }
  language.put("en");
  expect(drafts.map(asTyped)).toEqual([
    "1,234.5",
    "702.125",
    "0.125",
    "1,500",
    "40",
    "1,234,567.125",
    "1.5",
  ]);
});

test("F28-CA6 • o que já estava ilegível continua ilegível, e o que é duvidoso em inglês não vira outro valor", () => {
  for (const draft of ["12.5", "1.23", "1,", ",5", "1,2345", "4 0", "abc"])
    for (const spoken of ["pt-BR", "en", "es"] as const) {
      language.put(spoken);
      expect(readNumber(draft, 3), `${draft} em ${spoken}`).toBeNull();
      expect(asDraft(asTyped(draft))).toBe(draft);
    }
  // “1,500” em português é um e meio. Em inglês o campo mostra “1.500”, que tem duas leituras.
  language.put("en");
  expect([asTyped("1,500"), readNumber("1,500", 3)]).toEqual(["1.500", null]);
  language.put("pt-BR");
  expect(readNumber("1,500", 3)).toBe("1.5");
});

test("F28-CA6 • 702,125 kg gravado enche o campo em inglês como 702.125 e volta igual", () => {
  language.put("en");
  const field = asTyped(written("702.125"));
  expect(field).toBe("702.125");
  expect(readNumber(asDraft(field), 3)).toBe("702.125");
});

const doubted = ["1.500", "0.500", "1.250", "12,345.500", "1234.500", " 1.500 "];
test.each(["pt-BR", "es"] as const)(
  "F28-Q1 • “1.500” digitado em inglês continua recusado em %s, com o exemplo, até a pessoa mexer",
  (next) => {
    for (const typed of doubted) {
      language.put("en");
      const draft = asDraft(typed);
      expect([asTyped(draft), readNumber(draft, 3)], typed).toEqual([typed, null]);
      for (const spoken of [next, "en", next] as const) {
        language.put(spoken);
        expect(readNumber(draft, 3), `${typed} em ${spoken}`).toBeNull();
        expect(exampleFor(draft), `${typed} em ${spoken}`).toBe(examples[spoken]);
      }
    }
    // O campo troca a pontuação. Mexer ali é escrever no idioma novo, e o número volta a valer.
    const draft = asDraftIn("en", "1.500");
    language.put(next);
    expect(asTyped(draft)).toBe("1,500");
    expect(readNumber(asDraft(asTyped(draft)), 3)).toBe("1.5");
  },
);

test("F28-Q1 • vale também para dinheiro e para a parte da parcela", () => {
  for (const [typed, read] of [
    ["1.500", readCents],
    ["R$ 1.500", readCents],
    ["40.500", readShare],
    ["40.500%", readShare],
    ["40.500 % ", readShare],
  ] as const) {
    const draft = asDraftIn("en", typed);
    for (const spoken of ["en", "pt-BR", "es"] as const) {
      language.put(spoken);
      expect(read(draft), `${typed} em ${spoken}`).toBeNull();
      expect(exampleFor(draft), `${typed} em ${spoken}`).toBe(examples[spoken]);
    }
  }
});

test("F28-Q1 • “1,500” digitado em português ou espanhol continua valendo 1,5, com as idas e vindas", () => {
  for (const spoken of ["pt-BR", "es"] as const) {
    const draft = asDraftIn(spoken, "1,500");
    for (const next of ["pt-BR", "es"] as const) {
      language.put("en");
      expect([asTyped(draft), readNumber(draft, 3)]).toEqual(["1.500", null]);
      language.put(next);
      expect([asTyped(draft), readNumber(draft, 3)]).toEqual(["1,500", "1.5"]);
    }
  }
});

test("F28-Q2 • o número que se leu e outra regra recusou não traz o exemplo", () => {
  for (const [spoken, typed] of [
    ["pt-BR", "40,5%"],
    ["pt-BR", " 40,5 % "],
    ["pt-BR", "R$ 1.234,50"],
    ["es", "40,5%"],
    ["en", "40.5%"],
    ["en", "R$ 1,234.50"],
  ] as const)
    expect(exampleFor(asDraftIn(spoken, typed)), `${typed} em ${spoken}`).toBeNull();
  for (const [spoken, typed] of [
    ["pt-BR", "40.5%"],
    ["es", "40.5%"],
    ["en", "40,5%"],
  ] as const)
    expect(exampleFor(asDraftIn(spoken, typed)), `${typed} em ${spoken}`).toBe(examples[spoken]);
});

test("F28 • o campo de número inteiro mostra só a parte do milhar no exemplo", () => {
  for (const [spoken, typed, told] of [
    ["pt-BR", "12.5", "Escreva 1.500 para mil e quinhentos."],
    ["en", "12,5", "Type 1,500 for one thousand five hundred."],
    ["es", "12.5", "Escriba 1.500 para mil quinientos."],
  ] as const) {
    expect(exampleFor(asDraftIn(spoken, typed), true), spoken).toBe(told);
    expect(exampleFor(asDraftIn(spoken, "12"), true), spoken).toBeNull();
  }
});

test("a saca em inglês diz quantas são antes do tamanho de cada uma", () => {
  language.put("en");
  expect([measure("100", "bag60kg"), measure("1", "bag60kg"), perUnit("bag60kg")]).toEqual([
    "100\u00a0bags of 60\u00a0kg",
    "1\u00a0bag of 60\u00a0kg",
    "bag of 60\u00a0kg",
  ]);
});
