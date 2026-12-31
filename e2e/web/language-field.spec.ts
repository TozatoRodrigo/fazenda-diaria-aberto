import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { phrases } from "./device.js";
import { type Farm, isStored, next, note, refuse, reply, simulate, type Who } from "./farm.js";
import { tank1 } from "./farm-entries.js";
import {
  all,
  choice,
  closed,
  inside,
  type Language,
  openWith,
  signIn,
  visit,
} from "./languages.js";
import { slow } from "./screen.js";
import { dataOn, put } from "./translations.js";

// O trabalho de campo nos três idiomas, com a API simulada: o que a pessoa escreveu, as contagens, a
// recusa e o que se vê antes de entrar. As telas todas, em cada tamanho, são as dos arquivos
// `*-screens.spec.ts`, com `IDIOMAS=en,es`.
test.describe.configure({ timeout: 90_000 });

/** Abre às 16h35 de 8 de junho na fazenda, com o aplicativo já guardado neste aparelho. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "lia" as Who, one = "pt-BR" as Language, fill = (_: Farm) => {} } = {},
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  if (one !== "pt-BR") farm.languages[who] = one;
  fill(farm);
  await page.goto(`/${hash}`);
  await inside(page, who, one);
  await expect.poll(() => isStored(page), slow).toBe(true);
  return farm;
}
const main = (page: Page) => page.getByRole("main");
const submit = (page: Page) => main(page).locator("form button[type=submit]").last();
const saved = (page: Page) => main(page).locator(".notice.saved");

/** O texto está na tela igual ao que foi escrito, e o leitor de tela não o toma pelo idioma dela. */
async function isAsWritten(page: Page, text: string) {
  const shown = main(page).getByText(text, { exact: true });
  // Em 390 px a lista continua na página, escondida atrás da nota aberta.
  await expect(shown.filter({ visible: true }).first()).toBeVisible();
  for (const one of await shown.all())
    expect(await one.evaluate((element) => element.closest("[lang]")?.getAttribute("lang"))).toBe(
      "",
    );
}

const calf = "A bezerra da vaca Estrela mamou hoje, e o tanque tem 1.234,5 litros.";
const rain = "Chuva forte na serra.";

test("F29-CA4 • nota em português lida em inglês: como foi escrita no Diário, inteira, em Meus registros e na busca", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/diario", {
    one: "en",
    fill: ({ notes }) =>
      notes.push(note(1, "lia", "06-08T09:10", calf), note(2, "lia", "06-08T08:00", rain)),
  });
  const items = page.locator(".history li");
  await expect(items).toHaveCount(2);
  await isAsWritten(page, calf);
  await isAsWritten(page, rain);
  await items.filter({ hasText: calf }).getByRole("link").click();
  await expect(page.locator(".pane .whole")).toHaveText(calf);
  await isAsWritten(page, calf);

  // A busca é pelas palavras de quem escreveu. A palavra traduzida não acha nada.
  await visit(page, "#/diario");
  const word = page.locator("#search-word");
  for (const [typed, found] of [
    ["bezerra", 1],
    ["calf", 0],
    ["serra", 1],
  ] as const) {
    await word.fill(typed);
    await word.press("Enter");
    await expect(items).toHaveCount(found);
    await isAsWritten(page, typed);
  }

  await farm.signal(false);
  await visit(page, "#/anotar/livre");
  await page.locator("#text").fill(calf);
  await submit(page).click();
  // A confirmação não repete a nota: quem escreveu lê em Meus registros.
  await expect(saved(page)).toBeVisible(slow);
  await visit(page, "#/registros");
  await isAsWritten(page, calf);
});

