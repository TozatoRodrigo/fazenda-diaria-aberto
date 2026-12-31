import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, test } from "vitest";
import { texts } from "./language.js";
import { pendingField } from "./texts-pending-field.js";
import { pendingManager } from "./texts-pending-manager.js";

/**
 * Conferência das traduções. Cada achado sai como “arquivo:linha • o que está errado”. As frases
 * ficam em `*.text.ts` ou `*.text.tsx`, e o resto do código só as chama.
 */
const web = dirname(fileURLToPath(import.meta.url));
const pending = [...pendingField, ...pendingManager];
const files = readdirSync(web).filter(
  (name) => /\.tsx?$/.test(name) && !/(\.test|\.config|testing|\.d)\.tsx?$/.test(name),
);
const isTextFile = (name: string) => /\.text\.tsx?$/.test(name);

/** Iguais nos três idiomas, com o motivo. */
const sameEverywhere: Record<string, string> = {
  "Fazenda Diária": "nome do produto",
  Português: "nome da língua, escrito nela mesma",
  English: "nome da língua, escrito nela mesma",
  Español: "nome da língua, escrito nela mesma",
  Incaper: "nome do instituto que publica os preços",
  Sispreço: "nome do sistema de preços do Incaper",
  "CC BY 4.0": "nome da licença",
  kg: "unidade",
  L: "unidade",
  "°C": "unidade",
};

/** Parecem frase e não aparecem na tela, com o motivo. */
const notShown: Record<string, string> = {
  "api.ts Date": "cabeçalho da resposta",
  "cipher.ts anotação": "nome que entra na cifra: mudar impede abrir o que já está guardado",
  "cipher.ts lançamento": "nome que entra na cifra: mudar impede abrir o que já está guardado",
  "device.ts (pointer: coarse)": "pergunta ao navegador",
  "entries.tsx .history li a": "endereço dentro da página",
  "diary-search.tsx (pointer: coarse)": "pergunta ao navegador",
  "expense-plan.ts Tudo em Café":
    "critério que o contrato pede e o registro guarda, igual em qualquer idioma",
  "expense-plan.ts Tudo em Gado":
    "critério que o contrato pede e o registro guarda, igual em qualquer idioma",
  "expense-plan.ts Tudo em Geral":
    "critério que o contrato pede e o registro guarda, igual em qualquer idioma",
  "expense-plan.ts Tudo em Leite":
    "critério que o contrato pede e o registro guarda, igual em qualquer idioma",
  "finance-api.ts Acerto de café": "nome guardado no servidor: a tela mostra o do idioma",
  "finance-api.ts Acerto de gado": "nome guardado no servidor: a tela mostra o do idioma",
  "finance-api.ts Acerto de leite": "nome guardado no servidor: a tela mostra o do idioma",
  "records.tsx .arrivals li a": "endereço dos itens na página",
  "phrase.ts asdfghjklç": "sequência do teclado, para recusar frase fraca",
  "quotes-api.ts Descontos": "nome guardado no servidor: a tela mostra o do idioma",
  "time.ts America/Sao_Paulo": "fuso da fazenda",
  "today.tsx custos": "endereço",
  "today.tsx leite": "endereço",
  "today.tsx pagos": "endereço",
};

type Source = { name: string; tree: ts.SourceFile };
const parse = (name: string, code: string): Source => ({
  name,
  tree: ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true),
});
const sources = files.map((name) => parse(name, readFileSync(join(web, name), "utf8")));

const tell = ({ name, tree }: Source, node: ts.Node, what: string) =>
  `${name}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} • ${what}`;

function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** Métodos que chamam na hora a função que recebem. */
const atOnce = /^(every|filter|find|findIndex|flatMap|forEach|from|map|reduce|some|sort|toSorted)$/;

const callsAtOnce = (called: ts.Expression) =>
  ts.isPropertyAccessExpression(called) && atOnce.test(called.name.text);

/** Roda assim que a página abre? Dentro de uma função, só se ela for chamada ali mesmo. */
function inOpening(node: ts.Node) {
  for (let up = node.parent; up; up = up.parent) {
    if (!ts.isFunctionLike(up)) continue;
    let call = up.parent;
    while (ts.isParenthesizedExpression(call)) call = call.parent;
    if (!ts.isCallExpression(call)) return false;
    if (!ts.isParenthesizedExpression(call.expression) && !callsAtOnce(call.expression))
      return false;
  }
  return true;
}

