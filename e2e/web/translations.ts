import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type BrowserContext, expect, type Page, type Request, test } from "@playwright/test";
import ts from "typescript";
import { people } from "./farm.js";
import type { Language } from "./languages.js";

// Em cada situação que os testes de tela já visitam em português, a mesma tela em inglês e em
// espanhol. A troca chega como a de outra aba: não toca na tela, no foco nem no que foi digitado.
// `IDIOMAS=en,es` liga esta passada, que então vale no lugar da conferência em português.

export const asked = (process.env.IDIOMAS ?? "").split(",").filter(Boolean) as Language[];

const order = ["pt-BR", "en", "es"] as const satisfies Language[];
const web = join(import.meta.dirname, "../../web");

const invented = () => Object.values(people).map(({ person }) => person.id);
/** Troca o idioma da tela aberta, seja de quem for. Com o banco de verdade, `ids` diz de quem. */
export async function put(page: Page, one: Language, ids = invented()) {
  const chosen = { language: one, sent: true };
  const kept = { last: one, people: Object.fromEntries(ids.map((id) => [id, chosen])) };
  await page.evaluate(
    (newValue) =>
      dispatchEvent(new StorageEvent("storage", { key: "fazenda-diaria:idioma", newValue })),
    JSON.stringify(kept),
  );
  await expect(page.locator("html")).toHaveAttribute("lang", one);
}

type Phrases = { pieces: Set<string>; words: Set<string> };
const wordsOf = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];

/** Os pedaços fixos de cada frase dos arquivos de texto, por idioma, e as palavras deles. */
async function readPhrases() {
  const found = order.map((): Phrases => ({ pieces: new Set(), words: new Set() }));
  for (const file of (await readdir(web)).filter((name) => /\.text\.tsx?$/.test(name))) {
    const code = await readFile(join(web, file), "utf8");
    const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    const named = new Map<string, ts.Node>();
    const collect = (node: ts.Node, into: Phrases) => {
      const fixed =
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node);
      const text = fixed ? node.text.replace(/\s+/g, " ").trim() : "";
      if (/\p{L}/u.test(text)) into.pieces.add(text);
      for (const word of wordsOf(text)) into.words.add(word);
      node.forEachChild((child) => collect(child, into));
    };
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.initializer)
        named.set(node.name.getText(), node.initializer);
      if (ts.isCallExpression(node) && node.expression.getText() === "texts")
        node.arguments.forEach((given, at) => {
          const into = found[at];
          if (into) collect(named.get(given.getText()) ?? given, into);
        });
      else node.forEachChild(visit);
    };
    visit(tree);
  }
  // Os dias da semana e os meses vêm do navegador.
  for (const [at, one] of order.entries())
    for (const length of ["long", "short"] as const)
      for (let month = 0; month < 12; month += 1)
        for (const word of wordsOf(
          new Date(2026, month, 1 + month).toLocaleDateString(one, {
            weekday: length,
            month: length,
          }),
        ))
          found[at]?.words.add(word);
  // De cada idioma: as palavras que ele tem, e as frases que só os outros dois têm.
  const only = (one: Phrases) => {
    const mine = [...one.pieces];
    const foreign = found
      .filter((other) => other !== one)
      .flatMap(({ pieces }) => [...pieces])
      .filter((piece) => /\s/.test(piece) && !mine.some((own) => own.includes(piece)));
    return { words: one.words, foreign: foreign.map((piece) => piece.toLowerCase()) };
  };
  const [portuguese, english, spanish] = found as [Phrases, Phrases, Phrases];
  return { "pt-BR": only(portuguese), en: only(english), es: only(spanish) };
}
let phrases: ReturnType<typeof readPhrases> | undefined;

/** O nome que o servidor dá à parcela a receber de um acerto. Ninguém o escreveu. */
const settled = /^acerto de (café|gado|leite)$/i;
/** O texto deste campo é do sistema, embora venha do servidor: a tela o escreve no idioma dela. */
function isMade(from: object, name: string, value: unknown) {
  if (name === "source" || name === "credit") return "sample" in from && from.sample === true;
  if (name !== "category") return false;
  // Na consulta das contas vai o nome guardado no servidor, e não o que a pessoa digitou.
  if ("limit" in from) return settled.test(String(value));
  return "kind" in from && (from.kind === "receivable" || from.kind === "received");
}

const known = new WeakMap<BrowserContext, Set<string>>();
/**
 * O que a tela mostra e não é do sistema: nomes, lugares e textos que o servidor mandou. `field` é o
 * nome do campo do contrato em que o texto veio.
 */
