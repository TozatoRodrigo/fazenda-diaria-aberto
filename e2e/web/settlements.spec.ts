import { expect, test } from "@playwright/test";
import { cattleSale, coffeeSale } from "../../web/sales-testing.js";
import { type Farm, hold, losses, next, reply } from "./farm.js";
import { settle } from "./farm-collections.js";
import { receivables, receive } from "./farm-settlements.js";
import { button, go, hides, slow, title } from "./screen.js";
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

test.describe.configure({ timeout: 90_000 });
const writes = (farm: Farm, action: string) =>
  farm.calls.filter(({ path }) => path.endsWith(`/${action}`));

test("F22-CA1, CA2, CA7 e CA8 • acerto não baixa leite nem recebe, repetir a baixa perdida só movimenta uma vez", async ({
  page,
  context,
}) => {
  const { farm, sale, tank } = await prepare(context);
  const before = structuredClone(tank);
  await page.goto(`/${salePath}`);
  await account(page).getByRole("link", { name: "Conferir o acerto" }).click();
  await fillMilk(page);
  await button(page, "Revisar o acerto").click();
  await expect(page.getByText("Um acerto guardado não pode ser desfeito.")).toBeVisible();
  expect(receivables(farm)).toHaveLength(0);
  const wait = await hold(farm, page, "**/settlements");
  await button(page, "Confirmar acerto").dblclick();
  await expect(button(page, "Guardando o acerto…")).toBeVisible();
  wait.arrive();
  await expect(page.getByText("Acerto guardado")).toBeVisible();
  await expect(receiveLink(page)).toHaveCount(2);
  expect(writes(farm, "settlements")).toHaveLength(1);
  expect(sale).toMatchObject({
    version: 2,
    state: "settled",
    settlement: { ...june, expectedVersion: 1 },
    original: { netCents: 126_200 },
    settlementDeltaCents: -1200,
    receivedCents: 0,
  });
  expect(tank).toEqual(before);
  const [first, second] = receivables(farm);
  expect([first?.originId, second?.originId]).toEqual([sale.settlementId, sale.settlementId]);
  await page.reload();
  await expect(account(page)).toContainText("R$ 12 a menos que a estimativa");
  await expect(account(page)).toContainText("junho de 2026");
  await expect(account(page)).toContainText("495 L");
  await expect(account(page)).toContainText("a contagem não bateu");
  await expect(account(page).locator(".settlement-sums dd")).toHaveText(["R$ 1.250", "R$ 0"]);
  await receiveLink(page).first().click();
  await payment(page, "750");
  const lost = await hold(farm, page, "**/payments");
  await button(page, "Confirmar recebimento").dblclick();
  await expect.poll(() => sale.receivedCents).toBe(75_000);
  lost.lose();
  await expect(page.getByText("Ainda sem confirmação")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(page.getByText("Recebimento guardado")).toBeVisible();
  const attempts = writes(farm, "payments");
  expect(attempts).toHaveLength(2);
  expect(attempts[0]?.key).toBeTruthy();
  expect(attempts[1]).toEqual(attempts[0]);
  expect(receivables(farm).map((one) => one.remainingCents)).toEqual([0, 50_000]);
  const cash = () => farm.finance.lines().filter((line) => line.kind === "received");
  expect(cash()).toMatchObject([{ originId: first?.id, day: "2026-07-11", amountCents: 75_000 }]);
  await go(page, "#/gastos", "Gastos");
  await button(page, "Ver recebimentos e pagamentos").click();
  const movement = page.locator(".finance-lines button").filter({ hasText: "Recebimento" });
  await expect(movement).toContainText("11 de julho");
  await expect(movement).toContainText("R$ 750");
  await movement.click();
  await expect(title(page, "Venda")).toBeVisible();
  await expect(account(page).locator(".settlement-sums dd")).toHaveText(["R$ 500", "R$ 750"]);
  await receiveLink(page).click();
  await payment(page, "500", "2026-07-20");
  await button(page, "Confirmar recebimento").click();
  await expect(page.getByText("Recebimento guardado")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Ver a venda", exact: true }).click();
  await expect(account(page).locator(".settlement-sums dd")).toHaveText(["R$ 0", "R$ 1.250"]);
  await expect(account(page).getByText("Parcela toda recebida")).toHaveCount(2);
  await expect(receiveLink(page)).toHaveCount(0);
  expect(cash()).toMatchObject([
    { originId: first?.id, amountCents: 75_000 },
    { originId: second?.id, amountCents: 50_000, day: "2026-07-20" },
  ]);
  expect(sale).toMatchObject({ receivedCents: 125_000, state: "paid" });
  expect(tank).toEqual(before);
});

test("F22-CA3 • entrega de café ou gado, sem recalcular o rendimento da carcaça", async ({
  context,
  page,
}) => {
  const { farm } = await prepare(context);
  const cattle = structuredClone(cattleSale);
  cattle.offer.data.price = { product: "beef", unit: "arroba", unitPriceCents: 34_000 };
  cattle.deliveredCarcassKg = "702";
  Object.assign(cattle.original, {
    pricedQuantity: "46.8",
    grossCents: 1_591_200,
    netCents: 1_591_200,
    expected: [{ dueOn: "2026-06-10", amountCents: 1_591_200 }],
  });
  for (const original of [cattle, coffeeSale]) {
    const sale = structuredClone(original);
    Object.assign(sale, {
      state: "delivered",
      delivered: original.reservedRemaining,
      reservedRemaining: "0",
    });
    farm.sales.items.unshift(sale);
    await page.goto(`/#/vendas/${sale.id}/acerto`);
    if (original === cattle) {
      await expect(page.getByRole("main")).toContainText("702 kg");
      await expect(page.getByRole("main")).toContainText("46,8 arrobas");
      await expect(page.getByRole("main")).toContainText("sem aplicar o rendimento de novo");
    }
    await label(page, "Valor do acerto, em reais").fill(original === cattle ? "15912" : "16500");
    await label(page, "Quando vence?").fill("2026-07-20");
    await expect(page.getByLabel("Mês do leite")).toHaveCount(0);
    await expect(page.getByRole("radio")).toHaveCount(0);
    await button(page, "Revisar o acerto").click();
    await button(page, "Confirmar acerto").click();
    await expect(account(page)).toContainText("R$ 0, igual à estimativa");
    await expect(receiveLink(page)).toHaveCount(1);
    expect(sale).toMatchObject({ settlementDeltaCents: 0, receivedCents: 0 });
    expect(sale.settlement).not.toHaveProperty("acceptedLitres");
    expect(sale.settlement).not.toHaveProperty("reason");
  }
});

test("F22-CA4 • mês, litros, motivo e centavo ausentes ficam nos campos, recusa conserva o preenchimento", async ({
  context,
  page,
}) => {
  const { farm, sale } = await prepare(context);
  await page.goto(`/${writePath}`);
  await fillMilk(page, false);
  await button(page, "Revisar o acerto").click();
  for (const message of [
    "Escolha o motivo da diferença.",
    "Escolha o mês do leite.",
    "Escreva quantos litros o laticínio aceitou.",
    "Falta R$ 0,01",
  ])
    await expect(page.getByText(message)).toBeVisible();
  expect(writes(farm, "settlements")).toHaveLength(0);
  await page.getByRole("radio", { name: "A contagem não bate" }).check();
  await label(page, "Mês do leite").selectOption("2026-06");
  await label(page, "Litros aceitos").fill("495");
  await label(page, "Valor da parcela 2").fill("500");
  await button(page, "Revisar o acerto").click();
  sale.version += 1;
  await button(page, "Confirmar acerto").click();
  await expect(page.getByText("Esta venda mudou")).toBeVisible();
  await button(page, "Reler a venda").click();
  await expect(label(page, "Valor da parcela 2")).toHaveValue("500");
  await expect(label(page, "Mês do leite")).toHaveValue("2026-06");
  await expect(label(page, "Litros aceitos")).toHaveValue("495");
  await button(page, "Revisar o acerto").click();
  await button(page, "Confirmar acerto").click();
  await expect(receiveLink(page)).toHaveCount(2);
  await receiveLink(page).first().click();
  await payment(page, "750,01");
  await button(page, "Confirmar recebimento").click();
  await expect(page.getByText(/^Passa do que falta receber/)).toBeVisible();
  await expect(label(page, "Valor recebido, em reais")).toHaveValue("750,01");
  await payment(page, "749");
  await next(page, "**/payments", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Confirmar recebimento").click();
  await expect(page.getByText("O recebimento não foi guardado")).toBeVisible();
  await button(page, "Voltar e mudar").click();
  await expect(label(page, "Valor recebido, em reais")).toHaveValue("749");
  expect(sale.receivedCents).toBe(0);
  expect(receivables(farm).map((one) => one.remainingCents)).toEqual([75_000, 50_000]);
});

test("F22-CA8 • venda do tanque, 5 litros em discussão impedem abrir parcelas", async ({
  page,
  context,
}) => {
  const { farm, collection, sale } = await prepare(context, "gestao", true);
  expect(collection.disputedLitres).toBe("5");
  await page.goto(`/${writePath}`);
  await fillMilk(page);
  await button(page, "Revisar o acerto").click();
  await button(page, "Confirmar acerto").click();
  await expect(page.getByText(/Veja na coleta se há litros em discussão/)).toBeVisible();
  expect(receivables(farm)).toHaveLength(0);
  expect(sale.receivedCents).toBe(0);
  settle(farm, "495", "resolve");
  await button(page, "Confirmar acerto").click();
  await expect(receiveLink(page)).toHaveCount(2);
});

for (const { how, lose, lands } of losses)
  test(`F22-CA5 e CA9 • se ${how} antes de confirmar, nada entra, e o comprador some`, async ({
    page,
    context,
  }) => {
    const { farm, sale } = await prepare(context);
    farm.settlements.keep(sale, june);
    receive(farm, 0, "2026-07-11", 25_000);
    await page.goto(`/${salePath}`);
    await receiveLink(page).first().click();
    await payment(page, "500");
    lose(farm);
    const request = page.waitForResponse("**/payments");
    await button(page, "Confirmar recebimento").click();
    expect((await request).status()).toBe(403);
    await expect(title(page, lands)).toBeVisible(slow);
    await hides(page, ["Laticínio fictício", "Acerto de leite", "Valor recebido", "1.250"]);
    expect(sale.receivedCents).toBe(25_000);
    expect(receivables(farm).map((one) => one.remainingCents)).toEqual([50_000, 50_000]);
    await go(page, writePath, "Esta tela é da gestão");
    await hides(page, ["Laticínio fictício", "1.250"]);
  });
