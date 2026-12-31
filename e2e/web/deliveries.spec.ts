import { expect, type Page, test } from "@playwright/test";
import { cattleSale, coffeeSale } from "../../web/sales-testing.js";
import {
  bagsOut,
  cattle,
  coffee,
  collect,
  deliverElsewhere,
  exit,
  herd,
  lines,
  lotOf,
  pathOf,
  prepare,
  radio,
  sheets,
  tank,
  waitSaved,
  warned,
  weight,
} from "./delivery-story.js";
import { itemsOf } from "./device.js";
import { type Farm, hold, next, people } from "./farm.js";
import { lots } from "./farm-lots.js";
import { button, go, title } from "./screen.js";

const calls = (farm: Farm, end: string) => farm.calls.filter(({ path }) => path.endsWith(end));
const bodies = (farm: Farm, end: string) =>
  calls(farm, end).map(({ body }) => JSON.parse(body ?? "null"));
const shortage = (page: Page) =>
  page.getByText("A entrega não pode passar disso.", { exact: false });
const goTo = (page: Page, id: string) => page.goto(`/${sheets(id)}`);
const sheet = (page: Page) => page.getByRole("main");

const searches = "**/api/collections/search";
/** A gestão confere a retirada de 500 L já ligada à venda, com os litros que o laticínio aceitou. */
async function take(page: Page, farm: Farm, accepted: string) {
  const entry = collect(farm);
  await page.goto(`/#/pendencias/${entry.id}`);
  await button(page, "Ligar a esta venda").click();
  await page.getByLabel("Litros aceitos pelo laticínio").fill(accepted);
  await button(page, "Conferir entrega").click();
  await button(page, "Aprovar e entregar").click();
  await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
  // O registro também lê a coleta. O pedido dele acaba antes de a venda fazer o seu.
  await expect(page.getByRole("link", { name: "Ver coleta", exact: true })).toBeVisible();
  const collection = farm.collections.items.find(({ originId }) => originId === entry.id);
  if (!collection) throw new Error("Falta a coleta da retirada.");
  return { collection };
}

test("F21-CA1, CA4 e CA7 • 8 e 12 sacas, confirmação em duas etapas e histórico por dia", async ({
  page,
}) => {
  const { farm, sale } = await prepare(page);
  await goTo(page, sale.id);
  await coffee(page, "21");
  await expect(shortage(page)).toBeVisible();
  await expect(bagsOut(page)).toBeFocused();
  await bagsOut(page).fill("8");
  await page.getByLabel("Dia da entrega").fill("2026-06-09");
  await button(page, "Conferir entrega").click();
  await expect(warned(page)).toBeVisible();
  const facts = page.locator(".sale-deliveries dd");
  await expect(facts).toHaveText(["8 sacas de 60 kg", "9 de junho", "20 sacas de 60 kg"]);
  await button(page, "Voltar e corrigir").click();
  await expect(bagsOut(page)).toHaveValue("8");
  await expect(page.getByLabel("Dia da entrega")).toHaveValue("2026-06-09");
  expect(calls(farm, "/deliveries")).toHaveLength(0);
  await button(page, "Conferir entrega").click();
  await button(page, "Confirmar entrega").dblclick();
  await expect(lines(page)).toHaveCount(1);
  expect(lotOf(farm, lots.bags)).toMatchObject({ physical: "92", reserved: "12", free: "80" });
  await coffee(page, "12", "2026-06-10");
  await button(page, "Confirmar entrega").click();
  await expect(lines(page)).toHaveCount(2);
  await expect(button(page, "Registrar entrega")).toHaveCount(0);
  await expect(sheet(page)).toContainText("Tudo o que foi combinado já foi entregue.");
  expect(sale).toMatchObject({ delivered: "20", reservedRemaining: "0", receivedCents: 0 });
  expect(lotOf(farm, lots.bags)).toMatchObject({ physical: "80", reserved: "0", free: "80" });
  expect(bodies(farm, "/deliveries")).toEqual([
    { expectedVersion: 1, day: "2026-06-09", quantity: "8", unit: "bag60kg" },
    { expectedVersion: 2, day: "2026-06-10", quantity: "12", unit: "bag60kg" },
  ]);
  await page.reload();
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).first()).toContainText("10 de junho: 12 sacas");
  await expect(lines(page).first()).toContainText("Faltava entregar depois dela: 0 sacas");
  await expect(lines(page).last()).toContainText("9 de junho: 8 sacas");
  await expect(lines(page).last()).toContainText("Faltava entregar depois dela: 12 sacas");
});