test("F29-CA5 • nenhuma, uma e duas notas, contadas no Diário em cada idioma", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/diario");
  const status = page.locator("main header [role=status]");
  const told = {
    "pt-BR": ["0 anotações", "1 anotação", "2 anotações", "1.200 anotações"],
    en: ["0 notes", "1 note", "2 notes", "1,200 notes"],
    es: ["0 notas", "1 nota", "2 notas", "1.200 notas"],
  } as const satisfies Record<Language, readonly string[]>;
  for (const [at, total] of [0, 1, 2, 1200].entries()) {
    while (farm.notes.length < total) {
      const order = farm.notes.length + 1;
      farm.notes.push(note(order, "lia", "06-08T09:10", `Volta ${order} no pasto.`));
    }
    await page.reload();
    await inside(page, "lia", "pt-BR");
    for (const one of all) {
      await put(page, one);
      await expect(status).toContainText(told[one][at] ?? "");
    }
  }
});

for (const one of all)
  test(`F29-SI11 • em “${one}”, conta que não existe, senha errada, código errado ou ausente e pessoa desligada têm a mesma recusa`, async ({
    page,
    context,
  }) => {
    await simulate(context);
    await page.goto("/");
    await choice(page, one).click();
    const refused: Record<string, unknown> = {};
    for (const [why, who, password, code] of [
      ["conta que não existe", "ninguem", "errada", ""],
      ["senha errada", "lia", "errada", ""],
      ["código errado", "gestao", "segredo", "000 000"],
      ["código ausente", "gestao", "segredo", ""],
      ["pessoa desligada", "beto", "segredo", ""],
    ] as const) {
      if (why === "pessoa desligada")
        await next(page, "**/api/session", (route) => {
          const { status, body } = refuse(401, "UNAUTHENTICATED");
          return reply(route, status, body);
        });
      await page.locator("#identifier").fill(who);
      await page.locator("#password").fill(password);
      await page.locator("#code").fill(code);
      const answer = page.waitForResponse("**/api/session");
      await page.locator("button[type=submit]").click();
      expect((await answer).status()).toBe(401);
      const alert = page.getByRole("alert");
      await expect(alert).toBeVisible();
      await expect(page.locator("button[type=submit]")).toBeEnabled();
      const said = await alert.innerText();
      for (const field of ["#identifier", "#password", "#code"]) await page.locator(field).fill("");
      const html = await page.locator("html").evaluate((html) => html.outerHTML);
      refused[why] = { said, title: await page.title(), html };
    }
    const [first, ...others] = Object.values(refused);
    expect(first).toMatchObject({ said: /\S/, title: /\S/ });
    for (const other of others) expect(other).toEqual(first);
  });

for (const one of all)
  test(`F29-SI11 • em “${one}”, na tela fechada, nome errado e frase errada têm a mesma recusa`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta");
    if (one !== "pt-BR") await choice(page, one).click();
    await inside(page, "lia", one);
    await farm.signal(false);
    await page.reload();
    await closed(page, one);
    const refused = [];
    for (const [name, phrase] of [
      ["Ninguém", phrases.lia],
      ["Lia", "uma frase qualquer errada"],
    ] as const) {
      await page.locator("#alias").fill(name);
      await page.locator("#phrase").fill(phrase);
      await page.locator("button[type=submit]").click();
      const alert = page.getByRole("alert");
      await expect(alert).toBeVisible(slow);
      const said = await alert.innerText();
      for (const field of ["#alias", "#phrase"]) await page.locator(field).fill("");
      const html = await page.locator("html").evaluate((html) => html.outerHTML);
      refused.push({ said, title: await page.title(), html });
    }
    expect(refused[0]?.said).not.toBe("");
    expect(refused[1]).toEqual(refused[0]);
  });

