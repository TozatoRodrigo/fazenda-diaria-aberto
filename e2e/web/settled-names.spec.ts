import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Sale } from "../../web/sales-api.js";
import { cattleSale, coffeeSale } from "../../web/sales-testing.js";
import { type Farm, people, simulate } from "./farm.js";
import { settle } from "./farm-collections.js";
import { costIn, planIn, spent } from "./farm-finance.js";
import { now } from "./farm-quotes.js";
import { receivables, receive } from "./farm-settlements.js";
import { inspect } from "./inspect.js";
import { all, inside, type Language, visit } from "./languages.js";
import { agreed, collectionSheet, tankOf, tellMilk } from "./milk-story.js";
import { slow } from "./screen.js";
import { june, prepare } from "./settlement-story.js";
import { asked, onlyIn, put } from "./translations.js";

// F30-Q1: o nome que o sistema dá aparece no idioma da pessoa, e o que ela escreveu fica como está.
// Só com a API simulada, que dá à parcela a receber o mesmo nome em português da API de verdade.
test.describe.configure({ timeout: 120_000 });
test.skip(asked.length > 0, "já confere cada idioma por conta própria");

/** O nome da parcela a receber, em cada idioma: café, gado e leite. */
const names = {
  "pt-BR": ["Acerto de café", "Acerto de gado", "Acerto de leite"],
  en: ["Coffee settlement", "Cattle settlement", "Milk settlement"],
  es: ["Liquidación de café", "Liquidación de ganado", "Liquidación de leche"],
} as const satisfies Record<Language, readonly string[]>;
const milkIn = (one: Language) => names[one][2];
const sizes = [
  [320, 568],
  [1280, 900],
] as const;

const main = (page: Page) => page.getByRole("main");
const heading = (page: Page) => page.locator("h2#parcela");
const review = (page: Page) => page.locator('[aria-labelledby="conferir"]');
const lines = (page: Page) => page.locator(".finance-lines .finance-line > strong");
const shown = async (page: Page) => [...new Set(await lines(page).allInnerTexts())].sort();
/** A tela diz que este texto é de uma pessoa, e não dela. */
const isLiteral = (place: Locator) => place.evaluate((node) => node.closest('[lang=""]') !== null);
const searches = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/finance/search")
    .map(({ body }) => JSON.parse(body ?? "null"));

/** O campo da categoria. No celular os filtros se fecham quando o resultado chega. */
async function categoryIn(page: Page) {
  const field = page.locator("#category");
  if (!(await field.isVisible())) await page.locator('[aria-controls="filtros"]').click();
  return field;
}
async function find(page: Page, category: string) {
  const field = await categoryIn(page);
  await field.fill(category);
  await field.press("Enter");
  await expect(page.locator(".asked")).toContainText(category.trim());
}

/** Preenche o recebimento ou o pagamento e para na conferência. */
async function pay(page: Page, amount: string) {
  await page.locator("#amount").fill(amount);
  await page.locator("#amount").press("Enter");
  await expect(review(page)).toBeVisible();
}

/** Café, gado e leite entregues e acertados em julho. Do leite, R$ 300 já entraram. */
function settleAll(farm: Farm, milk: Sale) {
  const deliver = (original: Sale) => {
    const sale = structuredClone(original);
    const delivered = original.reservedRemaining;
    farm.sales.items.unshift(
      Object.assign(sale, { state: "delivered", delivered, reservedRemaining: "0" }),
    );
    return sale;
  };
  const one = (day: string, amountCents: number) => ({
    day,
    amountCents,
    installments: [{ dueOn: "2026-07-20", amountCents }],
  });
  farm.settlements.keep(milk, june);
  farm.settlements.keep(deliver(cattleSale), one("2026-07-03", 1_591_200));
  farm.settlements.keep(deliver(coffeeSale), one("2026-07-04", 1_650_000));
  receive(farm, 0, "2026-07-11", 30_000);
}