export function learn(context: BrowserContext, value: unknown, field = "") {
  const mine = known.get(context) ?? new Set<string>();
  known.set(context, mine);
  if (typeof value === "string") {
    // Código do contrato, como `beef`, não é texto de ninguém. A categoria é sempre de quem escreveu,
    // mesmo com uma palavra só: “adubo”.
    if (/\p{L}/u.test(value) && (field === "category" || !/^[a-z_-]+$|^[A-Z_]+$/.test(value)))
      mine.add(plain(value));
  } else if (typeof value === "object" && value)
    for (const [name, part] of Object.entries(value))
      if (!isMade(value, name, part)) learn(context, part, name);
}
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

const typed = new WeakMap<BrowserContext, Set<string>>();
/** Guarda o que as pessoas digitam nas abas deste navegador, mesmo antes de enviar. Senha não. */
export async function watch(context: BrowserContext) {
  if (typed.has(context)) return;
  const mine = new Set<string>();
  typed.set(context, mine);
  await context.exposeFunction("digitou", (before: string, now: string) => {
    // Letra por letra, só o texto inteiro interessa.
    if (now.startsWith(before) || before.startsWith(now)) mine.delete(plain(before));
    if (/\p{L}/u.test(now)) mine.add(plain(now));
  });
  await context.addInitScript(() => {
    const last = new WeakMap<EventTarget, string>();
    addEventListener(
      "input",
      ({ target }) => {
        const text = target instanceof HTMLInputElement && target.type === "text";
        if (!target || !(text || target instanceof HTMLTextAreaElement)) return;
        const { value } = target as HTMLInputElement;
        (window as unknown as Watched).digitou(last.get(target) ?? "", value);
        last.set(target, value);
      },
      true,
    );
  });
}
type Watched = { digitou: (before: string, now: string) => void };

/**
 * O texto que a tela marca como de uma pessoa, com `lang=""`, e que ninguém escreveu: não está nos
 * dados inventados nem foi digitado. É frase do sistema, que assim escapa da troca de idioma.
 */
async function unwritten(page: Page) {
  const marked = await page.evaluate(() => {
    const texts = new Set<string>();
    for (const element of document.querySelectorAll('[lang=""], [lang=""] *')) {
      for (const name of ["aria-label", "title", "placeholder", "alt"])
        texts.add(element.getAttribute(name) ?? "");
      if (element.matches("input, textarea, select")) continue;
      for (const child of element.childNodes) if (child instanceof Text) texts.add(child.data);
    }
    return [...texts];
  });
  const context = page.context();
  const written = [
    ...Object.values(people).map(({ person }) => person.alias),
    ...(known.get(context) ?? []),
    ...(typed.get(context) ?? []),
  ].sort((a, b) => b.length - a.length);
  return marked.map(plain).filter((text) => {
    if (!/\p{L}/u.test(text)) return false;
    // Um trecho do texto de alguém, como o começo da anotação, também é dele.
    const part = plain(text.replace(/^[“…]+|[”…]+$/g, ""));
    if (written.some((one) => one.includes(part))) return false;
    return /\p{L}/u.test(written.reduce((left, one) => left.replace(whole(one), "•"), text));
  });
}

/** Confere que todo texto marcado como de uma pessoa é mesmo de alguém. */
export const allWritten = async (page: Page, name: string) =>
  expect
    .soft(await unwritten(page), `${name}: texto marcado como da pessoa que ninguém escreveu`)
    .toEqual([]);

const unread = 'script, style, textarea, [lang=""]';
/** Tudo que se vê ou se ouve na página, menos o que uma pessoa escreveu, e o que está nos campos. */
const read = (page: Page, skip: string = unread) =>
  page.evaluate((skip) => {
    const texts = new Set<string>([document.title]);
    const spoken = ["aria-label", "title", "placeholder", "alt", "aria-roledescription"];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    for (let at: Node | null = walker.currentNode; at; at = walker.nextNode()) {
      const element = at instanceof Element ? at : at.parentElement;
      if (!element || element.closest(skip)) continue;
      if (at instanceof Text) texts.add(at.data);
      if (at instanceof Element) for (const name of spoken) texts.add(at.getAttribute(name) ?? "");
    }
    // Uma linha é o maior pedaço da tela que tem texto próprio: o parágrafo, e não cada negrito dele.
    const lines: string[] = [];
    const collect = (element: Element) => {
      if (element.matches(skip)) return;
      const own = [...element.childNodes].some(
        (child) => child instanceof Text && child.data.trim() !== "",
      );
      if (own) lines.push(element.textContent ?? "");
      else for (const child of element.children) collect(child);
    };
    collect(document.querySelector("main") ?? document.body);
    return {
      texts: [...texts].map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean),
      lines: lines.filter((line) => /\d/.test(line)),
      fields: Array.from(document.querySelectorAll("input, textarea, select"), (field) =>
        field instanceof HTMLInputElement && /checkbox|radio/.test(field.type)
          ? String(field.checked)
          : (field as HTMLInputElement).value,
      ),
      focus: document.activeElement?.id || document.activeElement?.tagName,
    };
  }, skip);
