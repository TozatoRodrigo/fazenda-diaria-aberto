import { expect, type Page, test } from "@playwright/test";
import { isStored, simulate } from "./farm.js";
import { inspect as check } from "./inspect.js";
import {
  all,
  change,
  choice,
  closed,
  heading,
  inside,
  type Language,
  openWith,
  signIn,
  speaks,
  toAccount,
  visit,
} from "./languages.js";
import { slow } from "./screen.js";
import { asked } from "./translations.js";

// F28: entrada, tela fechada, primeira frase, Conta e menu nos três idiomas e em cada tamanho. O
// inglês e o espanhol são mais compridos que o português em lugares diferentes.
test.describe.configure({ timeout: 90_000 });
// Cada tela daqui já abre nos três idiomas: a passada de `IDIOMAS` é a dos outros arquivos.
test.skip(asked.length > 0, "já confere cada idioma por conta própria");

/** Largura, altura e letra. A letra dobrada na tela mais estreita é onde o texto menos cabe. */
const sizes = [
  [320, 640, 16],
  [390, 844, 16],
  [844, 390, 16],
  [1280, 900, 16],
  [320, 640, 32],
] as const;

/** Em cada largura, quantos dos nomes a mais cabem no menu da gestão: Lotes, Preços e Vendas. */
const roomy = [
  [736, 0],
  [768, 0],
  [1024, 2],
  [1280, 2],
  [1600, 3],
] as const;
/** A hora cheia da previsão, em Hoje. Só o português a escreve sem os minutos. */
const forecastHour = {
  "pt-BR": /\b\d\dh(?!\d)/,
  en: /\b\d{1,2}:00\s[AP]M\b/,
  es: /\b\d\d:00\b/,
} as const;
const menu = {
  "pt-BR": {
    name: "Principal",
    field: ["Anotar", "Meus registros", "Diário"],
    manager: ["Hoje", "Anotar", "Registros", "Diário"],
    wide: ["Lotes", "Preços", "Vendas"],
  },
  en: {
    name: "Main",
    field: ["Add record", "My records", "Journal"],
    manager: ["Today", "Add record", "Records", "Journal"],
    wide: ["Lots", "Prices", "Sales"],
  },
  es: {
    name: "Principal",
    field: ["Anotar", "Mis registros", "Diario"],
    manager: ["Hoy", "Anotar", "Registros", "Diario"],
    wide: ["Lotes", "Precios", "Ventas"],
  },
} as const satisfies Record<Language, object>;

const submit = (page: Page) => page.locator("button[type=submit]").click();