const hasLetter = (text: string) => /\p{L}/u.test(text);

/** Os pedaços escritos de um texto, com ou sem partes variáveis. */
const isWritten = (
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail =>
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  ts.isTemplateHead(node) ||
  ts.isTemplateMiddle(node) ||
  ts.isTemplateTail(node);

/** Os atributos que uma pessoa sempre lê ou ouve: ali qualquer palavra é texto de tela. */
const read = ["aria-label", "aria-description", "alt", "title", "label", "hint", "placeholder"];

/** Os atributos que ninguém lê. Todos os outros, como `name` e `text`, podem levar uma frase. */
const codeAttributes = [
  ...["aria-controls", "aria-current", "aria-describedby", "aria-labelledby", "role", "scope"],
  ...["autoCapitalize", "autoComplete", "autoCorrect", "enterKeyHint", "inputMode", "type"],
  ...["className", "dir", "htmlFor", "id", "key", "lang"],
  ...["d", "href", "preserveAspectRatio", "referrerPolicy", "rel", "src", "target"],
];

const joins = [
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.PlusToken,
];

/** Onde o texto vai parar: na tela, em um lugar que ninguém lê ou em outro, que a frase denuncia. */
function placeOf(written: ts.Node): "shown" | "hidden" | "code" {
  let node = written;
  for (;;) {
    const { parent } = node;
    if (ts.isJsxAttribute(parent)) {
      const name = parent.name.getText();
      return read.includes(name) ? "shown" : codeAttributes.includes(name) ? "hidden" : "code";
    }
    if (ts.isJsxExpression(parent)) {
      if (!ts.isJsxAttribute(parent.parent)) return "shown";
    } else if (ts.isBinaryExpression(parent)) {
      if (!joins.includes(parent.operatorToken.kind)) return "code";
    } else if (ts.isConditionalExpression(parent)) {
      if (parent.condition === node) return "code";
    } else if (
      !ts.isParenthesizedExpression(parent) &&
      !ts.isTemplateSpan(parent) &&
      !ts.isTemplateExpression(parent)
    )
      return "code";
    node = parent;
  }
}

/** Chamadas que recebem um endereço dentro da página, e não uma frase. */
const selectors = ["matches", "closest", "querySelector", "querySelectorAll", "matchMedia"];

/** Nome de arquivo, tipo, erro de programação e valor comparado não são frases de tela. */
function isCode(node: ts.Node) {
  const { parent } = node;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return true;
  if (ts.isLiteralTypeNode(parent) || ts.isTemplateLiteralTypeSpan(parent)) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isElementAccessExpression(parent) || ts.isCaseClause(parent)) return true;
  if (ts.isBinaryExpression(parent) && !joins.includes(parent.operatorToken.kind))
    return parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken;
  if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression))
    if (selectors.includes(parent.expression.name.text)) return true;
  for (let up: ts.Node = node; up; up = up.parent)
    if (ts.isNewExpression(up)) return up.expression.getText() === "Error";
  return false;
}

/** Uma frase: palavras separadas, palavra com acento, reticências ou nome que começa por maiúscula. */
const isPhrase = (text: string) =>
  /\p{L}[\p{P}]?\s+[“(]?\p{L}/u.test(text) ||
  /[À-ÖØ-öø-ÿ…]/.test(text) ||
  /^\s*\p{Lu}\p{Ll}/u.test(text);

/** Tira o que o TypeScript põe em volta de um valor: `x satisfies T`, `x as T`, `(x)`. */
function bare(node: ts.Expression): ts.Expression {
  return ts.isSatisfiesExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isParenthesizedExpression(node)
    ? bare(node.expression)
    : node;
}

/** Os três idiomas de um arquivo de frases: cada `texts(…)` e as constantes `pt`, `en` e `es`. */
function versionsIn(tree: ts.SourceFile) {
  const found: (ts.Expression | undefined)[][] = [];
  const apart = new Map<string, ts.Expression>();
  walk(tree, (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "texts")
      found.push(node.arguments.map(bare));
    if (ts.isVariableDeclaration(node) && node.initializer && inOpening(node))
      if (["pt", "en", "es"].includes(node.name.getText()))
        apart.set(node.name.getText(), bare(node.initializer));
  });
  if (apart.size) found.push([apart.get("pt"), apart.get("en"), apart.get("es")]);
  return found;
}