test("F21-CA4 e CA7 • recomeça a lista se outra aba entrega entre páginas", async ({ page }) => {
  const { farm, sale } = await prepare(page);
  for (let i = 0; i < 21; i++) deliverElsewhere(farm, sale, "0.5");
  await goTo(page, sale.id);
  await expect(lines(page)).toHaveCount(20);
  deliverElsewhere(farm, sale, "1");
  await button(page, "Mostrar mais").click();
  await expect(lines(page).first()).toContainText("Faltava entregar depois dela: 8,5 sacas");
  await button(page, "Mostrar mais").click();
  await expect(lines(page)).toHaveCount(22);
  await expect(lines(page).last()).toContainText("Faltava entregar depois dela: 19,5 sacas");
  const read = bodies(farm, "/deliveries/search");
  expect(read.filter((one) => !one.cursor).length).toBeGreaterThanOrEqual(2);
  expect(new Set(read.map((one) => one.cursor).filter(Boolean)).size).toBe(2);
});

test("F21-CA4 e CA9 • sem rede nada entra na fila, a volta do sinal não confirma sozinha", async ({
  page,
}) => {
  const { farm, sale } = await prepare(page);
  await goTo(page, sale.id);
  await coffee(page, "8");
  await farm.signal(false);
  await button(page, "Confirmar entrega").click();
  await expect(page.getByText("Ainda sem confirmação")).toBeVisible();
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await go(page, "#/vendas", "Vendas");
  await expect(page.locator(`#venda-${sale.id}`)).toBeVisible();
  expect(farm.deliveries.items).toEqual([]);
  expect(calls(farm, "/deliveries")).toHaveLength(0);
  expect(sale.reservedRemaining).toBe("20");
});

test("F21-CA10 a CA14 • perder as duas respostas e repetir não duplica a saída nem a liberação", async ({
  page,
}) => {
  const { farm, sale } = await prepare(page);
  await goTo(page, sale.id);
  await coffee(page, "18");
  const wait = await hold(farm, page, `**${pathOf(sale)}`);
  await button(page, "Confirmar entrega").click();
  await expect.poll(() => farm.deliveries.items.length).toBe(1);
  wait.lose();
  await button(page, "Tentar de novo").click();
  await expect(lines(page)).toHaveCount(1);
  expect(lotOf(farm, lots.bags)).toMatchObject({ physical: "82", reserved: "2", free: "80" });
  await button(page, "Encerrar o que falta").click();
  await button(page, "Encerrar restante").click();
  expect(calls(farm, "/closures")).toHaveLength(0);
  await radio(page, "O comprador desistiu").check();
  const close = await hold(farm, page, "**/api/sales/*/closures");
  await button(page, "Encerrar restante").dblclick();
  await expect.poll(() => sale.ended?.quantity).toBe("2");
  close.lose();
  await button(page, "Tentar de novo").click();
  await expect(page.getByText("Restante encerrado")).toBeVisible();
  await expect(lines(page)).toHaveCount(1);
  await expect(button(page, "Encerrar o que falta")).toHaveCount(0);
  await expect(button(page, "Registrar entrega")).toHaveCount(0);
  expect(sale.ended).toMatchObject({
    actor: people.gestao.person,
    reason: "buyer_withdrew",
    quantity: "2",
    kind: "closure",
  });
  expect(sale).toMatchObject({ delivered: "18", reservedRemaining: "0", receivedCents: 0 });
  expect(lotOf(farm, lots.bags)).toMatchObject({ physical: "82", reserved: "0", free: "82" });
  expect(farm.lots.history.get(lots.bags)?.map((one) => one.kind)).toEqual([
    "release",
    "delivery",
    "reservation",
    "opening",
  ]);
  for (const end of ["/deliveries", "/closures"]) {
    const first = calls(farm, end)[0];
    expect(first?.key).toBeTruthy();
    expect(calls(farm, end)).toEqual([first, first]);
  }
  expect(bodies(farm, "/closures")[0]).toEqual({ expectedVersion: 2, reason: "buyer_withdrew" });
});

