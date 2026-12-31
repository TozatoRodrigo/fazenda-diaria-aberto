import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { cattleSale, coffeeSale, milkSale, tankSale } from "../../web/sales-testing.js";
import { type Farm, hold, next, people, simulate, type Who } from "./farm.js";
import { settle, taking } from "./farm-collections.js";
import { lots } from "./farm-lots.js";
import { expired, now, type Offer, offerA, offerB, reference } from "./farm-quotes.js";
import { saleId } from "./farm-sales.js";
import { matrix } from "./matrix.js";
import { button, go, title } from "./screen.js";

// F20-CA7: confirmar, ler e cancelar a venda em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const place = `#/lotes/${lots.bags}/simular`;
const confirming = `#/vendas/nova/${lots.bags}`;
const search = "**/api/sales/search";
const sheetOf = (sale: { id: string }) => `#/vendas/${sale.id}`;

/** Uma oferta com tudo o que ocupa lugar: parcelas, bônus, desconto com nome e textos compridos. */
const full: Offer = {
  ...offerA,
  buyerAlias: "Cafeeira Irmãos Bragança do Norte",
  conditions: "Lote A, mesma qualidade, retirada na fazenda em até quinze dias depois do combinado",
  bonusCents: 25_050,
  bonusStatus: "extra",
  discounts: [
    { label: "Classificação da amostra", charge: { status: "extra", amountCents: 12_345 } },
  ],
};

type Start = { who?: Who; fill?: (farm: Farm) => void };
async function start(
  page: Page,
  context: BrowserContext,
  hash: string,
  { who = "gestao", fill }: Start = {},
) {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const ids = farm.quotes.keep(reference, full, expired, offerB);
  fill?.(farm);
  await page.goto(`/${hash}`);
  return { farm, ids };
}

/** O Tanque 1 com 520 L contados e 500 L retirados, dos quais o laticínio aceitou 495 L. */
function collected(farm: Farm) {
  const tank = farm.lots.items.find(({ id }) => id === lots.tank1);
  if (!tank) throw new Error("Falta o Tanque 1.");
  farm.lots.open(tank, { day: "2026-06-01", quantity: "520", unit: "litre" });
  farm.entries.add(people.lia.person, "06-08T16:20", {
    operation: taking("milk_collection", "500"),
    state: "reviewed",
  });
  settle(farm, "495", "resolve");
}
/** Uma venda de cada: café, gado, leite no tanque e leite já retirado. */
function four(farm: Farm) {
  collected(farm);
  for (const sale of [coffeeSale, cattleSale, tankSale, milkSale]) farm.sales.keep(sale);
}
/** 19 vendas de uma saca, da mais nova para a mais antiga na tela. */
function many(farm: Farm) {
  for (let order = 1; order <= 19; order += 1)
    farm.sales.keep({
      ...coffeeSale,
      id: saleId(order),
      subject: { product: "coffee", lotId: lots.bags, lotVersion: order, bags: "1" },
      reservedRemaining: "1",
    });
}

const main = (page: Page) => page.getByRole("main");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const offers = (page: Page) => page.getByRole("region", { name: "Vender por esta conta" });
const state = (page: Page) => page.locator(".lot-stock .sale-state");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
const item = (page: Page, sale: string) => page.locator(`#venda-${sale}`);
/** O saldo do lote chega depois da venda. */
const settled = (page: Page) => expect(main(page)).toContainText("Agora no lote:");

/** Faz a conta de 20 sacas com a oferta A e, se vier, a B. */
async function calculate(page: Page, first = "", second = "") {
  await button(page, "Ajustar simulação").click();
  await label(page, "Quantas sacas").fill("20");
  await label(page, "Oferta A").selectOption(first);
  await label(page, "Oferta B").selectOption(second);
  await button(page, "Calcular").click();
  await expect(offers(page)).toBeVisible();
}
async function reach(page: Page, offer = "") {
  await calculate(page, offer);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
}

