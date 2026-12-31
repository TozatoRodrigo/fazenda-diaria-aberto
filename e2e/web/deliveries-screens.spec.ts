import { expect, type Locator, type Page, test } from "@playwright/test";
import { cattleSale } from "../../web/sales-testing.js";
import {
  bagsOut,
  cattle,
  coffee,
  collect,
  deliverElsewhere,
  exit,
  herd,
  lines,
  pathOf,
  prepare,
  radio,
  sheets,
  tank,
  waitSaved,
  warned,
  weight,
} from "./delivery-story.js";
import { hold, next, reply } from "./farm.js";
import { matrix } from "./matrix.js";
import { button, go, title, touch } from "./screen.js";

test.describe.configure({ timeout: 120_000 });

/** O teclado chega pelo caminho de tabulação do navegador. Nenhum foco é atribuído pelo teste. */
async function reach(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 70; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

matrix("F21", (check) => {
  test("F21-CA1, CA4 e CA6 • entrega com toque ou teclado, aviso, envio e histórico", async ({
    page,
    hasTouch,
  }) => {
    const { farm, sale } = await prepare(page);
    await page.goto(`/${sheets(sale.id)}`);
    const use = async (name: string) => {
      const target = button(page, name);
      if (hasTouch) return target.tap();
      await reach(page, target);
      await page.keyboard.press("Enter");
    };
    await expect(page.getByRole("main")).toContainText("Agora no lote:");
    await use("Registrar entrega");
    if (hasTouch) await touch(bagsOut(page));
    else await reach(page, bagsOut(page));
    await page.keyboard.type("8");
    await expect(bagsOut(page)).toHaveValue("8");
    await check(page, "entrega");
    await use("Conferir entrega");
    await expect(warned(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Confira antes de confirmar" })).toBeFocused();
    await check(page, "conferir");
    const sent = await hold(farm, page, `**${pathOf(sale)}`);
    try {
      await use("Confirmar entrega");
      await expect(button(page, "Guardando…")).toBeVisible();
      await check(page, "enviando");
    } finally {
      sent.arrive();
    }
    await waitSaved(page);
    await expect(lines(page)).toHaveCount(1);
    await expect(page.getByRole("main")).toContainText("12 com reserva e 80 para vender.");
    await check(page, "parcial");
  });

  test("F21-CA4, CA6, CA10 e CA12 • limite, erro, motivo e encerramento", async ({ page }) => {
    const { sale } = await prepare(page);
    await page.goto(`/${sheets(sale.id)}`);
    await coffee(page, "21");
    await expect(bagsOut(page)).toBeFocused();
    await check(page, "excesso");
    await bagsOut(page).fill("18");
    await button(page, "Conferir entrega").click();
    await next(page, `**${pathOf(sale)}`, (route) =>
      reply(route, 422, { code: "INSUFFICIENT_STOCK" }),
    );
    await button(page, "Confirmar entrega").click();
    await expect(page.getByText("A entrega não foi gravada", { exact: true })).toBeVisible();
    await expect(bagsOut(page)).toHaveValue("18");
    await check(page, "recusada");
    await button(page, "Conferir entrega").click();
    await button(page, "Confirmar entrega").click();
    await expect(lines(page)).toHaveCount(1);
    await button(page, "Encerrar o que falta").click();
    await radio(page, "O comprador desistiu").check();
    await check(page, "motivo");
    await button(page, "Encerrar restante").click();
    await expect(page.getByText("Restante encerrado")).toBeVisible();
    await expect(page.getByRole("main")).toContainText("0 com reserva e 82 para vender.");
    await expect(lines(page)).toHaveCount(1);
    await check(page, "encerrada");
  });

  test("F21-CA2, CA6 e CA15 • do aviso até a saída pendente com carcaça", async ({ page }) => {
    const { farm, sale } = await prepare(page, cattleSale);
    exit(farm);
    await page.goto(`/${sheets(sale.id)}`);
    await cattle(page);
    await expect(button(page, "Conferir saída")).toBeVisible();
    await check(page, "saida-parecida");
    await button(page, "Conferir saída").click();
    await expect(weight(page)).toHaveValue("702");
    await check(page, "saida-ligada");
    await button(page, "Conferir entrega").click();
    await expect(warned(page)).toBeVisible();
    await check(page, "carcaca");
    await button(page, "Aprovar e entregar").click();
    await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
    expect(herd(farm).physical).toBe("5");
  });

  test("F21-CA5, CA6 e CA15 • a entrega vem antes da saída", async ({ page }) => {
    const { farm, sale } = await prepare(page, cattleSale);
    deliverElsewhere(farm, sale);
    const entry = exit(farm);
    await page.goto(`/#/pendencias/${entry.id}`);
    await expect(page.getByText(/Venda de .* para Frigorífico fictício/)).toBeVisible();
    await check(page, "entrega-parecida");
    await button(page, "É a mesma").click();
    await expect(page.locator(".review-history")).toContainText("É a mesma saída da entrega.");
    await check(page, "mesma-saida");
  });

  test("F21-CA3, CA6 e CA8 • tanque sem coleta, leitura em andamento e aceite", async ({
    page,
  }) => {
    const { farm, sale } = await prepare(page, tank);
    await page.goto(`/${sheets(sale.id)}`);
    const pending = await hold(farm, page, "**/api/collections/search");
    try {
      await button(page, "Registrar entrega").click();
      await expect(page.getByText("Buscando as coletas do tanque…")).toBeVisible();
      await check(page, "buscando");
    } finally {
      pending.arrive();
    }
    await expect(page.getByText("Nenhuma coleta para esta venda")).toBeVisible();
    await check(page, "sem-coleta");
    await button(page, "Fechar").click();
    const entry = collect(farm);
    await go(page, `#/pendencias/${entry.id}`, "Conferir");
    await button(page, "Ligar a esta venda").click();
    await page.getByLabel("Litros aceitos pelo laticínio").fill("495");
    await button(page, "Conferir entrega").click();
    await expect(warned(page)).toBeVisible();
    await check(page, "aceite");
    await button(page, "Aprovar e entregar").click();
    await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
    await go(page, sheets(sale.id), "Venda");
    await expect(lines(page)).toContainText("Em discussão: 5 L");
    await check(page, "em-discussao");
  });

  test("F21-CA5, CA6 e CA11 • nenhum detalhe comercial no endereço da gestão", async ({ page }) => {
    const { sale } = await prepare(page, cattleSale, "lia");
    await page.goto(`/${sheets(sale.id)}`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/Frigorífico|702|R\$/);
    await check(page, "sem-permissao");
  });
});

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  test(`F21-CA6 • girar conserva o peso e o foco a ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    const { sale } = await prepare(page, cattleSale);
    await page.goto(`/${sheets(sale.id)}`);
    await button(page, "Registrar entrega").click();
    await expect(button(page, "Conferir entrega")).toBeEnabled();
    await weight(page).fill("702,5");
    const turned = { width: size.height, height: size.width };
    for (const view of [turned, size, turned]) {
      await page.setViewportSize(view);
      await expect(weight(page)).toBeFocused();
      await expect(weight(page)).toHaveValue("702,5");
      await expect(weight(page)).toBeInViewport({ ratio: 1 });
    }
  });
}