test("F21-CA3 e CA8 • uma retirada, uma coleta e 5 L em discussão", async ({ page }) => {
  const { farm, sale } = await prepare(page, tank);
  const entry = collect(farm);
  await page.goto(`/#/pendencias/${entry.id}`);
  await button(page, "Ligar a esta venda").click();
  await page.getByLabel("Litros aceitos pelo laticínio").fill("495");
  await button(page, "Conferir entrega").click();
  await expect(warned(page)).toBeVisible();
  await expect(sheet(page)).toContainText("A diferença do aceite fica em discussão");
  await button(page, "Aprovar e entregar").dblclick();
  await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
  expect(bodies(farm, "/reviews")).toEqual([
    {
      expectedVersion: 1,
      decision: "approve",
      delivery: { saleId: sale.id, expectedSaleVersion: 1, acceptedLitres: "495" },
    },
  ]);
  await go(page, sheets(sale.id), "Venda");
  await expect(lines(page)).toHaveCount(1);
  await expect(lines(page)).toContainText("Aceito pelo laticínio: 495 L");
  await expect(lines(page)).toContainText("Em discussão: 5 L");
  await expect(button(page, "Registrar entrega")).toHaveCount(0);
  expect(farm.collections.items).toMatchObject([
    { collectedLitres: "500", acceptedLitres: "495", disputedLitres: "5", saleId: sale.id },
  ]);
  expect(lotOf(farm, lots.tank1)).toMatchObject({ physical: "20", reserved: "0", free: "20" });
});

for (const [device, viewport] of [
  ["celular", { width: 390, height: 844 }],
  ["computador", { width: 1280, height: 900 }],
] as const)
  test.describe(`no ${device}`, () => {
    test.use({ viewport });

    test("F21-CA3 • a venda diz os 5 L em discussão como a coleta diz, e só enquanto se discute", async ({
      page,
    }) => {
      const { farm, sale } = await prepare(page, tank);
      const { collection } = await take(page, farm, "495");
      const line = lines(page);
      const difference = line.getByText(/discussão|diferença/);
      const pending = await hold(farm, page, searches);
      await go(page, sheets(sale.id), "Venda");
      await expect(difference).toHaveText("Conferindo a diferença do aceite…");
      pending.arrive();
      await expect(difference).toHaveText("Em discussão: 5 L");
      await expect(line).toContainText("500 L");
      await expect(line).toContainText("Aceito pelo laticínio: 495 L");
      await line.getByRole("link", { name: "Ver a coleta" }).click();
      await expect(title(page, "Coleta")).toBeVisible();
      await expect(sheet(page)).toContainText("Em discussão · 5 L");

      // Resolvida com os mesmos 495 L, os números da entrega não mudam, mas já não há o que discutir.
      Object.assign(collection, { version: 3, status: "resolved", disputedLitres: "0" });
      await go(page, sheets(sale.id), "Venda");
      await expect(line).toContainText("Aceito pelo laticínio: 495 L");
      await expect(difference).toHaveCount(0);
    });

    test("F21-CA3 • sem a resposta da coleta, a venda não cala: diz que não conferiu e leva até ela", async ({
      page,
    }) => {
      const { farm, sale } = await prepare(page, tank);
      await take(page, farm, "495");
      await next(page, searches, (route) => route.abort());
      await go(page, sheets(sale.id), "Venda");
      await expect(lines(page)).toContainText("Aceito pelo laticínio: 495 L");
      await expect(lines(page)).toContainText(
        "Não deu para conferir se há litros em discussão. Abra a coleta para ver.",
      );
      await expect(lines(page).getByRole("link", { name: "Ver a coleta" })).toBeVisible();
    });

    test("F21-CA3 • 500 L entregues e 500 L aceitos: nenhuma frase de diferença nem pedido a mais", async ({
      page,
    }) => {
      const { farm, sale } = await prepare(page, tank);
      await take(page, farm, "500");
      const before = calls(farm, "/collections/search").length;
      await go(page, sheets(sale.id), "Venda");
      await expect(lines(page)).toContainText("Aceito pelo laticínio: 500 L");
      await expect(lines(page).getByRole("link", { name: "Ver a coleta" })).toBeVisible();
      await expect(lines(page)).not.toContainText(/discuss|diferença/);
      expect(calls(farm, "/collections/search")).toHaveLength(before);
    });
  });

