import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { plain } from "./cipher.js";
import { language, languages } from "./language.js";
import { phraseProblem, suggestPhrase } from "./phrase.js";

afterEach(() => {
  vi.restoreAllMocks();
  language.put("pt-BR");
});

test("F01 • frase curta, repetida, em sequência ou com o próprio nome é recusada", () => {
  expect(phraseProblem("nove letr", "Lia")).toBe("SHORT");
  for (const easy of [
    "aaaaaaaaaaaa",
    "abcabcabcabc",
    "12345678901",
    "9876543210",
    "Lia Lia Lia Lia",
  ])
    expect(phraseProblem(easy, "Lia"), easy).toBe("EASY");
  expect(phraseProblem("abacate viola neblina sino", "Lia")).toBeNull();
});

test("F01 • a sugestão tem quatro palavras, muda a cada sorteio e sempre serve", () => {
  const drawn = Array.from({ length: 200 }, () => suggestPhrase("Lia"));
  for (const phrase of drawn) {
    expect(phrase.split(" ")).toHaveLength(4);
    expect(phraseProblem(phrase, "Lia"), phrase).toBeNull();
  }
  expect(new Set(drawn).size).toBe(200);
});

const read = (name: string) => readFileSync(new URL(`./words/${name}`, import.meta.url), "utf8");
const lists = { "pt-BR": "portuguese.txt", en: "english.txt", es: "spanish.txt" };
const wordsOf = (name: string) => read(name).trim().split("\n");

test.each(Object.values(lists))(
  "F28-SI5 • %s: 2.048 palavras de “a” a “z”, com origem, licença e SHA-256",
  (name) => {
    const words = wordsOf(name);
    expect(words).toHaveLength(2_048);
    expect(new Set(words).size).toBe(2_048);
    expect(words.filter((word) => !/^[a-z]+$/.test(word))).toEqual([]);
    const origin = read("ORIGEM.md");
    expect(origin).toContain(`https://github.com/bitcoin/bips/blob/master/bip-0039/${name}`);
    expect(origin).toContain(createHash("sha256").update(read(name)).digest("hex"));
    expect(origin).toContain("Licença: MIT");
  },
);

test("F28-SI6 • o sorteio tira quatro palavras da lista do idioma da tela, sem rede", () => {
  const draw = vi.spyOn(crypto, "getRandomValues");
  const network = vi.spyOn(globalThis, "fetch");
  for (const spoken of languages) {
    language.put(spoken);
    const own = new Set(wordsOf(lists[spoken]));
    draw.mockClear();
    for (let turn = 0; turn < 50; turn += 1) {
      const words = suggestPhrase("Lia").split(" ");
      expect(words).toHaveLength(4);
      expect(words.filter((word) => !own.has(word))).toEqual([]);
    }
    expect(draw.mock.calls.length).toBeGreaterThanOrEqual(50);
  }
  expect(network).not.toHaveBeenCalled();
});

test("F28-SI7 • a frase é só um texto: lida igual, qualquer que seja o idioma da tela", () => {
  for (const spoken of languages) {
    language.put(spoken);
    const phrase = suggestPhrase("Lia");
    const readings = languages.map((one) => {
      language.put(one);
      return [plain(phrase), phraseProblem(phrase, "Lia")];
    });
    expect(new Set(readings.map(([text]) => text)).size).toBe(1);
    expect(readings.map(([, problem]) => problem)).toEqual([null, null, null]);
  }
});
