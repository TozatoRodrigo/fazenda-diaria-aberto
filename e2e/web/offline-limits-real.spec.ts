import { type BrowserContext, expect, type Page } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { countSums, fill, itemsOf, phrases, test, undo } from "./device.js";
import { gate } from "./farm.js";
import {
  attempt,
  button,
  lines,
  readAgain,
  ready,
  received,
  saved,
  slow,
  texts,
  title,
  write,
} from "./screen.js";
import { countOf, open, unlock } from "./server.js";

// O aparelho sem espaço, com a API e o banco de verdade. É o item 10 de "Como vou conferir na F01",
// em seguranca/F01-decisao-fila.md.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

const { origin } = settings("e2e");

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const third = "Troquei o trinco.";
const three = [lines, gate, third];
const full = "Falta espaço neste aparelho. Libere espaço e tente de novo. Nada foi apagado.";
const late = (page: Page) => page.getByText("Falta enviar à gestão");
const doubtful = (page: Page) => page.getByText("Envio sem confirmação");
const refused = (page: Page) => page.getByText("O sistema recusou esta anotação");

/** Lia prepara o aparelho e guarda três anotações sem sinal. Depois o aparelho fica sem espaço. */
async function outOfRoom(launch: () => Promise<BrowserContext>) {
  const context = await launch();
  const before = await context.newPage();
  await open(before, "lia");
  await expect(ready(before)).toBeVisible(slow);
  const count = await countOf("lia");
  await context.setOffline(true);
  for (const text of three) {
    await write(before, text);
    await expect(saved(before)).toBeVisible(slow);
  }
  const items = await itemsOf(before);
  expect(items).toHaveLength(3);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await context.setOffline(false);
  const grown = (many: number) => ({
    notes: count.notes + many,
    receipts: count.receipts + many,
  });
  return { context, page, space, items, grown };
}

/** Segura as respostas até o teste soltar. O servidor já atendeu os pedidos. */
async function holdAnswers(page: Page, holds: (order: number) => boolean) {
  const keys: (string | undefined)[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/notes", async (route) => {
    const order = keys.push(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    if (holds(order)) await released;
    await route.fulfill({ response });
  });
  return { keys, release };
}

test("CA3 e F01-B10 • sem espaço e com sinal: as 3 chegam, e cada uma só sai do aparelho com o recibo dela", async ({
  launch,
}) => {
  const { page, grown } = await outOfRoom(launch);
  const { keys, release } = await holdAnswers(page, (order) => order === 1);
  await page.goto("/#/registros");
  await expect(received(page)).toHaveCount(2);
  await expect.poll(async () => (await itemsOf(page)).map(({ key }) => key)).toEqual([keys[0]]);
  expect(await countOf("lia")).toEqual(grown(3));
  release();
  await expect(received(page)).toHaveCount(3);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(new Set(keys).size).toBe(3);
  expect(keys).toHaveLength(3);
  expect(await countOf("lia")).toEqual(grown(3));
});

test("CA3 e F01-B10 • sem espaço, a resposta se perde: sem confirmação com a tela aberta, falta enviar ao recarregar, e 1 nota só", async ({
  launch,
}) => {
  const { page, grown } = await outOfRoom(launch);
  await page.route("**/api/notes", async (route) => {
    const response = await route.fetch();
    if (route.request().postData()?.includes("trinco")) await route.abort();
    else await route.fulfill({ response });
  });
  await page.goto("/#/registros");
  const oneInDoubt = async () => {
    await expect(received(page)).toHaveCount(2);
    await expect(doubtful(page)).toHaveCount(1);
    await expect(texts(page)).toHaveText([third]);
  };
  await oneInDoubt();
  await readAgain(page);
  await oneInDoubt();
  expect(await countOf("lia")).toEqual(grown(3));

  // Ao recarregar, a tela abre com a conta, e a rodada que começa sozinha fica sem resposta.
  let opened = false;
  await page.route("**/api/session", (route) => {
    if (opened) return route.abort();
    opened = true;
    return route.fallback();
  });
  const unheard = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/session"),
  );
  await page.reload();
  await unheard;
  await expect(late(page)).toHaveCount(1);
  await expect(doubtful(page)).toHaveCount(0);
  await page.unroute("**/api/session");
  await page.unroute("**/api/notes");
  const answer = page.waitForResponse("**/api/notes");
  await button(page, "Enviar agora").click();
  expect((await answer).status()).toBe(200);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(await countOf("lia")).toEqual(grown(3));
});