for (const state of ["pending", "reviewed"] as const) {
  test(`F21-CA2, CA8 e CA15 • a saída ${state} vem antes da entrega e as 3 cabeças só saem uma vez`, async ({
    page,
  }) => {
    const { farm, sale } = await prepare(page, cattleSale);
    const entry = exit(farm, state);
    await goTo(page, sale.id);
    await cattle(page, state === "reviewed");
    await expect(page.getByText("Há uma saída parecida")).toBeVisible();
    expect(farm.deliveries.items).toHaveLength(0);
    expect(herd(farm).physical).toBe(state === "reviewed" ? "5" : "8");
    if (state === "pending") {
      await button(page, "Conferir saída").click();
      await expect(title(page, "Conferir")).toBeVisible();
      await expect(weight(page)).toHaveValue("702");
      await button(page, "Conferir entrega").click();
      await expect(warned(page)).toBeVisible();
      await button(page, "Aprovar e entregar").click();
      await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
      expect(bodies(farm, "/reviews")).toEqual([
        {
          decision: "approve",
          expectedVersion: 1,
          delivery: { saleId: sale.id, expectedSaleVersion: 1, carcassKg: "702" },
        },
      ]);
      await go(page, sheets(sale.id), "Venda");
    } else {
      await button(page, "Usar esta saída").click();
      await expect(sheet(page)).toContainText("Agora só a reserva diminui.");
      await button(page, "Confirmar entrega").click();
      await waitSaved(page);
      expect(bodies(farm, "/deliveries")[1]).toEqual({
        expectedVersion: 1,
        unit: "head",
        day: entry.day,
        quantity: "3",
        carcassKg: "702",
        entryId: entry.id,
      });
    }
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page)).toContainText("Peso de carcaça: 702 kg");
    expect(herd(farm)).toMatchObject({ physical: "5", reserved: "0", free: "5" });
    expect(farm.deliveries.items).toMatchObject([
      { entryId: entry.id, quantity: "3", carcassKg: "702" },
    ]);
    expect(entry.state).toBe("reviewed");
  });
}

