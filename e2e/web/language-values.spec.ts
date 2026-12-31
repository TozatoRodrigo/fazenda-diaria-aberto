import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { type Farm, isStored, note, people, sent, simulate, type Who } from "./farm.js";
import { entryId, milking } from "./farm-entries.js";
import { spent } from "./farm-finance.js";
import { lots } from "./farm-lots.js";
import { all, change, inside, type Language, toAccount, told, visit } from "./languages.js";
import { slow } from "./screen.js";

// Trocar de idioma não perde nem muda nada: o que está escrito, onde a pessoa está e cada número. Os
// campos se acham pelo lugar, porque os nomes das telas de trabalho se traduzem na F29 e na F30.
test.describe.configure({ timeout: 90_000 });

const example = {
  "pt-BR": "Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.",
  en: "Type 1,500 for one thousand five hundred, or 1.5 for one and a half.",
  es: "Escriba 1.500 para mil quinientos, o 1,5 para uno y medio.",
} as const satisfies Record<Language, string>;
/** O exemplo do campo de número inteiro, em que não cabe um e meio. */
const inWhole = {
  "pt-BR": "Escreva 1.500 para mil e quinhentos.",
  en: "Type 1,500 for one thousand five hundred.",
  es: "Escriba 1.500 para mil quinientos.",
} as const satisfies Record<Language, string>;

type Start = { who?: Who; one?: Language; fill?: (farm: Farm) => void };
/** Abre às 16h35 de 8 de junho na fazenda. No navegador dos testes já são 19h35. */
async function start(context: BrowserContext, page: Page, hash: string, options: Start = {}) {
  const { who = "lia", one = "pt-BR", fill = () => {} } = options;
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  if (one !== "pt-BR") farm.languages[who] = one;
  fill(farm);
  await page.goto(`/${hash}`);
  await inside(page, who, one);
  return farm;
}

/** A segunda aba, parada em Conta, de onde se troca o idioma sem tocar na primeira. */
async function beside(context: BrowserContext, page: Page, one: Language = "pt-BR") {
  const other = await context.newPage();
  await other.goto("/#/conta");
  await expect(other.locator(".languages")).toBeVisible(slow);
  await toAccount(other, one);
  await page.bringToFront();
  return async (next: Language) => {
    await change(other, next);
    await page.bringToFront();
    await expect(page.locator("html")).toHaveAttribute("lang", next);
  };
}

const main = (page: Page) => page.getByRole("main");
const submit = (page: Page) => main(page).locator("button[type=submit]").last();
const quantity = (page: Page) => page.locator("#quantity");
const bodies = (farm: Farm, path: string | RegExp) =>
  farm.calls.filter((call) => call.path.match(path)).map(({ body }) => JSON.parse(body ?? "null"));
const top = (page: Page) => page.evaluate(() => scrollY);
const caret = (page: Page, field: string) =>
  page
    .locator(field)
    .evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd]);

const long =
  "A bezerra da vaca Estrela nasceu hoje cedo perto da cerca do pasto 3 e já mamou. Falta passar o iodo no umbigo e pesar..";