test("F29-SI17 • tela fechada, entrada e “Sem sinal” não mostram, em idioma nenhum, dado que o português não mostra", async ({
  page,
  context,
}) => {
  const planted = [
    calf,
    rain,
    "Estrela",
    "Lia",
    "Beto",
    "ração",
    tank1.label,
    "1.234,5",
    "1,234.5",
  ];
  const farm = await start(context, page, "#/anotar", {
    fill: ({ notes }) => notes.push(note(1, "lia", "06-08T09:10", rain)),
  });
  await farm.signal(false);
  for (const [hash, fields] of [
    ["#/anotar/livre", { text: calf }],
    ["#/anotar/leite", { quantity: "1.234,5" }],
    ["#/anotar/gasto", { category: "ração", amount: "1.250,75" }],
  ] as const) {
    await visit(page, hash);
    for (const [id, value] of Object.entries(fields)) await page.locator(`#${id}`).fill(value);
    if (hash === "#/anotar/leite") await page.locator("#tank").selectOption(tank1.id);
    if (hash === "#/anotar/gasto") await page.locator("#activity").selectOption("milk");
    await submit(page).click();
    await expect(saved(page)).toBeVisible(slow);
  }

  const compare = async (where: string) => {
    const portuguese = await dataOn(page, "pt-BR", planted);
    for (const one of ["en", "es"] as const) {
      await put(page, one);
      expect(await dataOn(page, one, planted), `${where}, em “${one}”`).toEqual(portuguese);
    }
    await put(page, "pt-BR");
    return portuguese;
  };
  // Nesta tela os dados aparecem. É a prova de que a conferência os acharia nas outras.
  await visit(page, "#/registros");
  await expect(main(page)).toContainText(calf);
  const own = await dataOn(page, "pt-BR", planted);
  expect(own.planted).toEqual(expect.arrayContaining([calf, "Lia", "1.234,5"]));

  await visit(page, "#/diario");
  await expect(main(page).getByRole("button")).not.toHaveCount(0);
  expect((await compare("o Diário sem sinal")).planted).toEqual(["Lia"]);
  await page.reload();
  await closed(page, "pt-BR");
  expect((await compare("a tela fechada")).planted).toEqual([]);

  farm.who = null;
  await farm.signal(true);
  await page.reload();
  await expect(page.locator("#identifier")).toBeVisible(slow);
  expect((await compare("a entrada")).planted).toEqual([]);
  await signIn(page, "lia", "errada");
  await expect(page.getByRole("alert")).toBeVisible();
  expect((await compare("a entrada recusada")).planted).toEqual([]);
});

test("F29-SI18 • marcação e chaves escritas em uma nota aparecem como foram escritas nos três idiomas, e nada se executa", async ({
  page,
  context,
}) => {
  const odd = `<img src=x onerror=alert(1)> {n} \${total} <b>negrito</b>`;
  const opened: string[] = [];
  page.on("dialog", async (dialog) => {
    opened.push(dialog.message());
    await dialog.dismiss();
  });
  const farm = await start(context, page, "#/diario", {
    fill: ({ notes }) => notes.push(note(1, "lia", "06-08T09:10", odd)),
  });
  const inAll = async (many = 1) => {
    for (const one of ["en", "es", "pt-BR"] as const) {
      await put(page, one);
      await expect(main(page).getByText(odd, { exact: true })).toHaveCount(many);
      await isAsWritten(page, odd);
      await expect(page.locator('img[src="x"], main b')).toHaveCount(0);
    }
  };
  await inAll();
  await page.locator(".history li a").click();
  await expect(page.locator(".pane .whole")).toHaveText(odd);
  await inAll(2);

  await visit(page, "#/diario");
  await page.locator("#search-word").fill(odd);
  await page.locator("#search-word").press("Enter");
  await expect(page.locator(".in-force")).toBeVisible();
  for (const one of ["en", "es", "pt-BR"] as const) {
    await put(page, one);
    await expect(page.locator(".in-force")).toContainText("<img src=x onerror=alert(1)> {n}");
    await expect(page.locator('img[src="x"], main b')).toHaveCount(0);
  }

  await farm.signal(false);
  await visit(page, "#/anotar/livre");
  await page.locator("#text").fill(odd);
  await submit(page).click();
  await expect(saved(page)).toBeVisible(slow);
  await visit(page, "#/registros");
  await inAll();
  await visit(page, "#/anotar");
  await expect(page.locator('img[src="x"], main b')).toHaveCount(0);

  // Depois de fechar e abrir com a frase, a nota guardada continua só um texto.
  await page.reload();
  await closed(page, "pt-BR");
  await openWith(page, "lia");
  await inside(page, "lia", "pt-BR");
  await visit(page, "#/registros");
  await inAll();
  expect(opened).toEqual([]);
});