matrix("F20", (check) => {
  test("F20-CA3 e CA7 • na simulação, só a referência, a oferta que se vende e a que não", async ({
    page,
    context,
  }) => {
    const { ids } = await start(page, context, place);
    await expect(offers(page)).toContainText("O preço de referência não fecha venda.");
    await check(page, "so-referencia");
    await calculate(page, ids[1], ids[2]);
    await expect(button(page, "Vender pela oferta A")).toBeVisible();
    await expect(offers(page)).toContainText("Esta oferta valia até 5 de junho.");
    await check(page, "ofertas");
  });

  test("F20-CA1 e CA7 • conferir os termos, enviar e abrir a venda confirmada", async ({
    page,
    context,
  }) => {
    const { farm, ids } = await start(page, context, place);
    await reach(page, ids[1]);
    await check(page, "confirmar");
    await label(page, "Dia da venda").fill("2026-06-09");
    await button(page, "Confirmar venda").click();
    await expect(label(page, "Dia da venda")).toBeFocused();
    await check(page, "dia-errado");
    await label(page, "Dia da venda").fill("2026-06-08");
    const answer = await hold(farm, page, "**/api/sales");
    await button(page, "Confirmar venda").click();
    await expect(button(page, "Confirmando…")).toBeVisible();
    await check(page, "confirmando");
    answer.arrive();
    await expect(notice(page, "Venda confirmada")).toBeVisible();
    await settled(page);
    await check(page, "confirmada");
  });

  test("F20-CA2 e CA7 • sem confirmação, saldo que mudou e endereço sem simulação", async ({
    page,
    context,
  }) => {
    const { farm, ids } = await start(page, context, confirming);
    await expect(page.getByText("A venda começa na simulação")).toBeVisible();
    await check(page, "sem-simulacao");
    await go(page, place, "Simular venda");
    await reach(page, ids[3]);
    await next(page, "**/api/sales", (route) => route.abort());
    await button(page, "Confirmar venda").click();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "sem-confirmacao");
    await link(page, "Voltar à simulação").click();
    await expect(offers(page)).toContainText("Uma venda ainda está sem confirmação");
    await check(page, "simulacao-sem-confirmacao");
    // O pedido não tinha chegado, e o saldo mudou antes de ele se repetir.
    const lot = farm.lots.items.find(({ id }) => id === lots.bags);
    Object.assign(lot ?? {}, { version: 2 });
    await link(page, "Conferir a venda").click();
    await button(page, "Tentar de novo").click();
    await expect(refused(page)).toContainText("O lote mudou depois da simulação");
    await expect(link(page, "Rever simulação")).toBeVisible();
    await check(page, "saldo-mudou");
  });

  test("F20-CA5 e CA7 • buscando, sem resposta, lista vazia e uma venda de cada", async ({
    page,
    context,
  }) => {
    const { farm } = await start(page, context, "#/lotes");
    await expect(title(page, "Lotes")).toBeVisible();
    const answer = await hold(farm, page, search);
    await go(page, "#/vendas", "Vendas");
    await expect(page.getByText("Buscando as vendas…")).toBeVisible();
    await check(page, "buscando");
    answer.lose();
    await expect(page.getByText("Não foi possível abrir as vendas")).toBeVisible();
    await check(page, "lista-sem-resposta");
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Nenhuma venda confirmada ainda")).toBeVisible();
    await check(page, "lista-vazia");
    four(farm);
    await button(page, "Atualizar").click();
    await expect(notice(page, "4 vendas")).toBeVisible();
    await check(page, "lista");
  });

  test("F20-CA5 e CA7 • cancelar sem motivo, a venda que já mudou e a cancelada", async ({
    page,
    context,
  }) => {
    const { farm } = await start(page, context, sheetOf(coffeeSale), {
      fill: (farm) => farm.sales.keep(coffeeSale),
    });
    await settled(page);
    await button(page, "Cancelar esta venda").click();
    await button(page, "Cancelar venda").click();
    await expect(page.getByText("Escolha o motivo do cancelamento.")).toBeVisible();
    await check(page, "sem-motivo");
    await page.getByRole("radio", { name: "O comprador desistiu" }).check();
    Object.assign(farm.sales.items[0] ?? {}, { version: 2 });
    await button(page, "Cancelar venda").click();
    await expect(refused(page)).toContainText("Esta venda já mudou");
    await check(page, "ja-mudou");
    await button(page, "Reler a venda").click();
    await expect(refused(page)).toHaveCount(0);
    await button(page, "Cancelar esta venda").click();
    // Relida, a venda guarda o motivo que a pessoa já tinha escolhido.
    await expect(page.getByRole("radio", { name: "O comprador desistiu" })).toBeChecked();
    await button(page, "Cancelar venda").click();
    await expect(notice(page, "Venda cancelada")).toBeVisible();
    await settled(page);
    await check(page, "cancelada");
  });

  test("F20-CA4 e CA7 • gado por arroba, leite do tanque, leite já retirado e venda com entrega", async ({
    page,
    context,
  }) => {
    const { farm } = await start(page, context, sheetOf(cattleSale), { fill: four });
    await settled(page);
    await check(page, "gado");
    await go(page, sheetOf(tankSale), "Venda");
    await settled(page);
    await check(page, "leite-no-tanque");
    await go(page, sheetOf(milkSale), "Venda");
    await expect(state(page)).toHaveText("Leite já retirado. Falta o acerto");
    await check(page, "leite-retirado");
    const coffee = farm.sales.items.find(({ id }) => id === coffeeSale.id);
    Object.assign(coffee ?? {}, {
      state: "part_delivered",
      delivered: "5",
      reservedRemaining: "15",
    });
    await go(page, sheetOf(coffeeSale), "Venda");
    await expect(main(page)).toContainText("Já houve entrega.");
    await settled(page);
    await check(page, "com-entrega");
    await go(page, `#/vendas/${saleId(99)}`, "Venda");
    await expect(refused(page)).toContainText("Esta venda não está disponível");
    await check(page, "indisponivel");
  });

  test("F20-CA7 e CA9 • para a equipe, a venda é da gestão", async ({ page, context }) => {
    await start(page, context, sheetOf(coffeeSale), { who: "lia", fill: four });
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "equipe");
  });

  test("F20-CA7 • confirmar e cancelar por toque ou teclado, da simulação até a lista", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { farm, ids } = await start(page, context, place);
    await calculate(page, ids[3]);
    /** Chega com Tab, ou com Shift e Tab ao que ficou para trás. */
    const reach = async (control: Locator) => {
      await expect(control).toBeVisible();
      const behind = await control.evaluate((element) => {
        const from = document.activeElement;
        if (!from) return false;
        return Boolean(element.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      for (let tabs = 0; tabs < 80; tabs += 1) {
        await page.keyboard.press(behind ? "Shift+Tab" : "Tab");
        if (await control.evaluate((element) => element === document.activeElement)) break;
      }
      await expect(control).toBeFocused();
    };
    /** Toca com o dedo ou chega pelo teclado e confirma com esta tecla. */
    const use = async (control: Locator, key = "Enter") => {
      if (hasTouch) return control.tap();
      await reach(control);
      await page.keyboard.press(key);
    };
    await use(button(page, "Vender pela oferta A"));
    await expect(title(page, "Confirmar venda")).toBeFocused();
    await use(button(page, "Confirmar venda"));
    await expect(notice(page, "Venda confirmada")).toBeVisible();
    await expect(title(page, "Venda")).toBeFocused();
    await settled(page);
    await use(button(page, "Cancelar esta venda"));
    await expect(page.getByRole("heading", { name: "Cancelar esta venda?" })).toBeFocused();
    // Dois toques em menos de meio segundo contam como toque duplo, que a pergunta ignora de propósito.
    if (hasTouch) await page.waitForTimeout(600);
    await use(button(page, "Manter a venda"));
    await expect(button(page, "Cancelar esta venda")).toBeFocused();
    if (hasTouch) {
      await button(page, "Cancelar esta venda").tap();
      await page.waitForTimeout(600);
    } else await page.keyboard.press("Enter");
    const withdrew = page.getByRole("radio", { name: "O comprador desistiu" });
    // No toque, o alvo é a linha inteira da opção.
    if (hasTouch) await page.getByText("O comprador desistiu", { exact: true }).tap();
    else await use(withdrew, "Space");
    await expect(withdrew).toBeChecked();
    // Com letra grande a tela rola entre os dois toques, e o botão fica onde estava a opção.
    if (hasTouch) await page.waitForTimeout(600);
    await use(button(page, "Cancelar venda"));
    await expect(notice(page, "Venda cancelada")).toBeVisible();
    await expect(title(page, "Venda")).toBeFocused();
    await settled(page);
    await use(link(page, "Voltar às vendas"));
    await expect(item(page, saleId(1))).toContainText("Cancelada");
    await expect(item(page, saleId(1))).toBeFocused();
    expect(farm.sales.items).toMatchObject([{ state: "cancelled", version: 2 }]);
  });
});