test.describe("tela baixa", () => {
  test.use({ viewport: { width: 390, height: 500 } });
  test("F28-CA5 • sem sinal, a troca em Conta guarda o texto, a quantidade e as 2 anotações, que chegam 1 vez com a hora em que foram feitas", async ({
    page,
    context,
  }) => {
    expect(long).toHaveLength(120);
    const farm = await start(context, page, "#/conta");
    await expect.poll(() => isStored(page), slow).toBe(true);
    await farm.signal(false);
    const made: { text: string; from: number; to: number }[] = [];
    const clock = () => page.evaluate(() => Date.now());
    for (const text of ["Consertar a porteira do pasto 3", "A chuva parou às 15h"]) {
      await visit(page, "#/anotar/livre");
      await page.locator("#text").fill(text);
      const from = await clock();
      await submit(page).click();
      await expect(page.locator("#text")).toHaveCount(0);
      made.push({ text, from, to: await clock() });
      await visit(page, "#/anotar");
      await context.clock.fastForward("05:00");
    }
    await visit(page, "#/anotar/livre");
    await page.locator("#text").fill(long);
    await visit(page, "#/anotar/leite");
    await quantity(page).fill("1.234,5");
    await toAccount(page, "pt-BR");
    await page.evaluate(() => scrollTo(0, 60));
    const before = await top(page);
    expect(before).toBeGreaterThan(0);
    await change(page, "es");
    await expect(page.locator('.languages [lang="es"]')).toBeFocused();
    expect(await top(page)).toBe(before);

    await visit(page, "#/anotar/livre");
    await expect(page.locator("#text")).toHaveValue(long);
    await visit(page, "#/anotar/leite");
    await expect(quantity(page)).toHaveValue("1.234,5");
    expect(sent(farm)).toEqual([]);
    expect(told(farm)).toEqual([]);

    await context.clock.fastForward("10:00");
    await farm.signal(true);
    await expect.poll(() => sent(farm).length, slow).toBe(2);
    await expect.poll(() => told(farm), slow).toEqual([["lia", { language: "es" }]]);
    await context.clock.fastForward("02:00");
    await page.waitForTimeout(500);
    const arrived = bodies(farm, "POST /api/notes") as { text: string; occurredAt: string }[];
    expect(arrived.map(({ text }) => text)).toEqual(made.map(({ text }) => text));
    for (const [index, { occurredAt }] of arrived.entries()) {
      const { from = 0, to = 0 } = made[index] ?? {};
      expect(Date.parse(occurredAt)).toBeGreaterThanOrEqual(from);
      expect(Date.parse(occurredAt)).toBeLessThanOrEqual(to);
    }
    expect(told(farm)).toHaveLength(1);
  });
});

test("F28-CA5 • com um texto de 120 letras na mão, a troca feita em outra aba não tira o foco nem o cursor do lugar", async ({
  page,
  context,
}) => {
  await start(context, page, "#/anotar/livre");
  const switchTo = await beside(context, page);
  const text = page.locator("#text");
  await text.fill(long);
  await text.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(40, 52));
  for (const one of ["en", "es", "pt-BR"] as const) {
    await switchTo(one);
    await expect(text).toHaveValue(long);
    await expect(text).toBeFocused();
    expect(await caret(page, "#text")).toEqual([40, 52]);
  }
  await page.keyboard.type("Lua");
  await expect(text).toHaveValue(`${long.slice(0, 40)}Lua${long.slice(52)}`);
});

test("F28-CA5 • o filtro aberto no Diário, o foco e o lugar da lista ficam iguais quando o idioma muda", async ({
  page,
  context,
}) => {
  const many = Array.from({ length: 45 }, (_, index) => {
    const day = String(8 - Math.floor(index / 6)).padStart(2, "0");
    return note(
      index + 1,
      "lia",
      `06-${day}T${15 - (index % 6)}:00`,
      `Volta ${index + 1} no pasto.`,
    );
  });
  const farm = await start(context, page, "#/diario", { fill: ({ notes }) => notes.push(...many) });
  const items = page.locator(".history li");
  const word = page.locator("#search-word");
  await expect(items).toHaveCount(20);
  await word.fill("pasto");
  await word.press("Enter");
  await expect(items).toHaveCount(45);
  const searches = () => farm.calls.filter(({ path }) => path === "POST /api/notes/search").length;
  const asked = searches();
  const switchTo = await beside(context, page);

  // A pessoa mudou o que vai buscar e ainda não buscou: o campo e a lista dizem coisas diferentes.
  await word.fill("porteira");
  await word.evaluate((field: HTMLInputElement) => field.setSelectionRange(3, 3));
  await page.locator("#search-day").fill("2026-06-05");
  await word.focus();
  for (const one of ["en", "es", "pt-BR"] as const) {
    await switchTo(one);
    await expect(word).toHaveValue("porteira");
    await expect(word).toBeFocused();
    expect(await caret(page, "#search-word")).toEqual([3, 3]);
    await expect(page.locator("#search-day")).toHaveValue("2026-06-05");
    await expect(items).toHaveCount(45);
  }

  const item = items.nth(30);
  await item.getByRole("link").focus();
  await item.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const place = () => item.evaluate((element) => element.getBoundingClientRect().top);
  const before = await place();
  expect(await top(page)).toBeGreaterThan(500);
  for (const one of ["en", "es", "pt-BR"] as const) {
    await switchTo(one);
    await expect(item.getByRole("link")).toBeFocused();
    expect(Math.abs((await place()) - before), `o item em ${one}`).toBeLessThanOrEqual(1);
  }
  expect(searches()).toBe(asked);
});

