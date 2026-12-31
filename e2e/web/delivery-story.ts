import { expect, type Page } from "@playwright/test";
import type { Sale } from "../../web/sales-api.js";
import { cattleSale, coffeeSale, tankSale } from "../../web/sales-testing.js";
import { type Farm, people, simulate, type Who } from "./farm.js";
import { taking } from "./farm-collections.js";
import { lots } from "./farm-lots.js";
import { now } from "./farm-quotes.js";
import { button } from "./screen.js";

export const sheets = (id: string) => `#/vendas/${id}`;
export const pathOf = (sale: Sale) => `/api/sales/${sale.id}/deliveries`;
export const lines = (page: Page) => page.locator(".delivery-list li");
export const weight = (page: Page) => page.getByLabel("Peso de carcaça em kg");
export const bagsOut = (page: Page) => page.getByLabel(/Quantas sacas de 60\s*kg saíram/);
export const headsOut = (page: Page) => page.getByLabel("Quantas cabeças saíram");
export const radio = (page: Page, name: string | RegExp) => page.getByRole("radio", { name });
export const warned = (page: Page) => page.getByText("Depois de confirmar, não dá para desfazer");
export const waitSaved = (page: Page) =>
  expect(page.getByText("Entrega guardada", { exact: true })).toBeVisible();
export const herd = (farm: Farm) => lotOf(farm, lots.steers);
export const exit = (farm: Farm, state: "pending" | "reviewed" = "pending", heads = 3) =>
  farm.entries.add(people.lia.person, "06-08T15:10", {
    operation: { kind: "cattle_out", unit: "head", heads, lotId: lots.steers },
    state,
  });

export function lotOf(farm: Farm, id: string) {
  const lot = farm.lots.items.find((item) => item.id === id);
  if (!lot) throw new Error("Falta o lote da venda.");
  return lot;
}

/** Tanque de 520 L com 500 L reservados, antes de a equipe anotar a retirada. */
export const tank: Sale = {
  ...tankSale,
  subject: { product: "milk", source: "tank", lotId: lots.tank1, lotVersion: 1, litres: "500" },
  reservedRemaining: "500",
  original: {
    ...tankSale.original,
    pricedQuantity: "500",
    grossCents: 135_000,
    netCents: 135_000,
    expected: [{ dueOn: "2026-07-15", amountCents: 135_000 }],
  },
};

export const collect = (farm: Farm) =>
  farm.entries.add(people.lia.person, "06-08T16:00", {
    operation: taking("milk_collection", "500"),
  });

export async function prepare(page: Page, example: Sale = coffeeSale, who: Who = "gestao") {
  const time = example.subject.product === "coffee" ? "2026-06-10T16:35:00-03:00" : now;
  await page.clock.install({ time: new Date(time) });
  const farm = await simulate(page.context(), [], who);
  farm.quotes.now = time;
  farm.lots.open(herd(farm), { day: "2026-06-01", quantity: "8", unit: "head" });
  farm.lots.open(lotOf(farm, lots.tank1), { day: "2026-06-01", quantity: "520", unit: "litre" });
  // `farm.sales` expõe o formato amplo da API. Os exemplos desta história já são ofertas válidas.
  const sale = farm.sales.keep(example) as Sale;
  return { farm, sale };
}

export async function coffee(page: Page, quantity: string, day?: string) {
  await button(page, "Registrar entrega").click();
  await bagsOut(page).fill(quantity);
  if (day) await page.getByLabel("Dia da entrega").fill(day);
  await button(page, "Conferir entrega").click();
}

export async function cattle(page: Page, reviewed = false) {
  await button(page, "Registrar entrega").click();
  await expect(button(page, "Conferir entrega")).toBeEnabled();
  if (reviewed) await radio(page, "Não, ainda está no lote").check();
  await headsOut(page).fill("3");
  await weight(page).fill("702");
  await button(page, "Conferir entrega").click();
  await expect(warned(page)).toBeVisible();
  await button(page, "Confirmar entrega").click();
}

/** Uma entrega já gravada em outra aba, sem interferir nos pedidos medidos na tela. */
export function deliverElsewhere(farm: Farm, sale: Sale = cattleSale, quantity = "3") {
  const beef = sale.subject.product === "beef";
  const response = farm.deliveries.answer({
    path: `POST ${pathOf(sale)}`,
    person: people.gestao.person,
    role: "manager",
    body: {
      expectedVersion: sale.version,
      day: sale.day,
      quantity,
      ...(beef ? { unit: "head", carcassKg: "702" } : { unit: "bag60kg" }),
    },
    once: (write) => write(),
  });
  expect(response?.status).toBe(201);
}