for (const [width, height, letter] of sizes)
  for (const one of all) {
    const larger = letter > 16;
    // Em português, a letra dobrada já está em screens.spec.ts.
    if (larger && one === "pt-BR") continue;
    const inspect = (page: Page, name: string) =>
      check(page, `${larger ? "letra-200-" : ""}F28-${name}-${one}`);

    test.describe(`${width} × ${height}${larger ? ", letra a 200%" : ""}, em “${one}”`, () => {
      test.use({ viewport: { width, height }, hasTouch: width < 1280 });
      test.beforeEach(async ({ page, context }) => {
        await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
        if (!larger) return;
        const browser = await context.newCDPSession(page);
        await browser.send("Page.setFontSizes", { fontSizes: { standard: letter, fixed: 13 } });
      });

      test("F28 • entrada", async ({ page, context }) => {
        const farm = await simulate(context);
        await page.goto("/");
        if (one !== "pt-BR") await choice(page, one).click();
        await speaks(page, one);
        await inspect(page, "entrar");
        await submit(page);
        await expect(page.locator("#identifier")).toHaveAttribute("aria-invalid", "true");
        await inspect(page, "entrar-em-branco");
        await signIn(page, "lia", "errada");
        await expect(page.getByRole("alert")).toBeVisible();
        await inspect(page, "entrar-recusado");
        await farm.signal(false);
        await submit(page);
        await expect(page.getByRole("alert")).toBeVisible();
        await inspect(page, "entrar-sem-sinal");
      });

      test("F28 • primeira frase", async ({ page, context }) => {
        await simulate(context, [], null, { prepared: [] });
        await page.goto("/");
        if (one !== "pt-BR") await choice(page, one).click();
        await signIn(page, "lia");
        await expect(page.locator(".suggestion .words")).toBeVisible(slow);
        await speaks(page, one);
        await inspect(page, "frase");
        await page.locator("#phrase").fill("segredo");
        await submit(page);
        await expect(page.locator("#phrase")).toHaveAttribute("aria-invalid", "true");
        await inspect(page, "frase-curta");
      });

      test("F28 • tela fechada", async ({ page, context }) => {
        const farm = await simulate(context, [], "lia");
        farm.languages.lia = one;
        await page.goto("/");
        await inside(page, "lia", one);
        await expect.poll(() => isStored(page), slow).toBe(true);
        await farm.signal(false);
        await page.reload();
        await closed(page, one);
        await speaks(page, one);
        await inspect(page, "fechada");
        await submit(page);
        await expect(page.locator("#phrase")).toHaveAttribute("aria-invalid", "true");
        await inspect(page, "fechada-em-branco");
        await page.locator("#alias").fill("Lia");
        await page.locator("#phrase").fill("abacate viola neblina sina");
        await submit(page);
        await expect(page.getByRole("alert")).toBeVisible(slow);
        await expect(page.locator("button[type=submit]")).not.toHaveAttribute(
          "aria-disabled",
          "true",
          slow,
        );
        await inspect(page, "fechada-recusada");
        await openWith(page, "lia");
        await inside(page, "lia", one);
      });

      test("F28 • Conta", async ({ page, context }) => {
        const farm = await simulate(context, [], "lia");
        // Sem sinal, a escolha feita aqui espera e a tela diz isso.
        farm.languages.lia = one === "en" ? "es" : "en";
        await page.goto("/#/conta");
        await inside(page, "lia", farm.languages.lia);
        await expect.poll(() => isStored(page), slow).toBe(true);
        await farm.signal(false);
        await change(page, one);
        await expect(page.locator(".language-choice").getByRole("status")).not.toHaveText("");
        await inspect(page, "conta-sem-sinal");
        await visit(page, "#/anotar/livre");
        await page.locator("#text").fill("Consertar a porteira do pasto 3");
        await submit(page);
        await expect(page.locator("#text")).toHaveCount(0);
        await visit(page, "#/anotar");
        await visit(page, "#/anotar/livre");
        await page.locator("#text").fill("Ainda não acabei de escrever");
        await toAccount(page, one);
        const out = page.locator("main .actions button").last();
        await out.click();
        await expect(page.locator("main").getByRole("alert")).toHaveCount(2);
        await inspect(page, "conta-falta-salvar");
        await out.click();
        await expect(page.locator("main .actions").last().locator("button")).toHaveCount(2, slow);
        await inspect(page, "conta-saida-sem-sinal");
      });

      test("F28 • menu", async ({ page, context }) => {
        const farm = await simulate(context, [], "lia");
        farm.languages.lia = one;
        farm.languages.gestao = one;
        for (const who of ["lia", "gestao"] as const) {
          farm.who = who;
          await page.goto("about:blank");
          await page.goto(who === "lia" ? "/#/anotar" : "/#/hoje");
          await inside(page, who, one);
          await expect(heading(page)).toBeVisible();
          await page.waitForLoadState("networkidle");
          const { name, field, manager, wide } = menu[one];
          const nav = page.getByRole("navigation", { name, exact: true });
          await expect(nav).toHaveCount(1);
          const labels = who === "lia" ? field : manager;
          for (const label of labels)
            await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
          if (who === "gestao")
            await expect(page.locator("main")).toContainText(forecastHour[one], slow);
          await inspect(page, who === "lia" ? "menu-campo" : "menu-gestao");
          // No menu do alto entram mais nomes conforme sobra lugar, e o idioma muda o tamanho deles.
          for (const [across, more] of width >= 1280 ? roomy : []) {
            await page.setViewportSize({ width: across, height });
            for (const [at, label] of wide.entries())
              await expect(nav.getByRole("link", { name: label, exact: true })).toHaveCount(
                who === "gestao" && at < more ? 1 : 0,
              );
            // Os nomes mais compridos não empurram a conta para uma segunda linha.
            const [bar, me] = [page.locator(".bar"), page.locator(".bar .me")];
            const lines = [await bar.boundingBox(), await me.boundingBox()].map((box) =>
              box ? box.y + box.height / 2 : Number.NaN,
            );
            expect(lines[1], `${one}, ${across} px`).toBeCloseTo(lines[0] ?? Number.NaN, 0);
            await inspect(page, who === "lia" ? "menu-campo" : "menu-gestao");
          }
          await page.setViewportSize({ width, height });
          await toAccount(page, one);
          await inspect(page, who === "lia" ? "conta-campo" : "conta-gestao");
        }
      });
    });
  }
