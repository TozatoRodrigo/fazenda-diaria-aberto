import { expect, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import {
  agreed,
  ask,
  type Commit,
  collected,
  dayAt,
  invent,
  keep,
  litre,
  offerOf,
  stored,
} from "./sale-server.js";
import { button, go, hides, leave, slow } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query } from "./server.js";
import { account, label, payment, receiveLink } from "./settlement-story.js";
import { put } from "./translations.js";

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

test("F22-CA1, CA2, CA5, CA7 a CA9 • demonstrativo, sessão nova, resposta perdida e acesso de campo, com banco real", async ({
  page,
  browser,
  baseURL,
}) => {
  await open(page, "gestao");
  const market = invent("Praça");
  const { lot, collection } = await collected(page, market);
  const offerId = await keep(
    page,
    "/api/quotes",
    offerOf(
      market,
      { ...litre, unitPriceCents: 250 },
      {
        bonusStatus: "extra",
        bonusCents: 4950,
        discounts: [
          { label: "Desconto adicional", charge: { status: "extra", amountCents: 2500 } },
        ],
      },
    ),
  );
  const sale = await keep(page, "/api/sales", {
    subject: {
      product: "milk",
      source: "accepted",
      collectionId: collection.id,
      collectionVersion: collection.version,
    },
    candidate: { offerId },
    ...agreed(126_200),
  } satisfies Commit);
  const path = `/api/sales/${sale}`;
  const place = `#/vendas/${sale}`;
  const statement = {
    expectedVersion: 1,
    day: dayAt(0),
    reason: "mismatch",
    referenceMonth: dayAt(-1).slice(0, 7),
    acceptedLitres: "495",
    amountCents: 125_000,
    installments: [
      { dueOn: dayAt(0), amountCents: 75_000 },
      { dueOn: dayAt(2), amountCents: 50_000 },
    ],
  } satisfies components["schemas"]["Settlement"];
  const stock = await stored(lot);
  expect(stock).toMatchObject({ physical: "20", reserved: "0" });
  await go(page, place, "Venda");
  await account(page).getByRole("link", { name: "Conferir o acerto" }).click();
  await label(page, "Valor do acerto, em reais").fill("1.250");
  await label(page, "Mês do leite").selectOption(statement.referenceMonth);
  await label(page, "Litros aceitos").fill("495");
  await page.getByRole("radio", { name: "A contagem não bate" }).check();
  await button(page, "Mais uma parcela").click();
  for (const [i, due] of statement.installments.entries()) {
    await label(page, `Vencimento da parcela ${i + 1}`).fill(due.dueOn);
    await label(page, `Valor da parcela ${i + 1}`).fill(String(due.amountCents / 100));
  }
  await button(page, "Revisar o acerto").click();
  await button(page, "Confirmar acerto").click();
  await expect(receiveLink(page)).toHaveCount(2, slow);
  const saved = (await ask(page, path)).body as components["schemas"]["Sale"];
  expect(saved).toMatchObject({
    original: { netCents: 126_200 },
    state: "settled",
    settlement: statement,
    settlementDeltaCents: -1200,
    receivedCents: 0,
  });
  expect(await stored(lot)).toEqual(stock);
  const titles = await query<{ id: string }>(
    "SELECT id FROM installments WHERE settlement_id = $1 ORDER BY position",
    [saved.settlementId],
  );
  expect(titles).toHaveLength(2);
  const [first, second] = titles;
  if (!first || !second || !baseURL) throw new Error("Faltam a origem ou as parcelas.");
  await receiveLink(page).first().click();
  await payment(page, "750", dayAt(0));
  const lost = await holdAnswer(page, "/payments");
  await button(page, "Confirmar recebimento").dblclick();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByText("Ainda sem confirmação")).toBeVisible();
  const repeated = page.waitForResponse("**/payments");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(page.getByText("Recebimento guardado")).toBeVisible(slow);

  // F30-Q1: quem procura em Gastos pelo nome que a tela dá encontra a parcela no banco de verdade.
  await go(page, "#/gastos", "Gastos");
  const filters = page.locator('[aria-controls="filtros"]');
  const rows = page.locator(".finance-lines > li");
  const users = await query<{ id: string }>("SELECT id FROM users");
  const ids = users.map(({ id }) => id);
  for (const [one, name] of [
    ["en", "Milk settlement"],
    ["es", "Liquidación de leche"],
    ["pt-BR", "Acerto de leite"],
  ] as const) {
    await put(page, one, ids);
    if (await filters.isVisible()) await filters.click();
    await page.locator("#category").fill(name);
    await page.locator("#category").press("Enter");
    await expect(page.locator(".asked")).toContainText(name, slow);
    const received = rows.filter({ hasText: /R\$\s750(?!\d)/ }).filter({ hasText: name });
    await expect(received.first()).toBeVisible(slow);
    expect(new Set(await rows.locator(".finance-line > strong").allInnerTexts())).toEqual(
      new Set([name]),
    );
  }
  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  await go(page, place, "Esta tela é da gestão");
  await hides(page, ["1.250", "Acerto de leite", "Valor recebido"]);
  const denied = { status: 403, body: { code: "FORBIDDEN" } };
  expect(await ask(page, path)).toEqual(denied);
  expect(await ask(page, `${path}/settlements`, statement)).toEqual(denied);
  expect(
    await ask(page, `/api/installments/${second.id}/payments`, {
      expectedVersion: 1,
      day: dayAt(0),
      amountCents: 50_000,
    }),
  ).toEqual(denied);

  const other = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
    locale: "pt-BR",
  });
  try {
    await open(other, "gestao");
    await go(other, place, "Venda");
    await expect(account(other).locator(".settlement-sums dd")).toHaveText(
      ["R$ 500", "R$ 750"],
      slow,
    );
    await expect(account(other)).toContainText("R$ 12 a menos que a estimativa");
    await expect(receiveLink(other)).toHaveCount(1, slow);
    await expect(receiveLink(other)).toHaveAttribute("href", `${place}/parcela/${second.id}`);
    const after = (await ask(other, path)).body;
    expect(after).toMatchObject({
      ...saved,
      version: 3,
      state: "part_paid",
      receivedCents: 75_000,
    });
    expect(
      await query(
        "SELECT installment_id AS id, day::text, amount_cents::int AS cents FROM cash_moves WHERE installment_id IN ($1,$2)",
        [first.id, second.id],
      ),
    ).toEqual([{ id: first.id, day: dayAt(0), cents: 75_000 }]);
    expect(await stored(lot)).toEqual(stock);
  } finally {
    await other.context().close();
  }
});