type Shown = Awaited<ReturnType<typeof read>>;

/**
 * Os números de cada linha, sem o jeito de escrever de cada idioma. A ordem na frase pode mudar. O
 * inglês e o espanhol explicam a arroba, “arrobas (15 kg)”: esse 15 é da explicação, não da conta.
 */
const numbersOf = ({ lines }: Pick<Shown, "lines">, one: Language) =>
  lines.flatMap((line) => {
    const plain =
      one === "en"
        ? line
            .replace(/(\d{1,2}):(\d\d)\s?([AP])M/g, (_, hour, minute, half) =>
              [(Number(hour) % 12) + (half === "P" ? 12 : 0), minute].join(":"),
            )
            .replace(/(?<=\d),(?=\d{3})/g, "")
        : line
            // Na data curta o português escreve o mês em número, “08/06”, e o inglês em letra, “Jun 8”.
            .replace(/\b(\d\d)\/\d\d\b/g, "$1")
            .replace(/(\d{1,2})h(\d\d)?/g, (_, hour, minute = "00") => `${hour}:${minute}`)
            .replace(/(?<=\d)\.(?=\d{3})/g, "")
            .replace(/(?<=\d),(?=\d)/g, ".");
    const counted = plain.replace(/(arrobas?)\s\(15\skg[^)\d]*\)/gi, "$1");
    const numbers = counted.match(/\d+(?:\.\d+)?/g)?.map(Number);
    return numbers ? [numbers.sort((a, b) => a - b).join(" ")] : [];
  });

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const whole = (text: string) =>
  new RegExp(`(?<![\\p{L}\\d])${literal(text)}(?![\\p{L}\\d])`, "giu");

/** O que não é do idioma pedido: palavra que nenhuma frase dele tem, frase de outro ou chave à vista. */
async function strange(page: Page, shown: Shown, one: Language) {
  phrases ??= readPhrases();
  const { words, foreign } = (await phrases)[one];
  // Os nomes maiores saem primeiro: “Lote A” dentro de “Lote A, Sítio Boa Vista”.
  const names = [...(known.get(page.context()) ?? [])]
    .concat(Object.values(people).map(({ person }) => person.alias))
    .sort((a, b) => b.length - a.length);
  // Nomes próprios que são iguais nos três idiomas: o produto, as línguas e quem publica os preços.
  const own = new Set("fazenda diária português english español cccv incaper sispreço".split(" "));
  return shown.texts.flatMap((text) => {
    const rest = names.reduce((left, name) => left.replace(whole(name), "•"), text);
    const odd = wordsOf(rest).filter((word) => !words.has(word) && !own.has(word));
    const low = rest.toLowerCase();
    const borrowed = foreign.filter((piece) => low.includes(piece) && whole(piece).test(rest));
    const keys = rest.match(/undefined|\[object|=>|\{\w*\}|\bNaN\b|\b[a-z]+\.[a-z]+[A-Z]?\w*\b/g);
    return odd.length || borrowed.length || keys
      ? [`“${text}”: ${[...odd, ...borrowed, ...(keys ?? [])].join(" · ")}`]
      : [];
  });
}

/**
 * A mesma tela conferida em dois idiomas a mais leva o triplo do tempo. O teste ganha esse prazo, e o
 * pedido que ele segura no caminho também: sem isso o aplicativo desiste da resposta no meio da volta.
 */
export async function patient(context: BrowserContext) {
  if (asked.length === 0) return;
  test.slow();
  await context.addInitScript(() => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (time) => real(time * 6);
  });
}

/** O que não muda com o idioma, porque foi escolhido antes: a frase sorteada para o aparelho. */
const chosen = `${unread}, .suggestion .words`;

/** A diferença que sumiu na releitura fica escrita em `releituras.md`, na pasta do teste. */
const reread = (line: string) => appendFile(test.info().outputPath("releituras.md"), `- ${line}\n`);

/**
 * Os números da tela em um idioma e em português. A tela pode receber uma resposta, ou refazer um
 * envio, entre as duas leituras: a diferença só vale se continua em três releituras seguidas.
 */
async function bothNumbers(page: Page, name: string, one: Language, shown: Shown, before: Shown) {
  const first = [numbersOf(shown, one), numbersOf(before, "pt-BR")] as const;
  let [mine, portuguese] = first;
  for (let again = 0; again < 3 && mine.join("|") !== portuguese.join("|"); again += 1) {
    await put(page, "pt-BR");
    portuguese = numbersOf(await read(page, chosen), "pt-BR");
    await put(page, one);
    mine = numbersOf(await read(page, chosen), one);
  }
  if (mine !== first[0]) {
    const [was, sought] = first.map((lines) => lines.join(" | "));
    await reread(
      `${name}, em “${one}”: ${was}; em português: ${sought}; depois: ${mine.join(" | ")}`,
    );
  }
  return { mine, portuguese };
}