/** Palavras de código que também existem em português. */
const codeWords = ["arroba", "decimal", "none", "note", "original", "pagar", "receber", "simular"];

/**
 * Palavras só do português. Servem para achar a palavra solta, como “celular”, que não parece frase.
 * Crescem sozinhas com as frases em português que as telas já traduzidas têm e o inglês não.
 */
const portugueseWords = (() => {
  const list = (name: string) => readFileSync(join(web, "words", name), "utf8").split("\n");
  const portuguese = new Set(list("portuguese.txt"));
  const english = new Set(list("english.txt"));
  const learn = (side: Set<string>, version: ts.Node | undefined) => {
    if (!version) return;
    walk(version, (one) => {
      if (isWritten(one) || ts.isJsxText(one))
        for (const word of one.text.match(/\p{Ll}{4,}/gu) ?? []) side.add(word);
    });
  };
  for (const { name, tree } of sources)
    if (isTextFile(name))
      for (const [pt, en] of versionsIn(tree)) {
        learn(portuguese, pt);
        learn(english, en);
      }
  return new Set([...portuguese].filter((word) => !english.has(word) && !codeWords.includes(word)));
})();

/** 1. Texto fixo no código. No arquivo de frases, é o que está fora dos três idiomas. */
function fixedTexts(source: Source) {
  const found: string[] = [];
  const translated = isTextFile(source.name) ? versionsIn(source.tree).flat() : [];
  const add = (node: ts.Node, text: string) => {
    const words = text.trim().replace(/\s+/g, " ").replace(/^· /, "");
    if (
      !Object.hasOwn(sameEverywhere, words) &&
      !Object.hasOwn(notShown, `${source.name} ${words}`)
    )
      found.push(tell(source, node, `texto fixo: “${words}”`));
  };
  const formats = ["numbers.ts", "time.ts"].includes(source.name);
  const visit = (node: ts.Node) => {
    if (translated.includes(node as ts.Expression)) return;
    look(node);
    ts.forEachChild(node, visit);
  };
  const look = (node: ts.Node) => {
    if (ts.isJsxText(node) && hasLetter(node.text)) add(node, node.text);
    if (isWritten(node) && hasLetter(node.text) && !isCode(node)) {
      const place = placeOf(node);
      if (
        place === "shown" ||
        (place === "code" && (isPhrase(node.text) || portugueseWords.has(node.text)))
      )
        add(node, node.text);
    }
    if (formats || !ts.isPropertyAccessExpression(node)) return;
    if (/^toLocale(Date|Time)?String$/.test(node.name.text) || node.expression.getText() === "Intl")
      found.push(tell(source, node, "data ou número formatado fora de numbers.ts e time.ts"));
  };
  visit(source.tree);
  return found;
}