test("CA3 e F01-B10 • sem espaço, 1 recusada entre 3: as outras 2 chegam, e a recusada continua guardada", async ({
  launch,
}) => {
  const { context, page, space, items, grown } = await outOfRoom(launch);
  // Outro texto já chegou com a mesma chave. É assim que o servidor de verdade recusa.
  const { csrf } = await (await context.request.get(`${origin}/api/session`)).json();
  const [taken] = items;
  const first = await context.request.post(`${origin}/api/notes`, {
    headers: { Origin: origin, "X-CSRF-Token": csrf, "Idempotency-Key": taken?.key ?? "" },
    data: { text: "Outro texto.", occurredAt: new Date().toISOString() },
  });
  expect(first.status()).toBe(201);
  const answers: number[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/api/notes")) answers.push(response.status());
  });
  await page.goto("/#/registros");
  const oneRefused = async () => {
    await expect(received(page)).toHaveCount(2);
    await expect(refused(page)).toHaveCount(1);
    await expect(texts(page)).toHaveCount(1);
  };
  await oneRefused();
  await readAgain(page);
  await oneRefused();
  expect(answers.toSorted()).toEqual([201, 201, 409]);
  await expect.poll(async () => (await itemsOf(page)).map(({ key }) => key)).toEqual([taken?.key]);
  expect(await countOf("lia")).toEqual(grown(3));

  // Com espaço de novo, a recusa também fica no disco, e a anotação não se perde.
  await space.free();
  await button(page, "Enviar agora").click();
  await expect
    .poll(async () => (await itemsOf(page)).map(({ status }) => status), slow)
    .toEqual(["refused"]);
  await expect(refused(page)).toHaveCount(1);
  expect(await countOf("lia")).toEqual(grown(3));
});

test("CA3 e F01-B10 • sem espaço, o recibo chega e o aparelho não apaga: ela fica, as outras seguem, e repetir não duplica", async ({
  launch,
}) => {
  const { page, grown } = await outOfRoom(launch);
  const { keys, release } = await holdAnswers(page, (order) => order <= 2);
  await page.goto("/#/registros");
  await expect.poll(() => keys.length).toBe(2);
  await undo(page, "delete", "items");
  release();
  await expect(received(page)).toHaveCount(3);
  await expect.poll(async () => (await itemsOf(page)).length).toBe(1);
  expect(await countOf("lia")).toEqual(grown(3));
  const [left] = await itemsOf(page);
  const answer = page.waitForResponse("**/api/notes");
  await page.reload();
  expect((await answer).status()).toBe(200);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(keys).toHaveLength(4);
  expect(keys[3]).toBe(left?.key);
  expect(await countOf("lia")).toEqual(grown(3));
});

test("CA2 e F01-B10 • abrir com a frase sem espaço: nenhum cálculo e o mesmo aviso para qualquer nome, até liberar", async ({
  launch,
}) => {
  const context = await launch();
  const sums = await countSums(context);
  const before = await context.newPage();
  await open(before, "lia");
  await expect(ready(before)).toBeVisible(slow);
  await context.setOffline(true);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  for (const [alias, typed] of [
    ["Lia", phrases.lia],
    ["Lia", "abacate viola neblina sina"],
    ["Ninguém", phrases.lia],
  ] as const)
    expect([await attempt(page, alias, typed), await sums(page)]).toEqual([full, 0]);
  await space.free();
  await unlock(page, "lia");
});
