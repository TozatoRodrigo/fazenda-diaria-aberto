import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, test } from "vitest";

/**
 * O glossário do PO (produto/glossario-idiomas.md) nas frases das telas. Onde a frase em português usa
 * o termo, a em inglês e a em espanhol usam a palavra do glossário. Cada exceção tem o motivo.
 */
const web = dirname(fileURLToPath(import.meta.url));

type Said = { place: string; pt: string; en: string; es: string };

/** As frases de um arquivo, pela chave. A parte variável vira “…”. */
function read(name: string): Said[] {
  const code = readFileSync(join(web, name), "utf8");
  const tree = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
  const named = new Map<string, ts.Node>();
  const found: Said[] = [];
  const textOf = (node: ts.Node): string => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isJsxText(node)) return node.text;
    if (ts.isTemplateExpression(node))
      return (
        node.head.text +
        node.templateSpans
          .map(({ expression, literal }) => `${textOf(expression) || "…"}${literal.text}`)
          .join("")
      );
    // Os dois lados de um singular e plural se leem um depois do outro.
    const parts: string[] = [];
    node.forEachChild((child) => {
      parts.push(textOf(child));
    });
    return parts.filter(Boolean).join(ts.isConditionalExpression(node) ? " | " : " ");
  };
  const leaves = (given: ts.Node | undefined, path: string, into: Map<string, string>) => {
    const node =
      given && (ts.isSatisfiesExpression(given) || ts.isAsExpression(given))
        ? given.expression
        : given;
    if (node && ts.isObjectLiteralExpression(node))
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property))
          leaves(property.initializer, `${path}.${property.name.getText()}`, into);
      }
    else if (node) into.set(path, textOf(node).replace(/\s+/g, " ").trim());
    return into;
  };
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer)
      named.set(node.name.getText(), node.initializer);
    if (ts.isCallExpression(node) && node.expression.getText() === "texts") {
      const [pt, en, es] = node.arguments.map((given) =>
        leaves(named.get(given.getText()) ?? given, name, new Map()),
      );
      for (const [place, text] of pt ?? [])
        found.push({ place, pt: text, en: en?.get(place) ?? "", es: es?.get(place) ?? "" });
    }
    node.forEachChild(visit);
  };
  visit(tree);
  return found;
}

const said = readdirSync(web)
  .filter((name) => /\.text\.tsx?$/.test(name))
  .flatMap(read);

/** Palavra inteira, sem diferença de maiúscula. */
const whole = (source: string) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, "iu");

const terms: [pt: string, en: string, es: string][] = [
  ["diário", "journal", "diario"],
  ["anotaç(?:ão|ões) livres?", "notes?", "notas?"],
  ["pendências?", "pending", "pendientes?"],
  ["gestão", "management", "administración"],
  ["equipe", "team", "equipo"],
  ["talh(?:ão|ões)", "field blocks?", "parcelas?"],
  ["beneficiamento", "processing", "beneficio"],
  ["sacas?", "bags?", "sacos?"],
  ["arrobas?", "arrobas?", "arrobas?"],
  ["carcaça", "carcass|dressing percentage", "canal"],
  ["peso vivo", "live weight", "peso vivo"],
  ["ordenhas?", "milkings?", "ordeños?"],
  ["laticínios?", "milk plants?", "plantas?(?: procesadoras?)?"],
  ["praças?", "market locations?", "plazas?"],
  ["fretes?", "freight", "fletes?"],
  ["umidade", "moisture", "humedad"],
  ["safras?", "crop years?", "años? de cosecha"],
  ["ração", "feed", "alimento concentrado"],
  ["bezerros?", "calves|calf", "terneros?"],
  ["pesage(?:m|ns)", "weighings?|weights?|weighed", "pesajes?"],
  ["tanques?", "(?:bulk )?tanks?", "tanques?"],
  ["fazendas?", "farms?", "fincas?"],
  ["sem sinal", "no signal|offline|without a signal", "sin señal"],
  ["ofertas?", "offers?", "ofertas?"],
  ["referências?", "references?|reference prices?", "referencias?|precios? de referencia"],
  ["gastos?", "expenses?", "gastos?"],
  ["compras?", "purchases?", "compras?"],
  // “Praça de venda” é o termo do glossário para o lugar.
  ["(?<!praça de )vendas?", "sales?|sold", "ventas?|vend\\p{L}+"],
  ["entregas?", "deliver(?:y|ies|ed)", "entregas?"],
  ["pagamentos?", "payments?", "pagos?"],
  ["frase do aparelho", "device passphrase|passphrase", "frase"],
  ["lançamentos?", "entry|entries", "anotación|anotaciones"],
  ["parcelas?", "installments?", "cuotas?"],
  ["acertos?", "settlements?|settled?|adjustments?", "liquidación|liquidaciones|ajustes?"],
  ["descontos?", "deductions?", "descuentos?"],
  ["colheitas?", "harvests?", "cosechas?"],
  ["lotes?", "lots?", "lotes?"],
  ["cabeças?", "head", "cabezas?"],
  [
    "informar (?:o )?saldo",
    "enter (?:the )?balance|balance [^.]*entered",
    "ingresar (?:el )?saldo",
  ],
  ["registrar movimento", "record movement", "registrar movimiento"],
  ["simular", "simulat\\w+", "simul\\p{L}+"],
  ["reabrir", "reopen(?:ed)?", "reabrir"],
  ["registros?", "records?", "registros?"],
];

/** Palavras que o glossário manda não usar, em cada idioma. */
const banned = {
  en: ["diary", "benefits?", "wast(?:e|ed)", "withdrawals?", "dairy plants?", "notebooks?"],
  es: [
    "gestión",
    "carcasas?",
    "bolsas?",
    "identificación",
    "lucro",
    "becerros?",
    "retiros?",
    "haciendas?",
    "ranchos?",
  ],
};

/** Frases em que a palavra do glossário não cabe, com o motivo. */
const exceptions: Record<string, string> = {};

test("F29-CA7 e F30-CA7 • onde o português usa um termo do glossário, os outros usam a palavra do glossário", () => {
  expect(said.length).toBeGreaterThan(200);
  const wrong = said.flatMap(({ place, pt, en, es }) =>
    terms.flatMap(([term, english, spanish]) => {
      if (!whole(term).test(pt) || `${place} ${term}` in exceptions) return [];
      return [
        ...(whole(english).test(en) ? [] : [`${place} • ${term} • en “${en}”`]),
        ...(whole(spanish).test(es) ? [] : [`${place} • ${term} • es “${es}”`]),
      ];
    }),
  );
  expect(wrong).toEqual([]);
});

test("F29-CA7 e F30-CA7 • nenhuma frase usa a palavra que o glossário manda evitar", () => {
  const wrong = said.flatMap(({ place, en, es }) => [
    ...banned.en.filter((word) => whole(word).test(en)).map((word) => `${place} • ${word} • ${en}`),
    ...banned.es.filter((word) => whole(word).test(es)).map((word) => `${place} • ${word} • ${es}`),
  ]);
  expect(wrong).toEqual([]);
});

test("F30-CA8 • toda frase com arroba diz que são 15 kg", () => {
  const wrong = said.flatMap(({ place, en, es }) =>
    [en, es]
      .filter((text) => whole("arrobas?").test(text) && !/15 kg/.test(text))
      .map((text) => `${place} • ${text}`),
  );
  expect(wrong).toEqual([]);
});