/** Fora dos arquivos de frases, o que também responde no idioma da pessoa. */
const spoken = [
  ...["activities", "centers", "form", "missingNames", "places", "treatments", "words"],
  // F29
  ...["tellHeads"],
  ...[
    "onDay",
    "dayAtHour",
    "nameWeekday",
    "briefDay",
    "decimal",
    "saveHere",
    "workSavedHere",
    "noteSavedHere",
  ],
  ...["centsWrong", "countGone", "dayWrong", "explain", "explainText", "explainWork"],
  ...["gapOf", "herdFacts", "herdNames", "lostWork", "moreName", "nameReason", "placeOfHerd"],
  ...["shifts", "tellLot", "tellPlan", "textWrong", "vanished", "wrongHerd"],
  // F30, parte A
  ...["lackOf", "percent", "pricedBy", "tellBefore", "tellQuantity", "weigh"],
  ...[
    "allDiscounts",
    "countedIn",
    "editReasons",
    "filterWrong",
    "futureDay",
    "howMany",
    "moveKinds",
  ],
  ...["moveReasons", "nameOf", "paymentsOf", "products", "rowsOf", "settlementOf", "shareOf"],
  ...["sortOf", "tell", "tellData", "tellDays", "tellEdit", "tellGap", "tellHeld", "tellMissing"],
  ...["tellPriceDay", "tellRest"],
  // F30, parte B
  ...["status", "readPayment", "readUse", "changesOf", "tellWork", "choicesOf", "whyNot"],
  ...["tellFronts", "whyNotLinked"],
  ...["endReasons", "factsOf", "gapReasons", "kinds", "nameIn", "outcomes", "pastDayWrong"],
  ...["paying", "reasons", "receiving", "states", "statuses", "tellChange", "tellDelta", "tellDue"],
  ...["tellEndReason", "tellPayment", "tellReason", "tellRevision", "tellState", "tellStatement"],
  ...["tellUndone", "tellUse", "undoOf"],
  ...["amount", "asTyped", "count", "exampleFor", "listOf", "measure", "money", "perUnit"],
  ...["arrivalOf", "atHour", "dayOf", "hourOf", "nameDay", "nameMonth"],
];