for (const [width, height] of sizes)
  test.describe(`${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1280 });

    for (const one of all) {
      const look = (page: Page, name: string) => inspect(page, `F30-Q1-${name}-${one}`);

      test(`F30-Q1 • em “${one}”, a parcela a receber tem nome no idioma em Gastos, no recebimento, na conferência e depois de guardar`, async ({
        page,
        context,
      }) => {
        const { farm, sale } = await prepare(context);
        settleAll(farm, sale);
        farm.languages.gestao = one;
        await page.goto("/#/conta");
        await inside(page, "gestao", one);

        await visit(page, "#/gastos");
        await expect(lines(page).first()).toBeVisible(slow);
        expect(await shown(page)).toEqual([...names[one]].sort());
        // As duas do leite, o que entrou dele, a do gado e a do café.
        await expect(lines(page)).toHaveCount(5);
        for (const line of await lines(page).all()) expect(await isLiteral(line)).toBe(false);
        await onlyIn(page, one, "Gastos");
        await look(page, "gastos");

        const due = receivables(farm).filter(({ activity }) => activity === "milk");
        await visit(page, `#/vendas/${sale.id}/parcela/${due[1]?.id}`);
        await expect(heading(page)).toHaveText(milkIn(one), slow);
        expect(await isLiteral(heading(page))).toBe(false);
        await onlyIn(page, one, "Registrar recebimento");
        await look(page, "receber");

        await pay(page, "125");
        const told = review(page).getByText(milkIn(one), { exact: true });
        await expect(told).toBeVisible();
        expect(await isLiteral(told)).toBe(false);
        await onlyIn(page, one, "conferir o recebimento");
        await look(page, "conferir");

        await review(page).locator("button.primary").click();
        await expect(review(page)).toHaveCount(0);
        await expect(main(page)).toContainText(/R\$\s375/);
        await expect(heading(page)).toHaveText(milkIn(one));
        await onlyIn(page, one, "recebimento guardado");
        await look(page, "guardado");
        expect(farm.finance.lines().filter(({ kind }) => kind === "received")).toHaveLength(2);
      });

      test(`F30-Q1 • em “${one}”, procurar em Gastos pelo nome que se vê encontra a parcela, e trocar o idioma não a perde`, async ({
        page,
        context,
      }) => {
        const { farm, sale } = await prepare(context);
        settleAll(farm, sale);
        farm.languages.gestao = one;
        await page.goto("/#/gastos");
        await expect(lines(page)).toHaveCount(5, slow);
        for (const [order, name] of names[one].entries()) {
          await find(page, order ? name : ` ${name.toUpperCase()} `);
          await expect(lines(page)).toHaveCount(name === milkIn(one) ? 3 : 1);
          expect(await shown(page)).toEqual([name]);
          expect(searches(farm).at(-1)).toMatchObject({ category: names["pt-BR"][order] });
        }
        await onlyIn(page, one, "Gastos, com a categoria");
        await look(page, "filtro");

        const next = one === "es" ? "en" : "es";
        await put(page, next);
        expect(await shown(page)).toEqual([milkIn(next)]);
        await expect(page.locator(".asked")).toContainText(milkIn(next));
        // O campo conserva o que a pessoa digitou, e procurar de novo ainda encontra.
        const field = await categoryIn(page);
        await expect(field).toHaveValue(milkIn(one));
        const sent = searches(farm).length;
        await field.press("Enter");
        await expect.poll(() => searches(farm).length).toBe(sent + 1);
        await expect(lines(page)).toHaveCount(3);
        expect(searches(farm).at(-1)).toMatchObject({ category: "Acerto de leite" });
      });

      test(`F30-Q1 • em “${one}”, a coleta da venda do leite se diz no idioma, e só o nome do tanque é de quem o escreveu`, async ({
        page,
        context,
      }) => {
        await context.clock.install({ time: new Date(now) });
        const farm = await simulate(context, [], "gestao");
        Object.assign(tankOf(farm), { label: "Tanque do Zé" });
        const [offer = ""] = tellMilk(farm, agreed);
        settle(farm, "495", "resolve");
        farm.languages.gestao = one;
        await page.goto(`/${collectionSheet}/simular`);
        await page.locator("#first").selectOption(offer, slow);
        await main(page).locator("button[type=submit]").last().click();
        await expect(page.locator("tr.net")).toBeVisible();
        await page.locator(".sale-offers button").first().click();
        const pickup = {
          "pt-BR": "Coleta de 8 de junho · Tanque do Zé",
          en: "Milk pickup on June 8 · Tanque do Zé",
          es: "Recolección del 8 de junio · Tanque do Zé",
        };
        const line = main(page).locator("p", { hasText: "Tanque do Zé" });
        for (const other of [...all.filter((language) => language !== one), one]) {
          await put(page, other);
          await expect(line).toHaveText(pickup[other]);
          expect(await isLiteral(line)).toBe(false);
          await expect(line.locator('[lang=""]')).toHaveText("Tanque do Zé");
          await onlyIn(page, other, "Confirmar venda");
        }
        await look(page, "venda-da-coleta");
      });
    }

    test("F30-Q1 • o gasto a que a pessoa deu o nome “Acerto de leite” fica como ela escreveu, em Gastos, no pagamento e na busca", async ({
      page,
      context,
    }) => {
      await context.clock.install({ time: new Date(now) });
      const farm = await simulate(context, [], "gestao");
      const written = "Acerto de leite";
      const operation = spent({ category: written, amountCents: 30_000 });
      const entry = farm.entries.add(people.lia.person, "06-08T10:00", {
        operation,
        state: "reviewed",
      });
      const cost = costIn("Tudo em Leite", ["milk", 30_000]);
      farm.finance.plan(entry, planIn(cost, [["2026-06-15", 30_000]], written));
      const [due] = farm.finance.lines().filter(({ kind }) => kind === "payable");
      const own = async (one: Language) => {
        await expect(lines(page).first()).toBeVisible(slow);
        expect(await shown(page)).toEqual([written]);
        for (const line of await lines(page).all()) expect(await isLiteral(line)).toBe(true);
        await onlyIn(page, one, "Gastos");
      };
      for (const one of ["en", "es"] as const) {
        farm.languages.gestao = one;
        await page.goto("about:blank");
        await page.goto("/#/gastos");
        await put(page, one);
        await own(one);
        await find(page, written);
        await own(one);
        expect(searches(farm).at(-1)).toMatchObject({ category: written });
        await visit(page, `#/gastos/${due?.originId}/parcela/${due?.id}`);
        await expect(heading(page)).toHaveText(written, slow);
        expect(await isLiteral(heading(page))).toBe(true);
        await pay(page, "10");
        const told = review(page).getByText(written, { exact: true });
        expect(await isLiteral(told)).toBe(true);
        await onlyIn(page, one, "conferir o pagamento");
      }
      await inspect(page, "F30-Q1-nome-da-pessoa");
    });
  });