test("F28-CA6 • “1.234,5” vira “1,234.5” em inglês, volta igual, e grava 1234.5 nos três idiomas", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/leite");
  const shown = { "pt-BR": "1.234,5", en: "1,234.5", es: "1.234,5" } as const;
  let now: Language = "pt-BR";
  for (const [index, last] of (["en", "es", "pt-BR"] as const).entries()) {
    await quantity(page).fill(shown[now]);
    // Passa pelos três e para em um. Cada parada lê o mesmo número.
    for (const one of [...all, ...all, last]) {
      await toAccount(page, now);
      await change(page, one);
      now = one;
      await visit(page, "#/anotar/leite");
      await expect(quantity(page)).toHaveValue(shown[one]);
    }
    await submit(page).click();
    await expect(quantity(page)).toHaveCount(0);
    await expect.poll(() => bodies(farm, "POST /api/entries").length, slow).toBe(index + 1);
    await visit(page, "#/anotar");
    await visit(page, "#/anotar/leite");
    await expect(quantity(page)).toHaveValue("");
  }
  expect(bodies(farm, "POST /api/entries").map(({ operation }) => operation.quantity)).toEqual([
    "1234.5",
    "1234.5",
    "1234.5",
  ]);
});

test("F28-CA6 • o que não dá para ler continua recusado depois da troca, com o erro no campo e o exemplo no idioma novo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/leite");
  const switchTo = await beside(context, page);
  for (const [typed, swapped] of [
    ["1.5", "1,5"],
    ["0.125", "0,125"],
    ["1.23.4", "1,23,4"],
    ["quarenta", "quarenta"],
  ] as const) {
    await quantity(page).fill(typed);
    await submit(page).click();
    await expect(quantity(page)).toBeFocused();
    for (const one of ["pt-BR", "en", "es", "pt-BR"] as const) {
      if ((await page.locator("html").getAttribute("lang")) !== one) await switchTo(one);
      await expect(quantity(page)).toHaveValue(one === "en" ? swapped : typed);
      await expect(quantity(page)).toBeFocused();
      await expect(quantity(page)).toHaveAttribute("aria-invalid", "true");
      const error = page.locator("#quantity-error");
      if (typed === "quarenta") await expect(error).not.toContainText("500");
      else await expect(error).toContainText(example[one]);
      await submit(page).click();
      await expect(quantity(page)).toHaveAttribute("aria-invalid", "true");
    }
  }
  expect(bodies(farm, "POST /api/entries")).toEqual([]);
});

for (const next of ["pt-BR", "es"] as const)
  test(`F28-Q1 e CA6 • “1.500” digitado em inglês continua recusado em “${next}”, com e sem Salvar antes, até a pessoa mexer no campo`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/anotar/leite", { one: "en" });
    const switchTo = await beside(context, page, "en");
    const field = quantity(page);
    const error = page.locator("#quantity-error");
    for (const saved of [false, true]) {
      await field.fill("1.500");
      if (saved) {
        await submit(page).click();
        await expect(error).toContainText(example.en);
      }
      // Vai e volta: em cada parada a pessoa só toca em Salvar.
      for (const one of [next, "en", next] as const) {
        await switchTo(one);
        await expect(field).toHaveValue(one === "en" ? "1.500" : "1,500");
        await submit(page).click();
        await expect(error).toContainText(example[one]);
        await expect(field).toBeFocused();
      }
      await switchTo("en");
      await field.fill("");
    }

    // O rascunho deixado em outra tela também não vira 1,5 na volta.
    await field.fill("1.500");
    await toAccount(page, "en");
    await change(page, next);
    await visit(page, "#/anotar/leite");
    await expect(field).toHaveValue("1,500");
    await submit(page).click();
    await expect(error).toContainText(example[next]);
    expect(bodies(farm, "POST /api/entries")).toEqual([]);

    // A pessoa mexeu no campo: agora é ela quem escreve “1,500” no idioma da tela.
    await field.press("End");
    await field.press("Backspace");
    await field.press("0");
    await expect(field).toHaveValue("1,500");
    await submit(page).click();
    await expect(field).toHaveCount(0);
    await expect.poll(() => bodies(farm, "POST /api/entries").length, slow).toBe(1);
    expect(bodies(farm, "POST /api/entries")).toMatchObject([{ operation: { quantity: "1.5" } }]);
  });