/** Passa a tela parada pelos outros idiomas, confere cada um com `look` e volta ao português. */
export async function inEach(page: Page, name: string, look: (name: string) => Promise<void>) {
  const before = await read(page, chosen);
  for (const one of asked) {
    await put(page, one);
    const shown = await read(page, chosen);
    expect
      .soft(await strange(page, shown, one), `${name}, em “${one}”: texto de fora do idioma`)
      .toEqual([]);
    const { mine, portuguese } = await bothNumbers(page, name, one, shown, before);
    expect.soft(mine, `${name}, em “${one}”: os mesmos números do português`).toEqual(portuguese);
    expect.soft(shown.focus, `${name}, em “${one}”: o foco`).toBe(before.focus);
    await look(`${name}-${one}`);
  }
  await put(page, "pt-BR");
  let [first, after] = [before, await read(page, chosen)];
  // Resposta que chega no meio traz campo novo. A ida e volta se repete, já com ele na tela.
  if (after.fields.length > first.fields.length) {
    await reread(
      `${name}, campos: ${first.fields.join(" | ")}; depois: ${after.fields.join(" | ")}`,
    );
    first = after;
    for (const one of [...asked, "pt-BR"] as const) await put(page, one);
    after = await read(page, chosen);
  }
  expect.soft(after.fields, `${name}: os campos depois da volta`).toEqual(first.fields);
}

/** Uma tela que o teste já pôs em um idioma: nada nela é de outro. */
export async function onlyIn(page: Page, one: Language, name: string) {
  expect.soft(await strange(page, await read(page), one), `${name}, em “${one}”`).toEqual([]);
  await allWritten(page, `${name}, em “${one}”`);
}

/**
 * Abre cada endereço, espera a tela parar e confere que nada nela é de outro idioma. A lista do que
 * abriu, com o título de cada tela, fica em `telas.md`, na pasta do teste.
 */
export async function tour(
  page: Page,
  one: Language,
  places: readonly string[],
  look: (hash: string) => Promise<void> = async () => {},
) {
  const asking = new Set<Request>();
  const answered = (request: Request) => void asking.delete(request);
  page.on("request", (request) => asking.add(request));
  page.on("requestfinished", answered);
  page.on("requestfailed", answered);
  const opened: string[] = [];
  for (const hash of new Set(places)) {
    // A tela de antes ainda está ali até o endereço mudar.
    await page.evaluate(
      (to) =>
        new Promise<void>((done) => {
          if (location.hash === to) return done();
          addEventListener("hashchange", () => requestAnimationFrame(() => done()), { once: true });
          location.assign(to);
        }),
      hash,
    );
    const title = page.getByRole("heading", { level: 1 });
    await expect(title, hash).toBeVisible();
    // Parou: nada a caminho do servidor, e o mesmo texto em duas leituras.
    let before = "";
    await expect
      .poll(
        async () => {
          const now = await page.getByRole("main").innerText();
          const same = now === before && asking.size === 0;
          before = now;
          return same;
        },
        { message: `${hash} parou de mudar`, intervals: [300] },
      )
      .toBe(true);
    await look(hash);
    await onlyIn(page, one, hash);
    opened.push(`- \`${hash}\`: ${await title.innerText()}`);
  }
  const info = test.info();
  const report = [
    `## ${info.title}`,
    "",
    `${opened.length} telas abertas em “${one}”`,
    "",
    ...opened,
  ];
  await writeFile(info.outputPath("telas.md"), `${report.join("\n")}\n`);
}

/**
 * O que a página mostra, anuncia ou põe no título e não é frase: quais destes textos plantados ela
 * tem, e cada número, já sem o jeito de escrever do idioma.
 */
export async function dataOn(page: Page, one: Language, planted: string[]) {
  const { texts } = await read(page, "script, style");
  const numbers = numbersOf({ lines: texts }, one).flatMap((line) => line?.split(" ") ?? []);
  return {
    planted: planted.filter((text) => texts.some((shown) => shown.includes(text))),
    numbers: numbers.sort(),
  };
}

/** Com a API de verdade, o que ela manda também não é do sistema. */
export async function hear(context: BrowserContext) {
  context.on("response", async (response) => {
    if (!response.ok() || !new URL(response.url()).pathname.startsWith("/api/")) return;
    learn(context, await response.json().catch(() => null));
  });
  await watch(context);
}