/** 2. Uma frase lida na abertura do arquivo fica presa ao idioma em que a página abriu. */
function earlyWords(source: Source) {
  const names = new Set<string>();
  const found: string[] = [];
  walk(source.tree, (node) => {
    if (!ts.isImportDeclaration(node) || !/\.text\.js["']$/.test(node.moduleSpecifier.getText()))
      return;
    walk(node, (one) => {
      if (ts.isImportSpecifier(one) || ts.isNamespaceImport(one)) names.add(one.name.text);
    });
  });
  const speaks = (node: ts.Expression): boolean =>
    ts.isIdentifier(node)
      ? names.has(node.text) || spoken.includes(node.text)
      : ts.isPropertyAccessExpression(node) &&
        (spoken.includes(node.name.text) ||
          (ts.isIdentifier(node.expression) && names.has(node.expression.text)));
  walk(source.tree, (node) => {
    if (!ts.isCallExpression(node) || !inOpening(node)) return;
    if (speaks(node.expression))
      found.push(tell(source, node, `${node.expression.getText()}() fora de função`));
    // `kinds.map(roleName)` também lê na hora.
    if (callsAtOnce(node.expression))
      for (const given of node.arguments)
        if (speaks(given)) found.push(tell(source, given, `${given.getText()} fora de função`));
  });
  return found;
}

type Fn = ts.ArrowFunction | ts.FunctionExpression;
const isFn = (node: ts.Node): node is Fn =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node);

/** Quais entradas a frase usa, pela ordem. */
const usedInputs = (fn: Fn) =>
  fn.parameters.map(({ name }) => {
    const names = new Set<string>();
    walk(name, (node) => ts.isBindingElement(node) && names.add(node.name.getText()));
    if (ts.isIdentifier(name)) names.add(name.text);
    let used = false;
    walk(fn.body, (node) => {
      if (ts.isIdentifier(node) && names.has(node.text)) used = true;
    });
    return used;
  });

/** Só o que se lê, com o lugar das partes variáveis. */
function readable(node: ts.Expression) {
  const parts: string[] = [];
  walk(node, (one) => {
    if (ts.isJsxText(one)) parts.push(one.text.trim().replace(/\s+/g, " "));
    if (isWritten(one) && placeOf(one) !== "hidden") parts.push(one.text);
  });
  return parts.join("{}");
}

/** 3 e 4. As três versões de cada frase, lado a lado. */
function compareTexts(source: Source, equal: string[] = []) {
  const found: string[] = [];
  const compare = (path: string, pt: ts.Expression, en: ts.Expression, es: ts.Expression) => {
    const versions = { inglês: en, espanhol: es };
    if (ts.isObjectLiteralExpression(pt)) {
      const read = (node: ts.Expression) =>
        new Map(
          ts.isObjectLiteralExpression(node)
            ? node.properties
                .filter((one) => ts.isPropertyAssignment(one))
                .map((one) => [one.name.getText(), bare(one.initializer)] as const)
            : [],
        );
      for (const node of [pt, en, es])
        for (const one of ts.isObjectLiteralExpression(node) ? node.properties : [])
          if (!ts.isPropertyAssignment(one))
            found.push(tell(source, one, `“${one.getText()}” não está no modo chave: valor`));
      const keys = read(pt);
      const [inEnglish, inSpanish] = [read(en), read(es)];
      for (const [language, node] of Object.entries(versions)) {
        const others = read(node);
        for (const key of keys.keys())
          if (!others.has(key))
            found.push(tell(source, node, `falta ${path}${key} em ${language}`));
        for (const [key, extra] of others)
          if (!keys.has(key)) found.push(tell(source, extra, `sobra ${path}${key} em ${language}`));
      }
      for (const [key, value] of keys) {
        const [other, another] = [inEnglish.get(key), inSpanish.get(key)];
        if (other && another) compare(`${path}${key}.`, value, other, another);
      }
      return;
    }
    if (ts.isArrayLiteralExpression(pt)) {
      const at = (node: ts.Expression, index: number) =>
        ts.isArrayLiteralExpression(node) ? node.elements[index] : undefined;
      pt.elements.forEach((value, index) => {
        const [other, another] = [at(en, index), at(es, index)];
        if (other && another) compare(`${path}${index}.`, bare(value), bare(other), bare(another));
        else found.push(tell(source, value, `falta ${path}${index} em um idioma`));
      });
      return;
    }
    const name = path.slice(0, -1);
    if (isFn(pt)) {
      const used = usedInputs(pt);
      for (const [language, node] of Object.entries(versions)) {
        const others = isFn(node) ? usedInputs(node) : [];
        for (let index = 0; index < Math.max(used.length, others.length); index += 1)
          if ((used[index] ?? false) !== (others[index] ?? false))
            found.push(
              tell(source, node, `parte variável ${index + 1} de ${name} não bate em ${language}`),
            );
      }
    }
    const text = readable(pt);
    if (!hasLetter(text) || Object.hasOwn(sameEverywhere, text)) return;
    if (text === readable(en)) found.push(tell(source, en, `${name} igual em inglês: “${text}”`));
    if (text === readable(es)) equal.push(tell(source, es, `${name}: “${text}”`));
  };
  for (const [pt, en, es] of versionsIn(source.tree)) {
    for (const one of [pt, en, es])
      if (one && !ts.isObjectLiteralExpression(one))
        found.push(tell(source, one, `“${one.getText()}” não é um objeto escrito ali`));
    if (pt && en && es) compare("", pt, en, es);
    else found.push(tell(source, pt ?? en ?? es ?? source.tree, "falta a versão de um idioma"));
  }
  return found;
}

test("F28-CA12 • nenhum texto de tela fica fixo no código das telas já traduzidas", () => {
  const found = sources.filter(({ name }) => !pending.includes(name)).flatMap(fixedTexts);
  expect(found).toEqual([]);
});

test("F28-CA12 • a lista do que falta só tem arquivo que existe, em uma fatia só, e ainda sem tradução", () => {
  expect(pending.filter((name, index) => pending.indexOf(name) !== index)).toEqual([]);
  expect(pending.filter((name) => !files.includes(name))).toEqual([]);
  const done = sources.filter((one) => pending.includes(one.name) && !fixedTexts(one).length);
  expect(done.map(({ name }) => name)).toEqual([]);
});

test("F28-CA12 • as frases só se leem na hora de aparecer", () => {
  expect(sources.flatMap(earlyWords)).toEqual([]);
});

test("F28-CA12 • as três versões têm as mesmas chaves e partes variáveis, e o inglês não repete o português", () => {
  const equal: string[] = [];
  expect(sources.flatMap((one) => compareTexts(one, equal))).toEqual([]);
  // Muita palavra é a mesma nas duas línguas. A lista é para o QA ler, e não uma falha.
  const place = join(web, "../test-results");
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, "espanhol-igual.txt"), `${equal.join("\n")}\n`);
});

