import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, slow, title } from "./screen.js";
import { holdAnswer, open, query } from "./server.js";

// Preços e ofertas com a API e o banco de verdade. Os testes dividem o banco, então cada um inventa
// o próprio comprador ou a própria origem. A situação do preço depende do dia de hoje na fazenda.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const items = (page: Page, text: string) => page.locator(".quote").filter({ hasText: text });
const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** O que o banco guardou de uma origem, na ordem em que chegou. */
const keptFrom = (source: string) =>
  query<{ quotedOn: string; buyer: string | null; data: Record<string, unknown> }>(
    `SELECT quoted_on::text AS "quotedOn", buyer_key AS buyer, data
       FROM quotes WHERE data->>'source' = $1 ORDER BY seq`,
    [source],
  );

type Common = { price: string; day: string; source: string };
async function fillCommon(page: Page, { price, day, source }: Common) {
  await pick(page, "Café");
  await label(page, "Preço por saca de 60 kg").fill(price);
  await label(page, "Categoria").fill("Conilon beneficiado");
  await page.getByLabel(/^Dia d[ao] (oferta|preço)$/).fill(day);
  await label(page, "Praça").fill("Interior do ES");
  await label(page, "Origem").fill(source);
  await label(page, "Condições de qualidade").fill("Lote A, mesma qualidade");
}