test("F28-Q1 • preço e parte da parcela digitados com ponto em inglês continuam recusados em português", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/precos/oferta", { who: "gestao", one: "en" });
  const switchTo = await beside(context, page, "en");
  await page.locator("#price").fill("1.500");
  await page.locator("#share-1").fill("40.500%");
  await switchTo("pt-BR");
  await expect(page.locator("#price")).toHaveValue("1,500");
  await expect(page.locator("#share-1")).toHaveValue("40,500%");
  await submit(page).click();
  await expect(page.locator("#price-error")).toContainText(example["pt-BR"]);
  await expect(page.locator("#share-1-error")).toContainText(example["pt-BR"]);
  expect(bodies(farm, "POST /api/quotes")).toEqual([]);
});

for (const [one, typed, told] of [
  ["pt-BR", "40,5%", "As parcelas somam 40,5%. Falta 59,5%."],
  ["en", "40.5%", "The installments add up to 40.5%. 59.5% left."],
  ["es", "40,5%", "Las cuotas suman 40,5%. Falta 59,5%."],
] as const)
  test(`F28-Q2 • em “${one}”, “${typed}” recusado pela soma diz só quanto falta, sem o exemplo de ponto e vírgula`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/precos/oferta", { who: "gestao", one });
    const share = page.locator("#share-1");
    await share.fill(typed);
    await submit(page).click();
    await expect(page.locator("#share-1-error")).toHaveText(told);
    // O mesmo número com a pontuação trocada tem duas leituras, e aí o exemplo ajuda.
    await share.fill(typed.replace(/[.,]/, (mark) => (mark === "." ? "," : ".")));
    await expect(page.locator("#share-1-error")).toContainText(example[one]);
    expect(bodies(farm, "POST /api/quotes")).toEqual([]);
  });

for (const [one, keys] of [
  ["pt-BR", "decimal"],
  ["en", "text"],
  ["es", "decimal"],
] as const)
  test(`F28-Q3 • em “${one}”, o campo com casas pede o teclado “${keys}”, e o de número inteiro pede só números`, async ({
    page,
    context,
  }) => {
    await start(context, page, "#/anotar/leite", { who: "gestao", one });
    await expect(quantity(page)).toHaveAttribute("inputmode", keys);
    for (const [hash, parts, whole] of [
      ["#/anotar/cafe", ["#quantity"], []],
      ["#/anotar/gasto", ["#amount"], []],
      ["#/anotar/gado", [], ["#heads"]],
      ["#/anotar/gado/pesagem", ["#kg"], []],
      ["#/precos/oferta", ["#price", "#share-1"], []],
      [`#/lotes/${lots.steers}/venda`, [], ["#heads"]],
    ] as const) {
      await visit(page, hash);
      for (const field of parts)
        await expect(page.locator(field), hash).toHaveAttribute("inputmode", keys);
      for (const field of whole)
        await expect(page.locator(field), hash).toHaveAttribute("inputmode", "numeric");
    }
    await visit(page, "#/lotes/novo");
    await page.locator("#activity-beef").check();
    await expect(page.locator("#eligible")).toHaveAttribute("inputmode", "numeric");
  });

for (const [one, accepted, refused] of [
  [
    "pt-BR",
    { "1.500,50": "1500.5", "1.500": "1500", "1,5": "1.5", "0,125": "0.125", "1.234": "1234" },
    ["1.5", "0.125", "1500.50"],
  ],
  [
    "en",
    { "1,500.50": "1500.5", "1,500": "1500", "1.5": "1.5", "0.125": "0.125", "1.234": "1.234" },
    ["1,5", "1.500", "0,125"],
  ],
  [
    "es",
    { "1.500,50": "1500.5", "1.500": "1500", "1,5": "1.5", "0,125": "0.125", "1.234": "1234" },
    ["1.5", "0.125", "1500.50"],
  ],
] as const)
  test(`F28-CA7 e MVP-B6 • em “${one}”, o campo aceita ${Object.keys(accepted).join(" · ")} e recusa ${refused.join(" · ")} com exemplo`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/anotar/leite", { one });
    for (const typed of refused) {
      await quantity(page).fill(typed);
      await submit(page).click();
      await expect(page.locator("#quantity-error")).toContainText(example[one]);
      await expect(quantity(page)).toBeFocused();
      await expect(quantity(page)).toHaveValue(typed);
    }
    expect(bodies(farm, "POST /api/entries")).toEqual([]);
    const wanted = Object.entries(accepted);
    for (const [index, [typed]] of wanted.entries()) {
      await quantity(page).fill(typed);
      await submit(page).click();
      await expect(quantity(page)).toHaveCount(0);
      await expect.poll(() => bodies(farm, "POST /api/entries").length, slow).toBe(index + 1);
      await visit(page, "#/anotar");
      await visit(page, "#/anotar/leite");
    }
    expect(bodies(farm, "POST /api/entries").map(({ operation }) => operation.quantity)).toEqual(
      wanted.map(([, value]) => value),
    );
  });