test("F28-SI13 • nenhuma tela escreve marcação pronta, e a página pede para não ser traduzida", () => {
  const raw = sources.filter(({ tree }) => tree.text.includes("dangerouslySetInnerHTML"));
  expect(raw.map(({ name }) => name)).toEqual([]);
  expect(readFileSync(join(web, "index.html"), "utf8")).toContain(
    '<html lang="pt-BR" translate="no">',
  );
});

// biome-ignore-start lint/suspicious/noTemplateCurlyInString: é o código do defeito plantado.
test.each([
  [
    "texto no elemento",
    "const A = () => (\n  <p>\n    Salvar\n  </p>\n);",
    "tela.tsx:3 • texto fixo: “Salvar”",
  ],
  [
    "nome para o leitor de tela",
    'const A = () => <a\n  aria-label="voltar" />;',
    "tela.tsx:2 • texto fixo: “voltar”",
  ],
  [
    "rótulo que muda",
    'const A = () => <F label={busy ? "salvando" : t.save} />;',
    "tela.tsx:1 • texto fixo: “salvando”",
  ],
  ["dica", 'const A = () => <F hint="em kg" />;', "tela.tsx:1 • texto fixo: “em kg”"],
  ["texto alternativo", 'const A = () => <img alt="vaca" />;', "tela.tsx:1 • texto fixo: “vaca”"],
  [
    "exemplo no campo",
    'const A = () => <F placeholder="nome" />;',
    "tela.tsx:1 • texto fixo: “nome”",
  ],
  ["título", 'const A = () => <F title="lote" />;', "tela.tsx:1 • texto fixo: “lote”"],
  [
    "frase em função",
    'const a = 1;\nconst f = () => "Confira o dia.";',
    "tela.tsx:2 • texto fixo: “Confira o dia.”",
  ],
  [
    "frase com dados",
    "const f = (n: number) => `Faltam ${n}`;",
    "tela.tsx:1 • texto fixo: “Faltam”",
  ],
  [
    "palavra solta",
    'const f = () => (small ? "celular" : "x");',
    "tela.tsx:1 • texto fixo: “celular”",
  ],
  [
    "data por conta própria",
    'const f = (d: Date) =>\n  d.toLocaleDateString("pt-BR");',
    "tela.tsx:2 • data ou número formatado fora de numbers.ts e time.ts",
  ],
  [
    "botão que diz o que faz",
    'const A = () => <End name="Guardar gasto" doing={t.doing} />;',
    "tela.tsx:1 • texto fixo: “Guardar gasto”",
  ],
  [
    "botão que trabalha",
    'const A = () => <End name={t.name}\n  doing="Guardando o gasto…" />;',
    "tela.tsx:2 • texto fixo: “Guardando o gasto…”",
  ],
  [
    "frase em atributo com outro nome",
    'const A = () => <X text="Com sinal, feche o aplicativo e abra de novo." />;',
    "tela.tsx:1 • texto fixo: “Com sinal, feche o aplicativo e abra de novo.”",
  ],
  [
    "título de um grupo de campos",
    'const A = () => <X legend="Qual lote?" />;',
    "tela.tsx:1 • texto fixo: “Qual lote?”",
  ],
  [
    "nota ao lado do campo",
    'const A = () => <X note={late ? "Falta o peso" : t.note} />;',
    "tela.tsx:1 • texto fixo: “Falta o peso”",
  ],
  [
    "parte de uma frase",
    'const A = () => <X about="do lote" />;',
    "tela.tsx:1 • texto fixo: “do lote”",
  ],
  [
    "palavra solta em atributo",
    'const A = () => <X unit="sacas" />;',
    "tela.tsx:1 • texto fixo: “sacas”",
  ],
])("F28-CA12 • defeito plantado, %s: a conferência diz arquivo e linha", (_, code, told) => {
  expect(fixedTexts(parse("tela.tsx", code))).toEqual([told]);
});

test("F28-CA12 • endereço, tipo, classe e erro de programação não são texto de tela", () => {
  const code = `import x from "./Meu arquivo.js";
type Papel = "Gestão da fazenda";
const A = () => <a className="Lista grande" href="#/anotar" key="Um dois">{t.save}</a>;
const B = () => <Entry kind="milk" state="open" name="quantity" id="Lote um" type="text" />;
const f = (key: string) => { if (key === "Enter") throw new Error("Falta a entrada."); };`;
  expect(fixedTexts(parse("tela.tsx", code))).toEqual([]);
});

