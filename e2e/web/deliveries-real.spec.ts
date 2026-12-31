import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { cattle, coffee, lines, warned, weight } from "./delivery-story.js";
import { taking } from "./farm-collections.js";
import {
  addLot,
  agreed,
  ask,
  bag,
  bags,
  type Commit,
  dayAt,
  invent,
  keep,
  litre,
  milk,
  offerOf,
  stored,
  twenty,
} from "./sale-server.js";
import { button, go, slow, title } from "./screen.js";
import { holdAnswer, open } from "./server.js";

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });
test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status()).toBe(401);
});

const show = (page: Page, id: string) => go(page, `#/vendas/${id}`, "Venda");
const deliveries = (id: string) => `/api/sales/${id}/deliveries`;
const fresh = (page: Page, id: string) => ask(page, `/api/sales/${id}`);
type Input = components["schemas"]["EntryInput"];
const record = (page: Page, operation: Input["operation"]) =>
  keep(page, "/api/entries", {
    occurredAt: new Date().toISOString(),
    day: dayAt(0),
    operation,
  } satisfies Input);

test("F21-CA1, CA4 e CA7 • guardar uma vez, ler em sessão nova e paginar na ordem da entrega", async ({
  page,
  browser,
}) => {
  await open(page, "gestao");
  const market = invent("Praça");
  const lot = await addLot(page, market, bags, "100");
  const offer = await keep(page, "/api/quotes", offerOf(market, bag, { quotedOn: dayAt(-2) }));
  const id = await keep(page, "/api/sales", { ...twenty(lot, offer), day: dayAt(-2) });
  await show(page, id);
  await coffee(page, "8", dayAt(-1));
  const lost = await holdAnswer(page, deliveries(id));
  await button(page, "Confirmar entrega").dblclick();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await button(page, "Tentar de novo").click();
  await expect(lines(page)).toHaveCount(1, slow);
  expect(await stored(lot)).toMatchObject({ physical: "92", reserved: "12" });
  await coffee(page, "12", dayAt(0));
  await button(page, "Confirmar entrega").click();
  await expect(lines(page)).toHaveCount(2, slow);
  expect(await stored(lot)).toMatchObject({ physical: "80", reserved: "0" });
  const other = await browser.newPage({
    baseURL: settings("e2e").origin,
    viewport: { width: 390, height: 844 },
    locale: "pt-BR",
  });
  try {
    await open(other, "gestao");
    await show(other, id);
    await expect(lines(other)).toHaveCount(2, slow);
    const result = await fresh(other, id);
    expect(result.body).toMatchObject({
      delivered: "20",
      reservedRemaining: "0",
      state: "delivered",
      receivedCents: 0,
    });
    const path = `${deliveries(id)}/search`;
    const first = await ask(other, path, { limit: 1 });
    expect(first.body).toMatchObject({
      saleVersion: result.body.version,
      items: [{ day: dayAt(0), quantity: "12", reservedRemaining: "0", entryId: null }],
    });
    expect(first.body.nextCursor).toBeTruthy();
    const last = await ask(other, path, { limit: 1, cursor: first.body.nextCursor });
    expect(last.body).toMatchObject({
      saleVersion: result.body.version,
      items: [{ day: dayAt(-1), quantity: "8", reservedRemaining: "12", entryId: null }],
      nextCursor: null,
    });
    expect(first.body.items[0].id).not.toBe(last.body.items[0].id);
  } finally {
    await other.close();
  }
});

async function reserve(page: Page) {
  const market = invent("Praça");
  const lot = await addLot(
    page,
    market,
    { product: "beef", unit: "head", category: "Novilha", eligibleHeads: 8, weight: null },
    "8",
  );
  const offerId = await keep(
    page,
    "/api/quotes",
    offerOf(market, { product: "beef", unit: "arroba", unitPriceCents: 34_000 }),
  );
  const id = await keep(page, "/api/sales", {
    subject: {
      product: "beef",
      lotId: lot,
      lotVersion: 1,
      heads: 3,
      weight: { basis: "average", kg: "450", weighedOn: dayAt(0) },
    },
    candidate: { offerId, yieldBps: 5200 },
    ...agreed(1_591_200),
  } satisfies Commit);
  return { id, lot };
}