const weighed = (kg: string) =>
  ({
    kind: "weighing",
    lotId: lots.steers,
    heads: 12,
    unit: "head",
    weight: { basis: "average", kg, weighedOn: "2026-06-07" },
  }) as const;

for (const [one, shown, correct] of [
  ["pt-BR", "702,125", "Corrigir com motivo"],
  ["en", "702.125", "Correct with a reason"],
  ["es", "702,125", "Corregir con motivo"],
] as const)
  test(`F28-CA6 • em “${one}”, o peso de 702,125 kg reabre como ${shown}, e corrigir só as cabeças grava o mesmo peso`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, `#/pendencias/${entryId(1)}`, {
      who: "gestao",
      one,
      fill: ({ entries }) =>
        entries.add(people.lia.person, "06-07T15:10", { operation: weighed("702.125") }),
    });
    await page.getByRole("button", { name: correct, exact: true }).click();
    await expect(page.locator("#kg")).toHaveValue(shown);
    await page.locator("#heads").fill("11");
    await page.locator("#reason-wrong_quantity").check();
    await submit(page).click();
    await expect.poll(() => bodies(farm, /\/reviews$/).length, slow).toBe(1);
    expect(bodies(farm, /\/reviews$/)).toMatchObject([
      { decision: "correct", operation: { heads: 11, weight: { kg: "702.125" } } },
    ]);
  });

/** Um dia, uma hora, um dinheiro e um volume, em cada idioma. */
const told8June = {
  "pt-BR": { day: "8 de junho", hour: "16h35", cash: "R$\u00a01.234,50", milk: "1.234,5\u00a0L" },
  en: { day: "June 8", hour: "4:35\u00a0PM", cash: "R$\u00a01,234.50", milk: "1,234.5\u00a0L" },
  es: { day: "8 de junio", hour: "16:35", cash: "R$\u00a01.234,50", milk: "1.234,5\u00a0L" },
} as const satisfies Record<Language, object>;
const others = (one: Language) =>
  all.filter((other) => told8June[other].hour !== told8June[one].hour);

test("F28-CA8 • o gasto de R$ 1.234,50 de 8 de junho, 16h35, aparece certo nos três idiomas, com a lista aberta", async ({
  page,
  context,
}) => {
  await start(context, page, "#/lancamentos", {
    who: "gestao",
    fill: ({ entries }) => {
      const { person } = people.lia;
      entries.add(person, "06-08T16:35", { operation: spent({ amountCents: 123_450 }) });
      entries.add(person, "06-08T16:35", { operation: milking("1234.5") });
      entries.add(person, "06-07T16:35", { operation: milking("1234.5") });
    },
  });
  const items = page.locator(".history li");
  await expect(items).toHaveCount(3);
  const switchTo = await beside(context, page);
  for (const one of ["pt-BR", "en", "es", "pt-BR"] as const) {
    if ((await page.locator("html").getAttribute("lang")) !== one) await switchTo(one);
    const { day, hour, cash, milk } = told8June[one];
    await expect(page.locator(".history h2.day").first()).toContainText(day);
    await expect(items.locator("time")).toHaveText([hour, hour, hour]);
    await expect(items.filter({ hasText: cash })).toHaveCount(1);
    await expect(items.filter({ hasText: milk })).toHaveCount(2);
    for (const other of others(one))
      expect(await main(page).innerText()).not.toContain(told8June[other].hour);
  }
});

