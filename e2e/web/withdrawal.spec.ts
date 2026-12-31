import { expect, test } from "@playwright/test";
import { openVault, sealWork } from "../../web/cipher.js";
import { dropItems, itemsOf, phrases, put, undo, vaultOf, wipe } from "./device.js";
import { enter, gate, listed, next, noteId, people, reply, sent, simulate } from "./farm.js";
import { milking } from "./farm-entries.js";
import {
  button,
  comeBack,
  go,
  hides,
  isLost,
  leave,
  readAgain,
  ready,
  rests,
  saved,
  slow,
  title,
  write,
} from "./screen.js";

const notice = "A gestão retirou uma anotação.";
const removed = { code: "RECORD_WITHDRAWN" };
const url = "**/api/notes";

test("F03-CA8 • retirada nas duas abas, sem texto ou recibo, mesmo se o disco falhar", async ({
  context,
  page,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const other = await context.newPage();
  await page.goto("/");
  await other.goto("/#/registros");
  await listed(page, farm, 2);
  await expect(ready(page)).toBeVisible(slow);
  await rests(page);
  await farm.signal(false);
  await write(page, gate);
  await expect(saved(page)).toBeVisible();
  await expect(other.getByText(gate)).toBeVisible();
  await rests(page);
  const [item] = await itemsOf(page);
  const requests: (string | undefined)[] = [];
  await context.route(url, async (route) => {
    requests.push(route.request().headers()["idempotency-key"]);
    await reply(route, 410, removed);
  });
  await other.evaluate(() => {
    const messages: unknown[] = [];
    new BroadcastChannel("fazenda-diaria:fila").onmessage = ({ data }) => {
      if (data !== null) messages.push(data);
    };
    Object.assign(window, { messages });
  });
  for (const tab of [page, other]) await undo(tab, "delete", "items", { always: true });
  await farm.signal(true);
  for (const tab of [page, other]) {
    await expect(tab.getByText(notice, { exact: true })).toBeVisible(slow);
    await readAgain(tab);
    await hides(tab, [gate, "Recebida", "Anotação salva", "Falta enviar", "Ver no Diário"]);
  }
  await rests(page);
  expect(await itemsOf(page)).toHaveLength(1);
  const messages = await other.evaluate(() => Reflect.get(window, "messages") as unknown[]);
  for (const message of messages) expect(message).toEqual({ retirada: item?.key });
  const previous = requests.length;
  expect(previous).toBeGreaterThan(0);
  // Em outra visita o disco volta a funcionar. Uma resposta de retirada chega de novo.
  const back = await context.newPage();
  await back.goto("/#/registros");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(requests.length).toBeGreaterThan(previous);
  expect(new Set(requests)).toEqual(new Set([item?.key]));
  for (const tab of [page, other, back]) {
    await expect(tab.getByText(notice, { exact: true })).toBeVisible();
    await hides(tab, [gate, "Recebida", "Anotação salva"]);
  }
});

test("F03-CA8 • falhas genéricas na nota, e até 410 com código no lançamento, conservam os itens", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await listed(page, farm);
  await rests(page);
  await farm.signal(false);
  const vault = await vaultOf("lia", people.lia, farm.device);
  const open = await openVault(vault, { phrase: phrases.lia });
  if (!open) throw new Error("Faltou o preparo da fila");
  await put(
    page,
    "items",
    await sealWork(open, noteId(10), {
      occurredAt: "2026-06-08T18:20:00.000Z",
      day: "2026-06-08",
      operation: milking("15"),
      place: null,
    }),
  );
  await write(page, gate);
  await expect(saved(page)).toBeVisible();
  await rests(page);
  await page.route("**/api/entries", (route) => reply(route, 410, removed));
  let code = 500;
  let calls = 0;
  await page.route(url, async (route) => {
    calls++;
    await reply(route, code, code === 410 ? {} : removed);
  });
  for (const status of [500, 503, 404, 410]) {
    code = status;
    const before = calls;
    if (status === 500) await farm.signal(true);
    else await comeBack(page);
    await expect.poll(() => calls).toBeGreaterThan(before);
    await rests(page);
    expect((await itemsOf(page)).map(({ status }) => status)).toEqual([
      "unconfirmed",
      "unconfirmed",
    ]);
    await hides(page, [notice, "Recebida"]);
  }
  await go(page, "#/registros", "Meus registros");
  await expect(page.getByText(gate)).toBeVisible();
});