test("F16-CA3 e CA4 • a API recusa a parcela antes da oferta, a resposta perdida não repete a oferta, e a nova não apaga a anterior", async ({
  page,
}) => {
  const buyer = invent("Cafeeira");
  const source = invent("Telefone");
  const [yesterday, first, second] = [dayAt(-1), dayAt(30), dayAt(60)];
  await open(page, "gestao");
  await go(page, "#/precos/oferta", "Nova oferta");
  await label(page, "Comprador").fill(buyer);
  await fillCommon(page, { price: "840", day: yesterday, source });
  await label(page, "Vale até").fill(dayAt(2));
  await page.locator("#due-1").fill(first);
  await page.locator("#share-1").fill("60");
  await button(page, "Mais uma parcela").click();
  await page.locator("#due-2").fill(second);
  await expect(page.locator("#share-2")).toHaveValue("40");

  // A tela barra a parcela antes de enviar. Aqui o dia muda no caminho, para a recusa vir da API.
  // A tela não lê o corpo de um 400, e o navegador o descarta. Por isso ele é lido no caminho.
  const answers: [number, unknown][] = [];
  await page.route(
    "**/api/quotes",
    async (route) => {
      const input = route.request().postDataJSON();
      input.paymentSchedule[1].dueOn = dayAt(-2);
      const response = await route.fetch({ postData: input });
      answers.push([response.status(), await response.json()]);
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const refused = page.waitForResponse("**/api/quotes");
  await button(page, "Guardar oferta").click();
  expect((await refused).status()).toBe(400);
  expect(answers).toEqual([[400, { code: "INVALID_INPUT" }]]);
  await expect(page.getByRole("alert")).toContainText("A oferta não foi guardada");
  await expect(page.getByRole("alert")).toContainText("Confira datas, parcelas e unidade.");
  await expect(label(page, "Comprador")).toHaveValue(buyer);
  await expect(label(page, "Preço por saca de 60 kg")).toHaveValue("840");
  await expect(page.locator("#due-2")).toHaveValue(second);
  expect(await keptFrom(source)).toEqual([]);

  const lost = await holdAnswer(page, "/api/quotes");
  await button(page, "Guardar oferta").click();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByRole("alert")).toContainText("Ainda não há confirmação");
  const repeated = page.waitForResponse("**/api/quotes");
  await button(page, "Guardar oferta").click();
  expect((await repeated).status()).toBe(200);
  await expect(page.getByText("Oferta guardada", { exact: true })).toBeVisible(slow);
  await expect(items(page, buyer)).toHaveCount(1);
  await expect(items(page, buyer)).toContainText("Valendo");
  const before = await keptFrom(source);
  expect(before).toMatchObject([
    {
      quotedOn: yesterday,
      buyer: buyer.toLowerCase(),
      data: {
        kind: "offer",
        buyerAlias: buyer,
        price: { product: "coffee", unit: "bag60kg", unitPriceCents: 84_000 },
        paymentSchedule: [
          { dueOn: first, shareBps: 6000 },
          { dueOn: second, shareBps: 4000 },
        ],
      },
    },
  ]);

  // Outra oferta do mesmo comprador entra ao lado da primeira.
  await go(page, "#/precos/oferta", "Nova oferta");
  await label(page, "Comprador").fill(buyer.toUpperCase());
  await fillCommon(page, { price: "852,50", day: dayAt(0), source });
  await label(page, "Vale até").fill(dayAt(0));
  await page.locator("#due-1").fill(dayAt(0));
  await page.locator("#share-1").fill("100");
  await button(page, "Guardar oferta").click();
  await expect(page.getByText("Oferta guardada", { exact: true })).toBeVisible(slow);

  // O apelido vale inteiro, em maiúsculas ou não. O começo dele não acha nada.
  const find = async (typed: string) => {
    if (!(await label(page, "De").isVisible())) await button(page, "Filtros").click();
    await page.getByRole("textbox", { name: "Comprador" }).fill(typed);
    const found = page.waitForResponse("**/api/quotes/search");
    await button(page, "Buscar").click();
    expect((await found).status()).toBe(200);
  };
  await find(buyer.toLowerCase());
  await expect(page.locator(".asked")).toContainText(/^2 preços, /);
  const [newer, older] = [page.locator(".quote").first(), page.locator(".quote").last()];
  await expect(newer).toContainText(/R\$\s852,50/);
  await expect(newer).not.toContainText("Preço anterior");
  await expect(older).toContainText(/R\$\s840 por saca/);
  await expect(older).toContainText("Preço anterior");
  await find(buyer.slice(0, -1));
  await expect(page.locator(".asked")).toContainText(/^Nenhum preço, /);
  expect((await keptFrom(source))[0]).toEqual(before[0]);
  expect(await keptFrom(source)).toHaveLength(2);
});

test("F16-CA2, CA5 e CA9 • a referência não tem comprador nem vira link, e a vencida ou sem validade não vale hoje", async ({
  page,
}) => {
  const source = `https://preco.example/${randomUUID().slice(0, 8)}`;
  await open(page, "gestao");
  await go(page, "#/precos/referencia", "Nova referência");
  await expect(page.getByLabel("Comprador")).toHaveCount(0);
  await fillCommon(page, { price: "830", day: dayAt(-3), source });
  await label(page, "Vale até").fill(dayAt(-1));
  await button(page, "Guardar referência").click();
  await expect(page.getByText("Referência guardada", { exact: true })).toBeVisible(slow);
  await expect(title(page, "Preços e ofertas")).toBeVisible();
  await expect(items(page, source)).toHaveCount(1);
  await expect(items(page, source)).toContainText("Vencida");

  await go(page, "#/precos/referencia", "Nova referência");
  await fillCommon(page, { price: "831", day: dayAt(-2), source });
  await pick(page, "Sem validade conferida");
  await button(page, "Guardar referência").click();
  await expect(items(page, source)).toHaveCount(2);
  const unchecked = items(page, source).filter({ hasText: /R\$\s831 por saca/ });
  await expect(unchecked).toContainText("Sem validade conferida");
  await expect(unchecked).toContainText("Não serve como preço de hoje.");
  await expect(items(page, source).filter({ hasText: "Valendo" })).toHaveCount(0);
  await expect(page.locator('a[href*="preco.example"]')).toHaveCount(0);

  // Depois de abrir de novo, tudo vem do banco.
  await page.reload();
  await expect(items(page, source)).toHaveCount(2);
  await expect(page.locator('a[href*="preco.example"]')).toHaveCount(0);
  expect(await keptFrom(source)).toMatchObject([
    { buyer: null, data: { kind: "reference", validThrough: dayAt(-1) } },
    { buyer: null, data: { kind: "reference", validThrough: null } },
  ]);
});