test.each([
  ["words()", 'import { words } from "./a.text.js";\nconst t = words();', "words() fora de função"],
  [
    "words() com outro nome",
    'import { words as common } from "./a.text.js";\nconst names = [common().a];',
    "common() fora de função",
  ],
  [
    "outra função do arquivo de frases",
    'import { roleName } from "./account.text.js";\nconst name = roleName("field");',
    "roleName() fora de função",
  ],
  [
    "o arquivo de frases inteiro",
    'import * as t from "./a.text.js";\nconst name = t.words().a;',
    "t.words() fora de função",
  ],
  [
    "a frase de cada item de uma lista",
    'import { roleName } from "./account.text.js";\nconst names = roles.map((one) => roleName(one));',
    "roleName() fora de função",
  ],
  [
    "a função entregue a uma lista",
    'import { roleName } from "./account.text.js";\nconst names = roles.map(roleName);',
    "roleName fora de função",
  ],
  [
    "o nome das categorias",
    'import { centers } from "./expense-fields.js";\nconst names = Object.entries(centers());',
    "centers() fora de função",
  ],
  [
    "o nome das atividades",
    'import { activities } from "./lots-api.js";\nconst { milk } = activities();',
    "activities() fora de função",
  ],
  [
    "as palavras de um formulário",
    'import { milk } from "./trade-milk.js";\nconst { title } = milk.form();',
    "milk.form() fora de função",
  ],
  [
    "um valor já escrito",
    'import { money } from "./numbers.js";\nconst most = money(100);',
    "money() fora de função",
  ],
])("F28-CA12 • defeito plantado, %s na abertura do arquivo", (_, code, told) => {
  expect(earlyWords(parse("tela.tsx", code))).toEqual([`tela.tsx:2 • ${told}`]);
});

test("F28-CA12 • a frase lida dentro de uma função passa", () => {
  const code = `import { roleName, words } from "./a.text.js";
import { activities } from "./lots-api.js";
const f = () => words().a;
const g = () => roles.map((one) => roleName(one));
const h = { form: () => ({ title: words().title }), names: () => activities() };`;
  expect(earlyWords(parse("tela.tsx", code))).toEqual([]);
});

test.each([
  [
    "falta uma chave",
    '{ a: "um", b: "dois" }',
    '{ a: "one" }',
    '{ a: "uno", b: "dos" }',
    "falta b em inglês",
  ],
  [
    "sobra uma chave",
    '{ a: "um" }',
    '{ a: "one", c: "three" }',
    '{ a: "uno" }',
    "sobra c em inglês",
  ],
  [
    "sobra uma parte variável",
    "{ a: () => `notas` }",
    "{ a: () => `notes` }",
    "{ a: (n) => `${n} notas` }",
    "parte variável 1 de a não bate em espanhol",
  ],
  [
    "falta uma parte variável",
    "{ a: (n) => `${n} notas` }",
    "{ a: () => `notes` }",
    "{ a: (n) => `${n} apuntes` }",
    "parte variável 1 de a não bate em inglês",
  ],
  [
    "a parte variável é outra",
    "{ a: (n, one) => `${n} notas` }",
    "{ a: (n, one) => `${one} notes` }",
    "{ a: (n) => `${n} apuntes` }",
    "parte variável 1 de a não bate em inglês",
  ],
  [
    "inglês igual ao português",
    '{ a: { b: "Salvar" } }',
    '{ a: { b: "Salvar" } }',
    '{ a: { b: "Guardar" } }',
    "a.b igual em inglês: “Salvar”",
  ],
])("F28-CA12 • defeito plantado, %s: a conferência diz arquivo e linha", (_, pt, en, es, told) => {
  const line = told.endsWith("espanhol") ? 4 : 3;
  const code = `export const words = texts(\n  ${pt},\n  ${en},\n  ${es},\n);`;
  expect(compareTexts(parse("tela.text.ts", code))[0]).toBe(`tela.text.ts:${line} • ${told}`);
});

// biome-ignore-end lint/suspicious/noTemplateCurlyInString: é o código do defeito plantado.

