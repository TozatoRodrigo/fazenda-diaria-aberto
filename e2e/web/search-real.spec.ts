import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { button, go, hides, leave, title } from "./screen.js";
import { createPhrase, enter, freshCode, inventWord, keepNotes, open } from "./server.js";

// Buscar no Diário com a API e o banco de verdade. O aparelho está em UTC. Os testes dividem o
// banco, então cada um inventa a própria palavra.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request, context }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
  await context.clock.install({ time: new Date("2026-06-10T08:00:00-03:00") });
});

const word = (page: Page) => page.getByLabel("Buscar por palavra", { exact: true });
const day = (page: Page) => page.getByLabel("Data", { exact: true });
const items = (page: Page) => page.locator(".history li");
const count = (page: Page) => page.getByRole("main").getByRole("status").first();
const whole = (page: Page) => page.getByRole("article").locator(".literal");
const none = (page: Page) => page.getByText("Nenhuma anotação encontrada");

async function search(page: Page, typed: { word?: string; day?: string }) {
  if (typed.word !== undefined) await word(page).fill(typed.word);
  if (typed.day !== undefined) await day(page).fill(typed.day);
  await button(page, "Buscar").click();
}

test("F02-CA1, CA2, CA5 e CA8 • Lia acha a nota das 23h58 no dia dela, a gestão acha as duas, e Beto não recebe nada de ninguém", async ({
  page,
}) => {
  const shared = inventWord();
  const text = `Café na <b>${shared}</b> do pasto 3\nhttps://fazenda.example/pasto`;
  const [late] = await keepNotes("lia", [
    { occurredAt: "2026-06-08T23:58:00-03:00", receivedAt: "2026-06-09T00:03:00-03:00", text },
  ]);
  const other = `Trocamos o trinco, ${shared}.`;
  await keepNotes("beto", [{ occurredAt: "2026-06-07T14:10:00-03:00", text: other }]);

  await open(page, "lia");
  await go(page, "#/diario", "Diário");
  await search(page, { word: shared.toUpperCase() });
  await expect(count(page)).toHaveText("1 resultado");
  await expect(items(page)).toHaveCount(1);
  await hides(page, [other]);
  await items(page).getByRole("link").click();
  await expect(whole(page)).toBeVisible();
  expect(await whole(page).innerText()).toBe(text);
  await expect(whole(page).locator("a, b")).toHaveCount(0);
  await expect(page.getByRole("definition")).toHaveText(["8 de junho, 23h58", "9 de junho, 00h03"]);
  await page.getByRole("link", { name: "Voltar ao Diário" }).click();
  // O acento conta: a API não troca uma palavra por outra parecida.
  for (const [typed, found] of [
    [{ day: "2026-06-08" }, 1],
    [{ day: "2026-06-09" }, 0],
    [{ word: "CAFÉ", day: "2026-06-08" }, 1],
    [{ word: "cafe" }, 0],
  ] as const) {
    await search(page, typed);
    await expect(count(page)).toHaveText(/^\d+ resultados?$/);
    await expect(items(page).filter({ hasText: shared })).toHaveCount(found);
  }
  await leave(page);

  await enter(page, "gestao", undefined, await freshCode());
  await createPhrase(page, "gestao");
  await go(page, "#/diario", "Diário");
  await expect(word(page)).toHaveValue("");
  await search(page, { word: shared });
  await expect(count(page)).toHaveText("2 resultados");
  await expect(items(page)).toContainText(["Lia", "Beto"]);
  await search(page, { day: "2026-06-08" });
  await expect(count(page)).toHaveText("1 resultado");
  await expect(items(page)).toContainText("Lia");
  await leave(page);

  await enter(page, "beto");
  await createPhrase(page, "beto");
  await go(page, "#/diario", "Diário");
  await expect(word(page)).toHaveValue("");
  await expect(day(page)).toHaveValue("");
  await search(page, { word: shared });
  await expect(count(page)).toHaveText("1 resultado");
  await expect(items(page)).toContainText(other);
  const answer = page.waitForResponse(`**/api/notes/${late}`);
  await page.evaluate((to) => location.assign(to), `#/diario/${late}`);
  expect((await answer).status()).toBe(404);
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  await hides(page, ["Café na", "fazenda.example", "23h58"]);
});

test("F02-CA4 e CA7 • 51 notas de Lia chegam uma vez cada em duas páginas, e para Beto são 0", async ({
  page,
}) => {
  const own = inventWord();
  // Várias na mesma hora: a continuação não pode repetir nem pular nenhuma.
  const ids = await keepNotes(
    "lia",
    Array.from({ length: 51 }, (_, index) => ({
      occurredAt: `2026-05-${String(28 - Math.floor(index / 5)).padStart(2, "0")}T10:00:00-03:00`,
      text: `Volta ${index + 1}, ${own}.`,
    })),
  );
  await open(page, "lia");
  await go(page, "#/diario", "Diário");
  await search(page, { word: own });
  await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
  await button(page, "Mostrar mais").dblclick();
  await expect(count(page)).toHaveText("51 resultados");
  const links = await items(page)
    .getByRole("link")
    .evaluateAll((all) => all.map((link) => link.getAttribute("href")));
  expect(links).toHaveLength(51);
  expect(new Set(links)).toEqual(new Set(ids.map((id) => `#/diario/${id}`)));
  await leave(page);

  await enter(page, "beto");
  await createPhrase(page, "beto");
  await go(page, "#/diario", "Diário");
  // A lista que o Diário pede ao abrir usa o mesmo endereço. Aqui vale a resposta desta busca.
  const answer = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/notes/search") &&
      Boolean(response.request().postData()?.includes(own)),
  );
  await search(page, { word: own });
  expect(await (await answer).json()).toEqual({ items: [], total: 0, nextCursor: null });
  await expect(none(page)).toBeVisible();
  await expect(count(page)).toHaveText("0 resultados");
  await expect(title(page, "Diário")).toBeVisible();
});