test("F03-CA8 • uma resposta de retirada atrasada não apaga depois de sair", async ({
  page,
  context,
}) => {
  await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let called = false;
  await page.route(url, async (route) => {
    called = true;
    await wait;
    await reply(route, 410, removed);
  });
  await write(page, gate);
  await expect.poll(() => called).toBe(true);
  await leave(page, { asks: true });
  const before = await itemsOf(page);
  expect(before).toHaveLength(1);
  release();
  await rests(page);
  expect(await itemsOf(page)).toEqual(before);
  await hides(page, [notice, gate]);
});

// O recado de retirada pode chegar depois de a aba já ter dado outro fim à anotação.
for (const [end, vanish] of [
  ["Recebida", dropItems],
  ["perdida", wipe],
] as const)
  test(`F03-CA8 • a anotação que as abas já davam como ${end} some delas quando chega o recado de retirada`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
    const other = await context.newPage();
    await page.goto("/");
    await other.goto("/#/registros");
    await listed(page, farm, 2);
    await expect(ready(page)).toBeVisible(slow);
    // Sem sinal até o fim: o que muda nas abas vem só do disco e do recado.
    await farm.signal(false);
    await write(page, gate);
    await expect(saved(page)).toBeVisible();
    await expect(other.getByText(gate)).toBeVisible();
    await rests(page);
    const [item] = await itemsOf(page);
    if (!item) throw new Error("Falta a anotação no disco.");

    await vanish(page);
    await readAgain(other);
    for (const tab of [page, other]) {
      if (end === "perdida") await isLost(tab);
      else await expect(tab.getByText(/^Recebida/).first()).toBeVisible();
      await expect(tab.getByText(notice, { exact: true })).toHaveCount(0);
    }

    await other.evaluate((key) => {
      new BroadcastChannel("fazenda-diaria:fila").postMessage({ retirada: key });
    }, item.key);
    const gone = [gate, "Recebida", "Anotação salva", "não está mais guardada aqui"];
    for (const tab of [page, other]) {
      await expect(tab.getByText(notice, { exact: true })).toBeVisible();
      await readAgain(tab);
      await hides(tab, gone);
    }

    // Quem leu dispensa o aviso, e ele não volta na próxima leitura nem com o recado repetido.
    await button(other, "Entendi").click();
    await expect(title(other, "Meus registros")).toBeFocused();
    await page.evaluate((key) => {
      new BroadcastChannel("fazenda-diaria:fila").postMessage({ retirada: key });
    }, item.key);
    await readAgain(other);
    await hides(other, [notice, ...gone]);
    await expect(page.getByText(notice, { exact: true })).toHaveCount(1);
    expect(sent(farm)).toEqual([]);
  });

test("F03-CA8 • a sessão venceu no envio: a anotação fica no aparelho e segue quando Lia entra de novo", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await listed(page, farm);
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await write(page, gate);
  await expect(saved(page)).toBeVisible();
  await rests(page);
  const [item] = await itemsOf(page);
  if (!item) throw new Error("Falta a anotação no disco.");
  let refused = 0;
  // O código de retirada com 401 não vale: só os dois certos, juntos, apagam.
  await next(page, url, async (route) => {
    refused += 1;
    farm.who = null;
    await reply(route, 401, removed);
  });
  await farm.signal(true);
  await expect(page.getByLabel("Identificação")).toBeVisible(slow);
  await rests(page);
  expect(refused).toBe(1);
  await expect
    .poll(async () => (await itemsOf(page)).map(({ key, status }) => ({ key, status })))
    .toEqual([{ key: item.key, status: "waiting" }]);
  await hides(page, [notice, gate, "Recebida"]);

  await enter(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(sent(farm).map(({ key }) => key)).toEqual([item.key]);
  expect(farm.notes.map(({ text }) => text)).toEqual([gate]);
  await hides(page, [notice]);
});
