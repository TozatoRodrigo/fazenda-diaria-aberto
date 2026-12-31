import type { BrowserContext, Page } from "@playwright/test";
import type { Sale } from "../../web/sales-api.js";
import { milkSale } from "../../web/sales-testing.js";
import type { Statement } from "../../web/settlement-api.js";
import { people, simulate, type Who } from "./farm.js";
import { settle, taking } from "./farm-collections.js";
import { lots } from "./farm-lots.js";
import { button } from "./screen.js";

// O mês do leite é o da coleta. O demonstrativo e os dois recebimentos são de julho.
const now = "2026-07-20T16:35:00-03:00";
export const salePath = `#/vendas/${milkSale.id}`;
export const writePath = `${salePath}/acerto`;
export const june: Statement = {
  day: "2026-07-02",
  referenceMonth: "2026-06",
  acceptedLitres: "495",
  amountCents: 125_000,
  reason: "mismatch",
  installments: [
    { dueOn: "2026-07-10", amountCents: 75_000 },
    { dueOn: "2026-07-20", amountCents: 50_000 },
  ],
};

const juneMilk: Sale = {
  ...milkSale,
  offer: {
    ...milkSale.offer,
    data: {
      ...milkSale.offer.data,
      price: { product: "milk", unit: "litre", unitPriceCents: 250 },
      bonusStatus: "extra",
      bonusCents: 4950,
      discounts: [{ label: "Desconto adicional", charge: { status: "extra", amountCents: 2500 } }],
      paymentSchedule: [{ dueOn: "2026-07-10", shareBps: 10_000 }],
    },
  },
  original: {
    ...milkSale.original,
    grossCents: 123_750,
    bonusCents: 4950,
    discountCents: 2500,
    netCents: 126_200,
    expected: [{ dueOn: "2026-07-10", amountCents: 126_200 }],
  },
};

export async function prepare(context: BrowserContext, who: Who = "gestao", disputed = false) {
  await context.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  farm.quotes.now = now;
  const tank = farm.lots.items.find(({ id }) => id === lots.tank1);
  if (!tank) throw new Error("Falta o tanque.");
  farm.lots.open(tank, { day: "2026-06-01", quantity: "520", unit: "litre" });
  farm.entries.add(people.lia.person, "06-08T16:20", {
    operation: taking("milk_collection", "500"),
    state: "reviewed",
  });
  settle(farm, "495", disputed ? "dispute" : "resolve");
  const collection = farm.collections.items[0];
  if (!collection) throw new Error("Falta a coleta.");
  // Com divergência a venda nasceu antes da retirada. Só o aceite da coleta está em discussão.
  const sale = structuredClone(juneMilk);
  if (disputed) {
    sale.subject = {
      product: "milk",
      source: "tank",
      lotId: tank.id,
      lotVersion: 1,
      litres: "500",
    };
    sale.delivered = "500";
    sale.version = 2;
    sale.original = {
      ...sale.original,
      pricedQuantity: "500",
      grossCents: 125_000,
      netCents: 127_450,
      expected: [{ dueOn: "2026-07-10", amountCents: 127_450 }],
    };
  }
  collection.saleId = sale.id;
  farm.sales.items.unshift(sale);
  return { farm, sale, tank, collection };
}

export const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
export const account = (page: Page) => page.locator(".sale-account");
export const receiveLink = (page: Page) =>
  page.getByRole("link", { name: "Registrar recebimento", exact: true });
export async function fillMilk(page: Page, complete = true) {
  await label(page, "Valor do acerto, em reais").fill("1.250");
  await label(page, "Dia do acerto").fill(june.day);
  if (complete) {
    await page.getByRole("radio", { name: "A contagem não bate" }).check();
    await label(page, "Mês do leite").selectOption("2026-06");
    await label(page, "Litros aceitos").fill("495");
  }
  await button(page, "Mais uma parcela").click();
  await label(page, "Vencimento da parcela 1").fill("2026-07-10");
  await label(page, "Valor da parcela 1").fill("750");
  await label(page, "Vencimento da parcela 2").fill("2026-07-20");
  await label(page, "Valor da parcela 2").fill(complete ? "500" : "499,99");
}
export async function payment(page: Page, amount: string, day = "2026-07-11") {
  await label(page, "Valor recebido, em reais").fill(amount);
  await label(page, "Dia do recebimento").fill(day);
  await button(page, "Conferir recebimento").click();
}