test.each([
  [
    "marcação igual em inglês",
    `texts(
  { a: () => <p>Confira o dia.</p> },
  { a: () => <p>Confira o dia.</p> },
  { a: () => <p>Revise el día.</p> },
);`,
    "tela.text.tsx:3 • a igual em inglês: “Confira o dia.”",
  ],
  [
    "constante ao lado igual em inglês",
    `const pt = { x: "Conta fechada" };
const en = { x: "Conta fechada" };
const es = { x: "Cuenta cerrada" };
texts({ a: (k) => pt[k] }, { a: (k) => en[k] }, { a: (k) => es[k] });`,
    "tela.text.tsx:2 • x igual em inglês: “Conta fechada”",
  ],
  [
    "constante ao lado sem um idioma",
    `const pt = { x: "Conta fechada" };
const en = { x: "Closed account" };`,
    "tela.text.tsx:1 • falta a versão de um idioma",
  ],
  [
    "idiomas escritos em outro lugar",
    'texts(first, { a: "one" }, { a: "uno" });',
    "tela.text.tsx:1 • “first” não é um objeto escrito ali",
  ],
  [
    "frases que vêm de outro objeto",
    'texts({ ...shared, a: "um" }, { a: "one" }, { a: "uno" });',
    "tela.text.tsx:1 • “...shared” não está no modo chave: valor",
  ],
])("F28-CA12 • defeito plantado, %s: a conferência diz arquivo e linha", (_, code, told) => {
  expect(compareTexts(parse("tela.text.tsx", code))).toEqual([told]);
});

test("F28-CA12 • defeito plantado: idiomas passados por nome, com o inglês igual", () => {
  const code = `const pt = { x: "Conta fechada" };
const en = { x: "Conta fechada" };
const es = { x: "Cuenta cerrada" };
texts(pt, en, es);`;
  const told = compareTexts(parse("tela.text.ts", code));
  expect(told).toContain("tela.text.ts:4 • “en” não é um objeto escrito ali");
  expect(told).toContain("tela.text.ts:2 • x igual em inglês: “Conta fechada”");
});

test("F28-CA12 • defeito plantado: frase de um idioma só no arquivo de frases", () => {
  const code = `export const words = texts({ a: "Guardar tudo" }, { a: "Save all" }, { a: "Todo" });
export const other = () => "Confira o dia.";`;
  expect(fixedTexts(parse("tela.text.ts", code))).toEqual([
    "tela.text.ts:2 • texto fixo: “Confira o dia.”",
  ]);
});

test("F28-CA12 • classe e endereço iguais não contam como frase repetida", () => {
  const code =
    'texts({ a: () => <b className="total">Soma</b> }, { a: () => <b className="total">Total sum</b> }, { a: () => <b className="total">Suma</b> });';
  expect(compareTexts(parse("tela.text.tsx", code))).toEqual([]);
  const same = code.replace("Total sum", "Soma");
  expect(compareTexts(parse("tela.text.tsx", same))).toEqual([
    "tela.text.tsx:1 • a igual em inglês: “Soma”",
  ]);
});

test("F28-CA12 • o que é igual com motivo passa, e o espanhol igual vai para a lista do QA", () => {
  const equal: string[] = [];
  const code =
    'texts({ a: "kg", b: "Entrar" }, { a: "kg", b: "Sign in" }, { a: "kg", b: "Entrar" });';
  expect(compareTexts(parse("tela.text.ts", code), equal)).toEqual([]);
  expect(equal).toEqual(["tela.text.ts:1 • b: “Entrar”"]);
});

test("F28-CA12 • falta, sobra e troca de tipo também não compilam", () => {
  // @ts-expect-error: falta `b` em inglês.
  texts({ a: "um", b: "dois" }, { a: "one" }, { a: "uno", b: "dos" });
  // @ts-expect-error: sobra `c` em espanhol.
  texts({ a: "um" }, { a: "one" }, { a: "uno", c: "tres" });
  // @ts-expect-error: a frase com dado virou texto simples.
  texts({ a: (n: number) => `${n}` }, { a: "one" }, { a: (n) => `${n}` });
  expect(basename(web)).toBe("web");
});
