import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { button, go, slow, title } from "./screen.js";
import { holdAnswer, open, query } from "./server.js";

// Lotes com a API e o banco de verdade. Os testes dividem o banco, então cada um inventa o próprio nome.
test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const label = (page: Page) => page.getByLabel("Nome do lote");
const counted = (page: Page) => page.getByLabel("Dia da contagem");
const numbers = (page: Page) => page.locator(".lot-number");
const stock = (page: Page) => page.locator(".lot-stock");
const history = (page: Page) => page.locator(".lot-history li");
const pick = (page: Page, name: string) => page.getByRole("radio", { name }).check();
const told = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;

/** O que o banco guardou com este nome, sem distinguir maiúsculas. */
const kept = (name: string) =>
  query<{ label: string; weighedOn: string | null; physical: string | null; moves: number }>(
    `SELECT label, weighed_on::text AS "weighedOn", trim_scale(physical)::text AS physical,
            (SELECT count(*)::int FROM stock_moves WHERE lot_id = lots.id) AS moves
       FROM lots WHERE lower(label) = lower($1)`,
    [name],
  );

test("F04-CA2, CA3 e CA4 • a API recusa a pesagem no futuro, e o saldo do gado entra uma vez só com a resposta perdida", async ({
  page,
}) => {
  const name = invent("Novilhas");
  await open(page, "gestao");
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await pick(page, "Gado");
  await label(page).fill(name);
  await page.getByLabel("Categoria").fill("Novilhas");
  await page.getByLabel("Peso", { exact: true }).selectOption("average");
  await page.getByLabel("Kg por cabeça").fill("240,5");
  const weighed = page.getByLabel("Dia da pesagem");
  await weighed.fill("2026-05-28");
  await pick(page, "Informar depois");
  // A tela barra o futuro antes de enviar. Aqui o dia muda no caminho, para a recusa vir da API.
  await page.route(
    "**/api/lots",
    (route) => {
      const input = route.request().postDataJSON();
      input.definition.weight.weighedOn = "2099-12-31";
      return route.continue({ postData: input });
    },
    { times: 1 },
  );
  const refused = page.waitForResponse("**/api/lots");
  await button(page, "Abrir lote").click();
  const answer = await refused;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "FUTURE_DAY" }]);
  await expect(weighed).toBeFocused();
  await expect(weighed).toHaveAccessibleDescription(/ainda não chegou na fazenda/);
  await expect(label(page)).toHaveValue(name);
  expect(await kept(name)).toEqual([]);

  await weighed.fill("2026-05-29");
  await button(page, "Abrir lote").click();
  await expect(told(page, "Lote aberto")).toBeVisible(slow);
  await expect(stock(page)).toContainText("Saldo ainda não informado");
  expect(await kept(name)).toEqual([
    { label: name, weighedOn: "2026-05-29", physical: null, moves: 0 },
  ]);

  await page.getByRole("link", { name: "Informar saldo" }).click();
  await page.getByLabel("Quantas cabeças há no lote").fill("12");
  await counted(page).fill("2026-06-01");
  const lost = await holdAnswer(page, "/moves");
  await button(page, "Informar saldo").click();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByRole("alert")).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/moves");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(told(page, "Saldo informado")).toBeVisible(slow);

  // Ninguém disse quantas são aptas. A API devolve isso em aberto, e a tela não inventa um número.
  const isShown = async () => {
    await expect(numbers(page)).toHaveText(["12", "0", "12"]);
    await expect(stock(page)).toContainText("Falta saber quantas cabeças podem ser vendidas");
    await expect(stock(page)).not.toContainText("Podem ser vendidas");
    await expect(page.locator(".lot-details")).toContainText(/240,5\skg por cabeça, na média/);
    await expect(history(page)).toHaveCount(1);
    await expect(history(page)).toContainText(/Saldo informado: 12\scabeças/);
  };
  await isShown();
  await page.reload();
  await isShown();
  expect(await kept(name)).toEqual([
    { label: name, weighedOn: "2026-05-29", physical: "12", moves: 1 },
  ]);
});

test("F04-CA2 e CA4 • 40,5 L voltam do banco na lista, e o nome repetido volta ao campo", async ({
  page,
}) => {
  const name = invent("Tanque da sede");
  await open(page, "gestao");
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  const fill = async (typed: string) => {
    await pick(page, "Leite");
    await label(page).fill(typed);
    await pick(page, "Informar agora");
    await page.getByLabel("Quantos litros há no lote").fill("40,5");
    await counted(page).fill("2026-06-01");
    await button(page, "Abrir lote").click();
  };
  await fill(name);
  await expect(told(page, "Lote aberto")).toBeVisible(slow);
  await expect(numbers(page)).toHaveText(["40,5", "0", "40,5"]);
  await go(page, "#/lotes", "Lotes");
  const item = page
    .locator(".lot-list > li")
    .filter({ has: page.getByText(name, { exact: true }) });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(/Livre 40,5\sL/);

  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await fill(name.toUpperCase());
  await expect(label(page)).toBeFocused();
  await expect(label(page)).toHaveAccessibleDescription(/Já existe um lote de leite com o nome/);
  await expect(label(page)).toHaveValue(name.toUpperCase());
  await expect(title(page, "Qual lote vai abrir?")).toBeVisible();
  expect(await kept(name)).toEqual([{ label: name, weighedOn: null, physical: "40.5", moves: 1 }]);
});