for (const first of ["saída", "entrega"] as const) {
  test(`F21-CA2, CA5, CA8, CA9 e CA15 • primeiro a ${first}, uma baixa e nada comercial no campo`, async ({
    page,
    browser,
  }) => {
    await open(page, "gestao");
    const { id, lot } = await reserve(page);
    const field = await browser.newPage({
      baseURL: settings("e2e").origin,
      viewport: { width: 390, height: 844 },
      locale: "pt-BR",
    });
    try {
      await open(field, "lia");
      const note = () => record(field, { kind: "cattle_out", lotId: lot, unit: "head", heads: 3 });
      let entry: string;
      if (first === "saída") {
        entry = await note();
        await show(page, id);
        await cattle(page);
        await button(page, "Conferir saída").click();
        await expect(weight(page)).toHaveValue("702", slow);
        await button(page, "Conferir entrega").click();
        await expect(warned(page)).toBeVisible();
        await button(page, "Aprovar e entregar").click();
      } else {
        await show(page, id);
        await cattle(page);
        await expect(lines(page)).toHaveCount(1, slow);
        entry = await note();
        await go(page, `#/pendencias/${entry}`, "Conferir");
        await button(page, "É a mesma").click();
      }
      await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible(slow);
      await show(page, id);
      await expect(lines(page)).toHaveCount(1, slow);
      await expect(lines(page)).toContainText("Peso de carcaça: 702 kg");
      const read = await ask(page, `${deliveries(id)}/search`, { limit: 1 });
      expect(read.body).toMatchObject({
        items: [{ entryId: entry, carcassKg: "702", quantity: "3", unit: "head" }],
        nextCursor: null,
      });
      expect(await stored(lot)).toMatchObject({ physical: "5", reserved: "0" });
      const visible = await ask(field, `/api/entries/${entry}`);
      expect(visible.body).toMatchObject({ state: "reviewed" });
      expect(JSON.stringify(visible.body)).not.toMatch(
        /suspected|delivery|saleId|buyer|carcass|cents/i,
      );
      expect((await ask(field, `${deliveries(id)}/search`, { limit: 1 })).status).toBe(403);
    } finally {
      await field.close();
    }
  });
}

test("F21-CA3 e CA8 • a aprovação entrega 500 L e preserva o aceite de 495 L na única coleta", async ({
  page,
}) => {
  await open(page, "gestao");
  const market = invent("Praça");
  const lot = await addLot(page, market, milk, "520");
  const offerId = await keep(page, "/api/quotes", offerOf(market, litre));
  const id = await keep(page, "/api/sales", {
    subject: { product: "milk", source: "tank", lotId: lot, lotVersion: 1, litres: "500" },
    candidate: { offerId },
    ...agreed(135_000),
  } satisfies Commit);
  const entry = await record(page, taking("milk_collection", "500", lot));
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Ligar a esta venda").click();
  await page.getByLabel("Litros aceitos pelo laticínio").fill("495");
  await button(page, "Conferir entrega").click();
  await button(page, "Aprovar e entregar").click();
  await expect(page.getByText("Registro conferido", { exact: true })).toBeVisible(slow);
  await show(page, id);
  await expect(lines(page)).toContainText("Aceito pelo laticínio: 495 L", slow);
  await expect(lines(page)).toContainText("Em discussão: 5 L", slow);
  await expect(button(page, "Registrar entrega")).toHaveCount(0);
  const found = await ask(page, "/api/collections/search", {
    from: dayAt(0),
    to: dayAt(0),
    lotId: lot,
  });
  expect(found.body.items).toMatchObject([
    {
      originId: entry,
      saleId: id,
      collectedLitres: "500",
      acceptedLitres: "495",
      disputedLitres: "5",
    },
  ]);
  expect(await stored(lot)).toMatchObject({ physical: "20", reserved: "0" });
  // Com a coleta resolvida nos mesmos 495 L, a entrega traz os mesmos números, e nada mais se discute.
  await lines(page).getByRole("link", { name: "Ver a coleta" }).click();
  await expect(title(page, "Coleta")).toBeVisible(slow);
  const [collection] = found.body.items;
  const resolved = await ask(page, `/api/collections/${collection.id}/acceptance`, {
    expectedVersion: collection.version,
    acceptedLitres: "495",
    decision: "resolve",
    reason: "mismatch",
  });
  expect(resolved.status).toBe(200);
  await show(page, id);
  await expect(lines(page)).toContainText("Aceito pelo laticínio: 495 L", slow);
  await expect(lines(page)).not.toContainText(/discuss|diferença/, slow);
});

test("F21-CA10, CA12 e CA13 • encerrar solta as duas sacas e conserva a entrega de 18", async ({
  page,
}) => {
  await open(page, "gestao");
  const market = invent("Praça");
  const lot = await addLot(page, market, bags, "100");
  const offer = await keep(page, "/api/quotes", offerOf(market, bag));
  const id = await keep(page, "/api/sales", twenty(lot, offer));
  await keep(page, deliveries(id), {
    expectedVersion: 1,
    quantity: "18",
    day: dayAt(0),
    unit: "bag60kg",
  });
  await show(page, id);
  await button(page, "Encerrar o que falta").click();
  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Encerrar restante").dblclick();
  await expect(page.getByText("Restante encerrado")).toBeVisible(slow);
  await expect(lines(page)).toHaveCount(1, slow);
  expect(await stored(lot)).toMatchObject({ physical: "82", reserved: "0" });
  expect((await fresh(page, id)).body).toMatchObject({
    delivered: "18",
    reservedRemaining: "0",
    ended: { kind: "closure", reason: "buyer_withdrew", quantity: "2" },
  });
});
