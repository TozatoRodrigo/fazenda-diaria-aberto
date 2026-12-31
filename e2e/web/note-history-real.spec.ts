import { expect, type Page } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { itemsOf, test } from "./device.js";
import { button, go, hides, ready, rests, slow, write } from "./screen.js";
import { holdAnswer, inventWord, keepNotes, open, query } from "./server.js";

// Corrigir, ler o histórico e retirar com a API e o banco de verdade. Os testes dividem o banco,
// então cada um inventa a própria palavra.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const box = (page: Page) => page.getByLabel("Texto", { exact: true });
const whole = (page: Page) => page.locator(".whole");
const versions = (page: Page) => page.locator(".note-versions > li");
const items = (page: Page) => page.locator(".history li");
const count = (page: Page) => page.getByRole("main").getByRole("status").first();
const says = (page: Page, text: string) => page.getByText(text, { exact: true });
/** Vai a uma anotação sem recarregar. */
const read = (page: Page, id: string) =>
  page.evaluate((to) => location.assign(to), `#/diario/${id}`);

async function search(page: Page, word: string) {
  await page.getByLabel("Buscar por palavra", { exact: true }).fill(word);
  await button(page, "Buscar").click();
}

async function correct(page: Page, text: string, why: string) {
  await button(page, "Corrigir anotação").click();
  await box(page).fill(text);
  await page.getByLabel("Motivo", { exact: true }).selectOption({ label: why });
}

/** A anotação e as versões que ela já teve, como o banco guardou. */
const keptOf = (id: string) =>
  query<{ version: number; author: string; text: string; reason: string | null; before: string[] }>(
    `SELECT version, alias AS author, text, reason,
            ARRAY(SELECT text FROM note_revisions WHERE note_id = notes.id ORDER BY version) AS before
       FROM notes JOIN users ON users.id = author_id WHERE notes.id = $1`,
    [id],
  );

/** Uma anotação de Lia que já estava no Diário. */
async function noteOf(text: string) {
  const [id] = await keepNotes("lia", [{ occurredAt: "2026-06-08T16:35:00-03:00", text }]);
  if (!id) throw new Error("A anotação não entrou no banco.");
  return id;
}

test("F03-CA1 e CA3 • a correção com a resposta perdida grava uma versão só, e a busca segue o texto novo", async ({
  page,
}) => {
  const [blue, green] = [inventWord(), inventWord()];
  const [before, after] = [`Consertar a porteira ${blue}`, `Consertar a porteira ${green}`];
  const id = await noteOf(before);
  await open(page, "gestao");
  await go(page, "#/diario", "Diário");
  await search(page, blue);
  await expect(count(page)).toHaveText("1 resultado");
  await items(page).getByRole("link").click();
  await expect(whole(page)).toHaveText(before);
  await button(page, "Ver histórico").click();
  await expect(says(page, "Não houve correção. Este é o texto original.")).toBeVisible();
  await expect(versions(page)).toHaveCount(1);

  await correct(page, after, "Texto incorreto");
  const lost = await holdAnswer(page, "/corrections");
  await button(page, "Salvar correção").click();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(page.getByRole("alert")).toContainText("A correção não foi salva");
  await expect(box(page)).toHaveValue(after);
  const repeated = page.waitForResponse("**/corrections");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(says(page, "Correção salva")).toBeVisible(slow);
  await expect(whole(page)).toHaveText(after);
  expect(await keptOf(id)).toEqual([
    { version: 2, author: "Lia", text: after, reason: "wrong_text", before: [before] },
  ]);

  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveCount(2);
  for (const text of ["Versão 2 · atual", "Corrigida por Gestão", "Motivo: texto incorreto", after])
    await expect(versions(page).first()).toContainText(text);
  for (const text of ["Versão 1 · original", "Escrita por Lia", before])
    await expect(versions(page).last()).toContainText(text);

  await page.getByRole("link", { name: "Voltar ao Diário" }).click();
  await search(page, blue);
  await expect(count(page)).toHaveText("0 resultados");
  await search(page, green);
  await expect(count(page)).toHaveText("1 resultado");
});

