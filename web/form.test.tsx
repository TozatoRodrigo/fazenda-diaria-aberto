import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import { NumberField } from "./form.js";
import { language } from "./language.js";
import { asDraft, readNumber } from "./numbers.js";

afterEach(() => language.put("pt-BR"));

/** O campo, como a tela o escreve, com o que a pessoa digitou no idioma de agora. */
const draw = (field: { typed?: string; whole?: boolean; error?: string }) => {
  const { typed = "", whole = false, error = false } = field;
  const html = renderToStaticMarkup(
    <NumberField
      id="kg"
      label="Peso"
      value={asDraft(typed)}
      whole={whole}
      error={error}
      onType={() => undefined}
    />,
  );
  return {
    keys: /inputMode="(\w+)"/i.exec(html)?.[1],
    shown: / value="([^"]*)"/.exec(html)?.[1],
    told: /<p id="kg-error".*<\/svg>([^<]*)<\/p>/.exec(html)?.[1],
  };
};

test.each([
  ["pt-BR", "decimal"],
  ["en", "text"],
  ["es", "decimal"],
] as const)(
  "F28-Q3 • em %s, o campo com casas abre o teclado “%s”, e o de número inteiro abre só números",
  (one, keys) => {
    language.put(one);
    expect([draw({}).keys, draw({ whole: true }).keys]).toEqual([keys, "numeric"]);
  },
);

test.each([
  [
    "pt-BR",
    "12.5",
    "Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.",
    "Escreva 1.500 para mil e quinhentos.",
  ],
  [
    "en",
    "12,5",
    "Type 1,500 for one thousand five hundred, or 1.5 for one and a half.",
    "Type 1,500 for one thousand five hundred.",
  ],
  [
    "es",
    "12.5",
    "Escriba 1.500 para mil quinientos, o 1,5 para uno y medio.",
    "Escriba 1.500 para mil quinientos.",
  ],
] as const)(
  "F28-CA7 • em %s, “%s” recusado mostra o exemplo que serve para o campo",
  (one, typed, parts, whole) => {
    language.put(one);
    const error = "Confira.";
    expect(draw({ typed, error })).toMatchObject({ shown: typed, told: `Confira. ${parts}` });
    expect(draw({ typed, error, whole: true }).told).toBe(`Confira. ${whole}`);
    // Sem recusa não há exemplo.
    expect(draw({ typed }).told).toBeUndefined();
  },
);

test("F28-Q1 • a marca da dúvida não aparece no campo", () => {
  language.put("en");
  const draft = asDraft("1.500");
  for (const [one, shown] of [
    ["en", "1.500"],
    ["pt-BR", "1,500"],
    ["es", "1,500"],
  ] as const) {
    language.put(one);
    const html = renderToStaticMarkup(
      <NumberField id="kg" label="Peso" value={draft} onType={() => undefined} />,
    );
    expect(html).toContain(` value="${shown}"`);
  }
});

test("F28-Q1 • o campo entrega “1.500” do inglês recusado em todo idioma, até a pessoa mexer nele", () => {
  const drafts: string[] = [];
  const type = (text: string) => {
    const { props } = NumberField({
      id: "kg",
      label: "Peso",
      value: drafts.at(-1) ?? "",
      onType: (draft) => drafts.push(draft),
    });
    props.onChange({ target: { value: text } });
    return drafts.at(-1) ?? "";
  };
  language.put("en");
  const draft = type("1.500");
  for (const one of ["en", "pt-BR", "es"] as const) {
    language.put(one);
    expect(readNumber(draft, 3), one).toBeNull();
  }
  expect(readNumber(type("1,500"), 3)).toBe("1.5");
});