for (const same of [true, false]) {
  test(`F21-CA5 e CA15 • entrega antes da anotação, ${same ? "é a mesma" : "são distintas"}`, async ({
    page,
  }) => {
    const { farm, sale } = await prepare(page, cattleSale);
    deliverElsewhere(farm, sale);
    const entry = exit(farm);
    const delivery = farm.deliveries.items[0];
    await page.goto(`/#/pendencias/${entry.id}`);
    await expect(page.getByText("Há uma entrega parecida")).toBeVisible();
    expect(calls(farm, "/reviews")).toHaveLength(0);
    await button(page, same ? "É a mesma" : "São distintas").click();
    await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
    expect(bodies(farm, "/reviews")).toEqual([
      {
        decision: "approve",
        expectedVersion: 1,
        ...(same ? { sameDeliveryId: delivery?.id } : { distinctConfirmed: true }),
      },
    ]);
    expect(herd(farm).physical).toBe(same ? "5" : "2");
    expect(delivery?.entryId).toBe(same ? entry.id : null);
    expect(entry.state).toBe("reviewed");
    if (same)
      await expect(page.locator(".review-history")).toContainText("É a mesma saída da entrega.");
    farm.who = "lia";
    const field = await page.context().newPage();
    await field.goto(`/#/lancamentos/${entry.id}`);
    await expect(field.locator(".review-history li")).toHaveCount(2);
    await expect(sheet(field)).not.toContainText(
      /Frigorífico fictício|R\$|entrega|São distintas|É a mesma/i,
    );
    await go(field, sheets(sale.id), "Esta tela é da gestão");
    await expect(button(field, "Registrar entrega")).toHaveCount(0);
  });
}

test("F21-CA15 • escolher a segunda de duas entregas não liga a primeira", async ({ page }) => {
  const { farm, sale } = await prepare(page, cattleSale);
  deliverElsewhere(farm, sale);
  const another = farm.sales.keep({ ...cattleSale, id: coffeeSale.id }) as typeof sale;
  deliverElsewhere(farm, another);
  const entry = exit(farm);
  await page.goto(`/#/pendencias/${entry.id}`);
  await expect(button(page, "É a mesma")).toBeDisabled();
  await radio(page, /Entrega 2,/).check();
  await button(page, "É a mesma").click();
  await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible();
  expect(farm.deliveries.items.map((item) => item.entryId)).toEqual([null, entry.id]);
  expect(herd(farm).physical).toBe("2");
});

test("F21-CA15 • corrigir a saída exige decidir sobre a entrega agora parecida", async ({
  page,
}) => {
  const { farm, sale } = await prepare(page, cattleSale);
  deliverElsewhere(farm, sale);
  const entry = exit(farm, "reviewed", 1);
  await page.goto(`/#/pendencias/${entry.id}`);
  await button(page, "Corrigir com motivo").click();
  await page.getByLabel("Quantidade de cabeças").fill("3");
  await radio(page, "Quantidade errada").check();
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Há uma entrega parecida")).toBeVisible();
  expect(herd(farm).physical).toBe("4");
  await button(page, "É a mesma").click();
  await expect(page.getByText("Correção salva", { exact: true })).toBeVisible();
  expect(herd(farm).physical).toBe("5");
  expect(bodies(farm, "/reviews")[1]).toEqual({
    expectedVersion: 2,
    decision: "correct",
    day: entry.day,
    operation: entry.operation,
    reason: "wrong_quantity",
    sameDeliveryId: farm.deliveries.items[0]?.id,
  });
});

test("F21-CA15 • confirmação de saídas distintas pela venda identifica pessoa e hora", async ({
  page,
}) => {
  const { farm, sale } = await prepare(page, cattleSale);
  exit(farm, "reviewed");
  await goTo(page, sale.id);
  await cattle(page, true);
  await button(page, "São distintas").click();
  await button(page, "Confirmar entrega").click();
  await expect(lines(page)).toContainText("Saídas distintas. Confirmação de Gestão em 8 de junho");
  expect(herd(farm).physical).toBe("2");
  expect(bodies(farm, "/deliveries")[1]).toEqual({
    expectedVersion: 1,
    unit: "head",
    day: sale.day,
    quantity: "3",
    carcassKg: "702",
    distinctConfirmed: true,
  });
  expect(farm.deliveries.items[0]?.distinctConfirmation).toEqual({
    actor: people.gestao.person,
    at: new Date(farm.quotes.now).toISOString(),
  });
});