test("F03-CA2 • em duas abas, a segunda recebe o conflito, lê a versão atual e grava a terceira", async ({
  page,
  context,
}) => {
  const word = inventWord();
  const [original, first, second] = [
    `Original ${word}`,
    `Da primeira aba ${word}`,
    `Da segunda aba ${word}`,
  ];
  const id = await noteOf(original);
  await open(page, "gestao");
  await read(page, id);
  await expect(whole(page)).toHaveText(original);
  const other = await context.newPage();
  await other.goto(`/#/diario/${id}`);
  await expect(whole(other)).toHaveText(original, slow);
  await correct(other, second, "Outro motivo");

  await correct(page, first, "Faltava informação");
  await button(page, "Salvar correção").dblclick();
  await expect(says(page, "Correção salva")).toBeVisible(slow);
  const refused = other.waitForResponse("**/corrections");
  await button(other, "Salvar correção").click();
  const answer = await refused;
  expect([answer.status(), await answer.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
  await expect(other.getByRole("alert")).toContainText("Esta anotação mudou");
  await expect(box(other)).toHaveValue(second);
  expect((await keptOf(id))[0]).toMatchObject({ version: 2, text: first });

  await button(other, "Ler a versão atual").click();
  await expect(other.locator(".note-care .callout")).toContainText(first);
  await expect(box(other)).toHaveValue(second);
  await button(other, "Salvar correção").click();
  await expect(says(other, "Correção salva")).toBeVisible(slow);
  expect(await keptOf(id)).toEqual([
    { version: 3, author: "Lia", text: second, reason: "other", before: [original, first] },
  ]);
});

test("F03-CA5 e CA8 • a gestão retira o que Lia ainda não sabe que chegou, e o texto sai do aparelho dela sem virar recebido", async ({
  page,
  browser,
}) => {
  const word = inventWord();
  const secret = `Deixei a receita ${word} na caixa do curral.`;
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const lost = await holdAnswer(page, "/api/notes");
  await write(page, secret);
  expect(await lost.status).toBe(201);
  const [row] = await query<{ id: string }>("SELECT id FROM notes WHERE text = $1", [secret]);
  if (!row) throw new Error("A anotação não chegou ao banco.");
  // A resposta se perde e a repetição não sai: Lia fica com o envio sem confirmação.
  await page.context().route("**/api/notes", (route) => route.abort());
  await lost.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible(slow);
  await rests(page);
  expect(await itemsOf(page)).toHaveLength(1);

  const office = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const manager = await office.newPage();
  await open(manager, "gestao");
  await go(manager, "#/diario", "Diário");
  await read(manager, row.id);
  await expect(whole(manager)).toHaveText(secret);
  await button(manager, "Retirar por privacidade").click();
  await button(manager, "Retirar anotação").click();
  await expect(says(manager, "Anotação retirada")).toBeVisible(slow);
  await hides(manager, [secret]);
  await search(manager, word);
  await expect(count(manager)).toHaveText("0 resultados");
  await office.close();

  await go(page, "#/registros", "Meus registros");
  const removed = page.waitForResponse("**/api/notes");
  await page.context().unroute("**/api/notes");
  await button(page, "Enviar agora").click();
  const answer = await removed;
  expect([answer.status(), await answer.json()]).toEqual([410, { code: "RECORD_WITHDRAWN" }]);
  await expect(says(page, "A gestão retirou uma anotação.")).toBeVisible(slow);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  await hides(page, [secret, "Envio sem confirmação"]);
  await go(page, "#/diario", "Diário");
  await search(page, word);
  await expect(count(page)).toHaveText("0 resultados");
  await read(page, row.id);
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  await hides(page, [secret]);
  // Retirada, ela não volta: fica uma nota só no banco, com o recibo do primeiro envio.
  expect(await query("SELECT count(*)::int AS notes FROM notes WHERE text = $1", [secret])).toEqual(
    [{ notes: 1 }],
  );
});