/** Espera a rolagem parar depois de girar. */
const still = (page: Page) =>
  page.evaluate(async () => {
    let last = -1;
    for (let same = 0; same < 5; ) {
      await new Promise(requestAnimationFrame);
      same = scrollY === last ? same + 1 : 0;
      last = scrollY;
    }
  });

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  const turned = { width: size.height, height: size.width };
  const name = `${size.width} × ${size.height}`;
  /** Gira três vezes. O controle em foco continua em foco e à vista. */
  async function turn(page: Page, control: Locator) {
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  }

  test(`F20-CA7 • girar mantém o dia da venda e o motivo escolhidos, com o foco à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    const { ids } = await start(page, context, place);
    await reach(page, ids[1]);
    const day = label(page, "Dia da venda");
    await day.fill("2026-06-05");
    await turn(page, day);
    await expect(day).toHaveValue("2026-06-05");
    await page.setViewportSize(size);
    // A oferta é de 8 de junho. O dia da venda é escolha da gestão, e o servidor confere.
    await day.fill("2026-06-08");
    await button(page, "Confirmar venda").click();
    await expect(notice(page, "Venda confirmada")).toBeVisible();
    await settled(page);
    await button(page, "Cancelar esta venda").click();
    const reason = page.getByRole("radio", { name: "Dia errado" });
    await reason.check();
    await reason.focus();
    await turn(page, reason);
    await expect(reason).toBeChecked();
  });

  test(`F20-CA7 • girar mantém à vista a venda em foco na lista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(page, context, "#/vendas", { fill: many });
    await expect(notice(page, "19 vendas")).toBeVisible();
    await item(page, saleId(8)).click();
    await expect(state(page)).toHaveText("Reservada");
    await page.goBack();
    await expect(item(page, saleId(8))).toBeFocused();
    await turn(page, item(page, saleId(8)));
  });
}
