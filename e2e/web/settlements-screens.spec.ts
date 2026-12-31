import { expect, type Locator, test } from "@playwright/test";
import { hold, id, next, reply } from "./farm.js";
import { receivables } from "./farm-settlements.js";
import { matrix } from "./matrix.js";
import { button, go, hides, title, touch } from "./screen.js";
import {
  account,
  fillMilk,
  june,
  label,
  payment,
  prepare,
  receiveLink,
  salePath,
  writePath,
} from "./settlement-story.js";

test.describe.configure({ timeout: 120_000 });
matrix("F22", (check, { width, height }) => {
  test("F22-CA1, CA2 e CA6 • por toque ou teclado, da venda até a entrada, inclusive ao girar", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { farm, sale } = await prepare(context);
    await page.goto(`/${salePath}`);
    const reach = async (control: Locator) => {
      await expect(control).toBeVisible();
      if (hasTouch) return control.tap();
      for (let n = 0; n < 80; n++) {
        if (await control.evaluate((node) => node === document.activeElement)) break;
        await page.keyboard.press("Tab");
      }
      await expect(control).toBeFocused();
    };
    const use = async (control: Locator) => {
      await reach(control);
      if (!hasTouch) await page.keyboard.press("Enter");
    };
    const type = async (control: Locator, text: string) => {
      await (hasTouch ? touch(control) : reach(control));
      await page.keyboard.type(text);
    };
    const open = account(page).getByRole("link", { name: "Conferir o acerto" });
    await expect(open).toBeVisible();
    await check(page, "venda-sem-acerto");
    await use(open);
    const value = label(page, "Valor do acerto, em reais");
    await type(value, "1262");
    const month = label(page, "Mês do leite");
    if (hasTouch) await month.selectOption("2026-06");
    else {
      await reach(month);
      await page.keyboard.press("ArrowDown");
    }
    await expect(month).toHaveValue("2026-06");
    const litres = label(page, "Litros aceitos");
    await type(litres, "495");
    await page.setViewportSize({ width: height, height: width });
    await expect(litres).toBeFocused();
    await expect(litres).toHaveValue("495");
    await expect(litres).toBeInViewport();
    await page.setViewportSize({ width, height });
    const due = label(page, "Quando vence?");
    if (hasTouch) await due.fill("2026-08-08");
    else await type(due, "08082026");
    await expect(due).toHaveValue("2026-08-08");
    await check(page, "demonstrativo");
    await use(button(page, "Revisar o acerto"));
    await expect(page.getByRole("heading", { name: "Confira antes de guardar" })).toBeFocused();
    await check(page, "conferir");
    await use(button(page, "Confirmar acerto"));
    await expect(receiveLink(page)).toHaveCount(1);
    await check(page, "acerto-guardado");
    await use(receiveLink(page));
    const amount = label(page, "Valor recebido, em reais");
    await type(amount, "750");
    await page.setViewportSize({ width: height, height: width });
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue("750");
    await expect(amount).toBeInViewport();
    await page.setViewportSize({ width, height });
    await check(page, "receber");
    await use(button(page, "Conferir recebimento"));
    await expect(page.getByRole("heading", { name: "Confira antes de guardar" })).toBeFocused();
    await check(page, "confirmar-recebimento");
    await use(button(page, "Confirmar recebimento"));
    await expect(page.getByText("Recebimento guardado")).toBeVisible();
    await expect(page.getByRole("main")).toContainText("R$ 512");
    await check(page, "entrada-guardada");
    await use(page.getByRole("main").getByRole("link", { name: "Ver a venda", exact: true }));
    await expect(account(page)).toContainText("Hoje falta receber R$ 512");
    await check(page, "recebida-em-parte");
    expect(sale.receivedCents).toBe(75_000);
    expect(receivables(farm)).toMatchObject([{ remainingCents: 51_200 }]);
  });

  test("F22-CA4 e CA6 • carregando, inválido, diferença, erro e nenhuma parcela disponível", async ({
    page,
    context,
  }) => {
    const { farm, sale } = await prepare(context);
    const wait = await hold(farm, page, `**/api/sales/${sale.id}`);
    await page.goto(`/${writePath}`);
    await expect(page.getByText("Abrindo a venda…")).toBeVisible();
    await check(page, "abrindo");
    wait.arrive();
    await fillMilk(page, false);
    await button(page, "Revisar o acerto").click();
    await expect(page.getByText("Escolha o mês do leite.")).toBeVisible();
    await check(page, "campos-invalidos");
    await page.getByRole("radio", { name: "A contagem não bate" }).check();
    await label(page, "Mês do leite").selectOption("2026-06");
    await label(page, "Litros aceitos").fill("495");
    await label(page, "Valor da parcela 2").fill("500");
    await button(page, "Revisar o acerto").click();
    await next(page, "**/settlements", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
    await button(page, "Confirmar acerto").click();
    await expect(page.getByText("O acerto não foi guardado")).toBeVisible();
    await check(page, "acerto-recusado");
    await button(page, "Confirmar acerto").click();
    await expect(receiveLink(page)).toHaveCount(2);
    await check(page, "duas-parcelas");
    await receiveLink(page).first().click();
    await payment(page, "750,01");
    await button(page, "Confirmar recebimento").click();
    await expect(page.getByText(/^Passa do que falta receber/)).toBeVisible();
    await check(page, "acima-do-restante");
    await go(page, `${salePath}/parcela/${id(454)}`, "Registrar recebimento");
    await expect(page.getByText("Esta parcela não está disponível")).toBeVisible();
    await check(page, "sem-parcela");
    await next(page, "**/api/finance/search", async (route) => {
      const answer = farm.receive(route.request());
      await reply(route, answer.status, { ...answer.body, items: [] });
    });
    await go(page, salePath, "Venda");
    await expect(button(page, "Atualizar parcelas")).toBeVisible();
    await check(page, "lista-vazia");
    await button(page, "Atualizar parcelas").click();
    await expect(receiveLink(page)).toHaveCount(2);
  });

  test("F22-CA5 e CA6 • a equipe não lê acerto nem recebimento", async ({ page, context }) => {
    const { farm, sale } = await prepare(context, "lia");
    farm.settlements.keep(sale, june);
    await page.goto(`/${writePath}`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "sem-permissao");
    await go(page, `${salePath}/parcela/${receivables(farm)[0]?.id}`, "Esta tela é da gestão");
    await hides(page, ["Laticínio fictício", "1.250", "Acerto de leite"]);
    expect(
      farm.calls.filter(({ path }) => /\/api\/(sales|finance|installments)/.test(path)),
    ).toEqual([]);
  });
});
