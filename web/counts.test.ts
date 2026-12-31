import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";
import { type Language, language } from "./language.js";
import { countNotes } from "./note.js";
import { type AnyUnit, measure } from "./numbers.js";

/**
 * Singular, plural e zero em cada contagem das telas. Toda frase que conta recebe `one`, verdadeiro só
 * para 1: assim zero fica no plural nos três idiomas.
 */
const web = dirname(fileURLToPath(import.meta.url));
const before = language.read();
afterAll(() => language.put(before));

type Counted = { place: string; singular: string; plural: string };

/** O singular e o plural de cada frase que conta, em um idioma. As outras partes levam o nome delas. */
async function countsIn(one: Language) {
  language.put(one);
  const found: Counted[] = [];
  const read = (value: unknown, place: string) => {
    if (typeof value === "object" && value)
      for (const [key, part] of Object.entries(value)) read(part, `${place}.${key}`);
    if (typeof value !== "function") return;
    const names =
      /^(?:\(([^)]*)\)|(\w+))\s*=>/.exec(String(value))?.slice(1).join("").split(/,\s*/) ?? [];
    if (!names.includes("one")) return;
    const say = (single: boolean) =>
      JSON.stringify(value(...names.map((name) => (name === "one" ? single : `‹${name}›`))));
    found.push({ place, singular: say(true), plural: say(false) });
  };
  for (const file of readdirSync(web).filter((name) => /\.text\.tsx?$/.test(name))) {
    const { words } = await import(join(web, file));
    read(words(), file);
  }
  return found;
}

/** Iguais para um e para vários, com o motivo. */
const invariable: Record<string, string> = {};

test("F29-CA5 e F30-CA5 • cada contagem concorda no singular, no plural e no zero, nos três idiomas", async () => {
  const [portuguese, english, spanish] = [
    await countsIn("pt-BR"),
    await countsIn("en"),
    await countsIn("es"),
  ];
  expect(portuguese.length).toBeGreaterThan(20);
  expect(english.map(({ place }) => place)).toEqual(portuguese.map(({ place }) => place));
  expect(spanish.map(({ place }) => place)).toEqual(portuguese.map(({ place }) => place));
  const wrong = [portuguese, english, spanish].flatMap((all, at) =>
    all
      .filter(({ place, singular, plural }) => singular === plural && !(place in invariable))
      .map(({ place, plural }) => `${["pt-BR", "en", "es"][at]} • ${place} • ${plural}`),
  );
  expect(wrong).toEqual([]);
});

test.each([
  ["pt-BR", ["0 anotações", "1 anotação", "2 anotações", "1.200 anotações"]],
  ["en", ["0 notes", "1 note", "2 notes", "1,200 notes"]],
  ["es", ["0 notas", "1 nota", "2 notas", "1.200 notas"]],
] as const)(
  "F29-CA5 • em “%s”, o zero fica no plural, e o milhar se escreve como no idioma",
  (one, told) => {
    language.put(one);
    expect([0, 1, 2, 1200].map(countNotes)).toEqual(told);
  },
);

test.each<[Language, AnyUnit, string[]]>([
  ["pt-BR", "bag60kg", ["0 sacas", "1 saca", "2 sacas"]],
  ["en", "bag60kg", ["0 bags of 60 kg", "1 bag of 60 kg", "2 bags of 60 kg"]],
  ["es", "bag60kg", ["0 sacos", "1 saco", "2 sacos"]],
  ["pt-BR", "head", ["0 cabeças", "1 cabeça", "2 cabeças"]],
  ["en", "head", ["0 head", "1 head", "2 head"]],
  ["es", "head", ["0 cabezas", "1 cabeza", "2 cabezas"]],
])("F29-CA5 • em “%s”, %s concorda com 0, 1 e 2", (one, unit, told) => {
  language.put(one);
  const said = ["0", "1", "2"].map((quantity) => measure(quantity, unit).replaceAll("\u00a0", " "));
  for (const [at, text] of told.entries()) expect(said[at]?.startsWith(text), said[at]).toBe(true);
});
