import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { itemsOf, test } from "./device.js";
import { button, go, ready, slow, title } from "./screen.js";
import { change, holdAnswer, open, query } from "./server.js";

// Anotar leite e ler os lançamentos com a API e o banco de verdade. Os testes dividem o banco, então
// cada um inventa o próprio tanque.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const main = (page: Page) => page.getByRole("main");
const rows = (page: Page) => main(page).getByRole("listitem");
const detail = (page: Page) => page.getByRole("article");
const litres = (page: Page) => page.getByLabel("Quantidade em litros");
const tank = (page: Page) => page.getByLabel("Destino", { exact: true });
const save = (page: Page) => button(page, "Salvar no computador");

type EntryInput = components["schemas"]["EntryInput"];

/** Um tanque de leite que já existia na fazenda. */
async function inventTank() {
  const label = `Tanque ${randomUUID().slice(0, 8)}`;
  const [lot] = await query<{ id: string }>(
    "INSERT INTO lots (label, activity, unit) VALUES ($1, 'milk', 'litre') RETURNING id",
    [label],
  );
  if (!lot) throw new Error("O tanque não entrou no banco.");
  return { id: lot.id, label };
}

/** Os lançamentos deste tanque no banco, na ordem em que chegaram. */
const keptIn = (lot: string) =>
  query<{ author: string; day: string; quantity: string; state: string; moves: number }>(
    `SELECT identifier AS author, day::text AS day, operation->>'quantity' AS quantity, entries.state,
            (SELECT count(*)::int FROM stock_moves WHERE lot_id = entries.lot_id) AS moves
       FROM entries JOIN users ON users.id = author_id WHERE entries.lot_id = $1
      ORDER BY received_at`,
    [lot],
  );

async function fill(page: Page, quantity: string, place: string) {
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/leite", "Quantos litros?");
  await litres(page).fill(quantity);
  await tank(page).selectOption({ label: place });
}

test("F05-CA2, CA5 e CA7 • 520 L com a resposta perdida viram 1 lançamento, Beto não vê o de Lia, e a gestão vê os dois", async ({
  page,
}) => {
  const { id, label } = await inventTank();
  const today = dayKey();
  await open(page, "lia");
  await fill(page, "520", label);
  const lost = await holdAnswer(page, "/api/entries");
  await save(page).click();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  const repeated = page.waitForResponse("**/api/entries");
  await button(page, "Enviar agora").click();
  expect((await repeated).status()).toBe(200);
  await expect(title(page, "Recebido")).toBeVisible(slow);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  // Só a conferência mexe no estoque.
  const first = { author: "lia", day: today, quantity: "520", state: "pending", moves: 0 };
  expect(await keptIn(id)).toEqual([first]);

  await page.getByRole("link", { name: "Ver registro" }).click();
  for (const text of ["Anotado por Lia", "520 L", label, "Aguardando conferência"])
    await expect(detail(page)).toContainText(text);
  const address = new URL(page.url()).hash;
  await go(page, "#/registros", "Meus registros");
  await expect(rows(page).filter({ hasText: label })).toHaveCount(1);

  await change(page, "beto");
  await fill(page, "12,5", label);
  await page.getByRole("radio", { name: "Por turno" }).check();
  await page.getByRole("radio", { name: "Manhã" }).check();
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible(slow);
  await go(page, "#/registros", "Meus registros");
  await expect(rows(page).filter({ hasText: label })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: label })).toContainText("12,5 L");
  const denied = page.waitForResponse(`**/api/entries/${address.split("/").at(-1)}`);
  await page.evaluate((to) => location.assign(to), address);
  expect((await denied).status()).toBe(404);
  await expect(page.getByText("Este lançamento não está disponível")).toBeVisible();
  await expect(main(page)).not.toContainText("520 L");

  await change(page, "gestao");
  await go(page, "#/lancamentos", "Lançamentos");
  const both = rows(page).filter({ hasText: label });
  await expect(both).toHaveCount(2);
  for (const [index, texts] of [
    ["Beto", "12,5 L", "Manhã"],
    ["Lia", "520 L", "Total do dia"],
  ].entries())
    for (const text of texts) await expect(both.nth(index)).toContainText(text);
  expect(await keptIn(id)).toEqual([
    first,
    { author: "beto", day: today, quantity: "12.5", state: "pending", moves: 0 },
  ]);
});

for (const { what, bend, code, said } of [
  {
    what: "o destino que não existe",
    bend: (input: EntryInput) => {
      Object.assign(input.operation, { lotId: randomUUID() });
    },
    code: "INVALID_DESTINATION",
    said: /^Não foi possível confirmar o destino/,
  },
  {
    what: "a hora de um aparelho adiantado em dois dias",
    bend: (input: EntryInput) => {
      input.occurredAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    },
    code: "FUTURE_DAY",
    said: /^A data dele ainda não chegou na fazenda\. Confira a data e a hora do aparelho\./,
  },
])
  test(`F05-CA2 • a API recusa ${what}, o lançamento fica no aparelho e entra depois uma vez só`, async ({
    page,
  }) => {
    const { id, label } = await inventTank();
    await open(page, "lia");
    await fill(page, "300", label);
    // A tela só envia o que a API aceita. Aqui o pedido muda no caminho, para a recusa vir dela.
    await page.route(
      "**/api/entries",
      (route) => {
        const input = route.request().postDataJSON();
        bend(input);
        return route.continue({ postData: input });
      },
      { times: 1 },
    );
    const refused = page.waitForResponse("**/api/entries");
    await save(page).click();
    const answer = await refused;
    expect([answer.status(), await answer.json()]).toEqual([422, { code }]);
    await expect(page.getByText("O lançamento não foi aceito")).toBeVisible();
    await expect(page.getByText(said)).toBeVisible();
    expect(await itemsOf(page)).toHaveLength(1);
    expect(await keptIn(id)).toEqual([]);

    await button(page, "Enviar agora").click();
    await expect(title(page, "Recebido")).toBeVisible(slow);
    await expect.poll(() => itemsOf(page), slow).toEqual([]);
    expect(await keptIn(id)).toMatchObject([{ author: "lia", quantity: "300", state: "pending" }]);
  });