test("F28-CA8 • no Diário aberto, a data, a hora e a contagem mudam em todos os itens", async ({
  page,
  context,
}) => {
  await start(context, page, "#/diario", {
    fill: ({ notes }) =>
      notes.push(
        note(1, "lia", "06-08T16:35", "A porteira do pasto 3 não fecha."),
        note(2, "lia", "06-08T09:05", "Chegou o sal."),
        note(3, "lia", "06-07T16:35", "Nasceu uma bezerra."),
      ),
  });
  const items = page.locator(".history li");
  await expect(items).toHaveCount(3);
  const switchTo = await beside(context, page);
  const morning = { "pt-BR": "09h05", en: "9:05\u00a0AM", es: "09:05" } as const;
  const total = { "pt-BR": "3 anotações", en: "3 notes", es: "3 notas" } as const;
  const eve = { "pt-BR": "7 de junho", en: "June 7", es: "7 de junio" } as const;
  for (const one of ["pt-BR", "en", "es", "pt-BR"] as const) {
    if ((await page.locator("html").getAttribute("lang")) !== one) await switchTo(one);
    const { day, hour } = told8June[one];
    await expect(items.locator("time")).toHaveText([hour, morning[one], hour]);
    await expect(page.locator("h2.day")).toHaveText([new RegExp(day), new RegExp(eve[one])]);
    await expect(main(page).getByRole("status").filter({ hasText: total[one] })).toHaveCount(1);
    // O que a pessoa escreveu não muda.
    await expect(items.locator(".literal")).toHaveText([
      "A porteira do pasto 3 não fecha.",
      "Chegou o sal.",
      "Nasceu uma bezerra.",
    ]);
  }
});

type Stuck = {
  file: string;
  hash: string;
  wrong: string;
  says?: Record<Language, string>;
  fill?: (farm: Farm) => void;
  open: (page: Page) => Promise<void>;
};
/** Os lugares que guardavam o erro como frase pronta. A busca do Diário está no teste seguinte. */
const stuck: Stuck[] = [
  {
    file: "lot-forms",
    hash: "#/lotes/novo",
    wrong: "#eligible",
    says: inWhole,
    async open(page) {
      await page.locator("#activity-beef").check();
      await page.locator("#label").fill("Garrotes novos");
      await page.locator("#category").fill("garrotes");
      await page.locator("#when-later").check();
    },
  },
  {
    file: "lot-sale",
    hash: `#/lotes/${lots.steers}/venda`,
    wrong: "#heads",
    says: inWhole,
    open: (page) => page.locator("#reason-other").check(),
  },
  {
    file: "review-forms",
    hash: `#/pendencias/${entryId(1)}`,
    wrong: "#kg",
    fill: ({ entries }) =>
      entries.add(people.lia.person, "06-07T15:10", { operation: weighed("702.125") }),
    async open(page) {
      await page.getByRole("button", { name: "Corrigir com motivo", exact: true }).click();
      await page.locator("#reason-wrong_quantity").check();
    },
  },
];

for (const { file, hash, fill, wrong, says = example, open } of stuck)
  test(`F28 • o erro à vista em ${file} muda de idioma, e o foco fica no campo`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, hash, { who: "gestao", ...(fill && { fill }) });
    await open(page);
    const field = page.locator(wrong);
    await field.fill("0.125");
    await submit(page).click();
    await expect(field).toBeFocused();
    const error = page.locator(`${wrong}-error`);
    await expect(error).toContainText(says["pt-BR"]);
    const switchTo = await beside(context, page);
    for (const one of ["en", "es", "pt-BR"] as const) {
      await switchTo(one);
      await expect(error).toContainText(says[one]);
      await expect(error).toHaveAttribute("role", "alert");
      for (const other of all.filter((other) => other !== one))
        await expect(error).not.toContainText(says[other]);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(one === "en" ? "0,125" : "0.125");
    }
    expect(farm.calls.filter(({ path }) => /\/(moves|reviews|lots)$/.test(path))).toEqual([]);
  });

test("F28 • o erro à vista na busca do Diário continua no campo, com o foco, quando o idioma muda", async ({
  page,
  context,
}) => {
  await start(context, page, "#/diario");
  const word = page.locator("#search-word");
  await word.fill("a".repeat(101));
  await word.press("Enter");
  await expect(page.locator("#search-word-error")).toBeVisible();
  await expect(word).toBeFocused();
  const switchTo = await beside(context, page);
  for (const one of ["en", "es", "pt-BR"] as const) {
    await switchTo(one);
    await expect(page.locator("#search-word-error")).toBeVisible();
    await expect(word).toHaveAttribute("aria-invalid", "true");
    await expect(word).toBeFocused();
    await expect(word).toHaveValue("a".repeat(101));
  }
});
