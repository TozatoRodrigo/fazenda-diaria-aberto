import { type BrowserContext, expect, type Page } from "@playwright/test";
import { openVault, type StoredVault, sealWork, type Work } from "../../web/cipher.js";
import { diskOf, fill, holdPut, itemsOf, phrases, put, sealFor, test, vaultOf } from "./device.js";
import {
  enter,
  type Farm,
  hold,
  id,
  listed,
  next,
  noteId,
  people,
  refuse,
  reply,
  simulate,
  type Who,
} from "./farm.js";
import { milking, tank1, tank2 } from "./farm-entries.js";
import {
  account,
  attempt,
  button,
  comeBack,
  go,
  hides,
  leave,
  phrase,
  readAgain,
  ready,
  rests,
  slow,
  title,
} from "./screen.js";

// Lançamentos na fila do aparelho, pelas regras do SI em F05-decisao-fila.md, com a API simulada.
// Os itens entram no disco por fora, cifrados como o aplicativo cifra: a tela da ordenha se prova
// em milk.spec.ts.
test.describe.configure({ timeout: 90_000 });

const works = "POST /api/entries";
const options = "POST /api/options/search";
const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);

const milk = (quantity: string, place = tank1): Work => ({
  occurredAt: "2026-06-08T19:40:00.000Z",
  day: "2026-06-08",
  operation: milking(quantity, { lotId: place.id }),
  place: place.label,
});

async function sealMilk(vault: StoredVault, who: Who, order: number, work: Work) {
  const opened = await openVault(vault, { phrase: phrases[who] });
  if (!opened) throw new Error("A frase não abre este cofre.");
  return sealWork(opened, noteId(order), work);
}

/** Lia já preparou o aparelho, a lista de destinos está nele, e o sinal cai. */
async function offline(page: Page, context: BrowserContext, prepared: Who[] = ["lia"]) {
  const farm = await simulate(context, [], "lia", { prepared });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await farm.signal(false);
  return { farm, vault: await vaultOf("lia", people.lia, farm.device) };
}

/** Todo o disco, como dado. Bytes viram texto. */
type Bytes = { iv: string; sealed: string };
type Stored = {
  vaults: (Record<string, unknown> & { person: string; places?: Bytes })[];
  items: (Record<string, unknown> & Bytes)[];
};
const storedIn = async (page: Page) => JSON.parse(await diskOf(page)) as Stored;

/** Mexe na lista guardada de uma pessoa, por fora do aplicativo. */
const spoil = (page: Page, person: string, how: "altera" | "corta" | "troca", from = person) =>
  page.evaluate(
    ([person, from, how]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("vaults", "readwrite");
          const store = transaction.objectStore("vaults");
          const all = store.getAll();
          all.onsuccess = () => {
            const vaultOf = (one: string) => all.result.find((vault) => vault.person === one);
            const vault = vaultOf(person);
            const { iv, sealed } = vaultOf(from).places;
            const bytes = new Uint8Array(sealed.slice(0, how === "corta" ? -1 : undefined));
            if (how === "altera") bytes[4] = (bytes[4] ?? 0) ^ 1;
            store.put({ ...vault, places: { iv, sealed: bytes.buffer } });
          };
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    [person, from, how] as const,
  );

test("F05-CA5 • o tipo trocado no disco não abre, não sai e não é apagado", async ({
  page,
  context,
}) => {
  const { farm, vault } = await offline(page, context);
  const note = { text: "Segredo", occurredAt: "2026-06-08T19:35:00.000Z" };
  await put(page, "items", { ...(await sealMilk(vault, "lia", 1, milk("987.5"))), format: 1 });
  await put(page, "items", { ...(await sealFor(vault, phrases.lia, noteId(2), note)), format: 2 });
  await put(page, "items", { ...(await sealMilk(vault, "lia", 3, milk("987.5"))), format: 3 });
  const before = await diskOf(page);
  await farm.signal(true);
  await page.goto("/#/registros");
  await page.reload();
  await expect(page.getByText(/^Não foi possível ler est/)).toHaveCount(2);
  await expect(page.getByText(/^Atualize o aplicativo para ler est/)).toHaveCount(1);
  await expect(button(page, "Enviar agora")).toHaveCount(0);
  await hides(page, ["Segredo", "987,5"]);
  await rests(page);
  expect(asked(farm, works)).toEqual([]);
  expect(asked(farm, "POST /api/notes")).toEqual([]);
  expect(await diskOf(page)).toBe(before);
});

test("F05-CA5 • o aparelho guarda só a marca de lançamento, com um tamanho para todos", async ({
  page,
  context,
}) => {
  const { farm, vault } = await offline(page, context);
  const { occurredAt, day } = milk("1");
  const all: Work[] = [
    milk("987.5", tank2),
    { occurredAt, day, operation: { kind: "no_activity", activity: "beef" }, place: null },
  ];
  for (const [order, work] of all.entries())
    await put(page, "items", await sealMilk(vault, "lia", order + 1, work));
  // O aplicativo regrava o item quando marca a situação. Nada a mais pode ir junto.
  await page.route("**/api/entries", (route) => route.abort());
  await farm.signal(true);
  await expect
    .poll(async () => (await itemsOf(page)).map(({ status }) => status))
    .toEqual(["unconfirmed", "unconfirmed"]);
  const { items } = await storedIn(page);
  for (const item of items)
    expect(Object.keys(item).sort()).toEqual(
      ["key", "format", "person", "device", "status", "iv", "sealed"].sort(),
    );
  expect(new Set(items.map(({ sealed }) => sealed.split(",").length)).size).toBe(1);
});

test("F05-CA5 • com o envio no meio, Lia sai e Beto entra: 0 pedidos e 0 marcas novas, e tudo chega em nome dela depois", async ({
  page,
  context,
}) => {
  const { farm, vault } = await offline(page, context, ["lia", "beto"]);
  const amounts = ["11", "22", "33", "44"];
  for (const [order, amount] of amounts.entries())
    await put(page, "items", await sealMilk(vault, "lia", order + 1, milk(amount)));
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route("**/api/entries", async (route) => {
    const { status, body } = farm.receive(route.request());
    if (asked(farm, works).length <= 2) await released;
    await reply(route, status, body);
  });
  await farm.signal(true);
  await expect.poll(() => asked(farm, works).length).toBe(2);

  await leave(page, { asks: true });
  await enter(page, "beto");
  await expect(account(page, "beto")).toBeVisible();
  const before = await itemsOf(page);
  expect(before.map(({ status }) => status).sort()).toEqual([
    "unconfirmed",
    "unconfirmed",
    "waiting",
    "waiting",
  ]);
  release();
  await rests(page);
  expect(asked(farm, works)).toHaveLength(2);
  expect(await itemsOf(page)).toEqual(before);
  await go(page, "#/registros", "Meus registros");
  await hides(page, ["Falta enviar", "Envio sem confirmação", "Enviar agora", "Tanque 1"]);

  await leave(page);
  await enter(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  const arrived = farm.entries.items.map(({ author, operation }) => [
    author.alias,
    "quantity" in operation && operation.quantity,
  ]);
  expect(arrived.sort()).toEqual(amounts.map((amount) => ["Lia", amount]));
});

test("F05-CA5 • recusa nenhuma apaga: cada item espera um novo pedido, e o motivo não vai ao disco", async ({
  page,
  context,
}) => {
  const { farm, vault } = await offline(page, context);
  const answers = {
    "400": refuse(400, "INVALID_INPUT"),
    "404": refuse(404, "NOT_FOUND"),
    "409": refuse(409, "KEY_CONFLICT"),
    "422": refuse(422, "INCOMPATIBLE_UNIT"),
    "503": refuse(503, "UNAVAILABLE"),
  };
  const amounts = Object.keys(answers) as (keyof typeof answers)[];
  for (const [order, amount] of amounts.entries())
    await put(page, "items", await sealMilk(vault, "lia", order + 1, milk(amount)));
  const note = { text: "Porteira aberta", occurredAt: "2026-06-08T19:35:00.000Z" };
  await put(page, "items", await sealFor(vault, phrases.lia, noteId(6), note));
  const refused: string[] = [];
  await page.route("**/api/{entries,notes}", async (route) => {
    const body = route.request().postDataJSON() as Partial<Work>;
    const { operation } = body;
    const amount = (operation && "quantity" in operation && operation.quantity) || "404";
    refused.push(operation ? amount : "nota");
    const { status, body: refusal } = answers[amount as keyof typeof answers];
    await reply(route, status, refusal);
  });
  await farm.signal(true);
  const marks = async () =>
    Object.fromEntries((await itemsOf(page)).map(({ key, status }) => [key, status]));
  const states = {
    [noteId(1)]: "refused",
    [noteId(2)]: "refused",
    [noteId(3)]: "refused",
    [noteId(4)]: "refused",
    [noteId(5)]: "unconfirmed",
    [noteId(6)]: "unconfirmed",
  };
  await expect.poll(marks).toEqual(states);
  await rests(page);
  expect(refused.filter((one) => !["503", "nota"].includes(one)).sort()).toEqual(
    amounts.slice(0, 4),
  );
  const { items } = await storedIn(page);
  for (const item of items)
    expect(Object.keys(item).sort()).toEqual(
      ["key", "format", "person", "device", "status", "iv", "sealed"].sort(),
    );

  // Sozinho, o aplicativo só repete o que ficou sem resposta.
  refused.length = 0;
  await comeBack(page);
  await expect.poll(() => new Set(refused)).toEqual(new Set(["503", "nota"]));
  await rests(page);
  expect(new Set(refused)).toEqual(new Set(["503", "nota"]));
  await expect.poll(marks).toEqual(states);

  // A pedido saem todos, uma vez cada, com a mesma chave.
  await page.unroute("**/api/{entries,notes}");
  await go(page, "#/registros", "Meus registros");
  await button(page, "Enviar agora").click();
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(asked(farm, works).map(({ key }) => key)).toHaveLength(amounts.length);
  expect(new Set(asked(farm, works).map(({ key }) => key))).toEqual(
    new Set([1, 2, 3, 4, 5].map(noteId)),
  );
  expect(farm.entries.items).toHaveLength(amounts.length);
  expect(farm.notes).toHaveLength(1);
  // O nome do destino fica no aparelho. Só os campos do contrato saem.
  for (const { body } of asked(farm, works)) {
    expect(Object.keys(JSON.parse(body ?? "")).sort()).toEqual(["day", "occurredAt", "operation"]);
  }
});

for (const how of ["altera", "corta", "troca"] as const) {
  const names = { altera: "alterada", corta: "cortada", troca: "trocada com a de Beto" };
  test(`F05-CA5 • lista de destinos ${names[how]}: a guarda abre, o lançamento sai e a lista volta inteira`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "beto", { prepared: ["lia", "beto"] });
    await page.goto("/");
    await listed(page, farm);
    await leave(page);
    await enter(page, "lia");
    await expect(account(page, "lia")).toBeVisible();
    await listed(page, farm, 2);
    await farm.signal(false);
    const vault = await vaultOf("lia", people.lia, farm.device);
    await put(page, "items", await sealMilk(vault, "lia", 1, milk("520")));
    const from = how === "troca" ? people.beto : people.lia;
    await spoil(page, people.lia.person.id, how, from.person.id);
    const placesOf = async (who: Who) =>
      (await storedIn(page)).vaults.find(({ person }) => person === people[who].person.id)?.places;
    const spoiled = await placesOf("lia");

    // Sem sinal, a frase abre a guarda e a pendência está lá.
    await page.reload();
    await page.getByLabel("Seu nome no aplicativo").fill("Lia");
    await phrase(page).fill(phrases.lia);
    await button(page, "Abrir").click();
    await expect(page.getByText(/^Falta enviar 1 /)).toBeVisible(slow);
    await go(page, "#/registros", "Meus registros");
    await expect(page.getByText(/^Ordenha · 520\sL$/)).toBeVisible();
    expect(await placesOf("lia")).toEqual(spoiled);

    await farm.signal(true);
    await page.reload();
    await expect.poll(() => itemsOf(page), slow).toEqual([]);
    expect(farm.entries.items).toHaveLength(1);
    await expect.poll(async () => (await placesOf("lia"))?.sealed).not.toBe(spoiled?.sealed);
    expect((await placesOf("lia"))?.sealed).not.toBe((await placesOf("beto"))?.sealed);
  });
}

test("F05-CA4 • sem espaço para a lista nova: vale a guardada, a guarda abre e o lançamento sai", async ({
  launch,
}) => {
  const context = await launch();
  const before = await context.newPage();
  const { farm, vault } = await offline(before, context);
  await put(before, "items", await sealMilk(vault, "lia", 1, milk("520")));
  const { vaults } = await storedIn(before);
  await before.close();
  farm.entries.places.push({ id: id(306), label: "Tanque novo", activity: "milk", unit: "litre" });
  farm.calls.length = 0;

  const page = await context.newPage();
  const space = await fill(page);
  await farm.signal(true);
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.entries.items).toHaveLength(1);
  await expect.poll(() => asked(farm, options).length).toBeGreaterThan(0);
  await rests(page);
  await page.waitForTimeout(500);
  expect((await storedIn(page)).vaults).toEqual(vaults);

  // Com espaço de novo, a lista nova entra no lugar.
  await space.free();
  await page.reload();
  await expect.poll(async () => (await storedIn(page)).vaults).not.toEqual(vaults);
});

test("F05-CA4 • aparelho novo: a lista que falhou na abertura chega quando o sinal volta", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], null, { prepared: [] });
  await page.goto("/");
  await enter(page, "lia");
  await phrase(page).fill(phrases.lia);
  // O sinal cai entre guardar a frase e receber a lista.
  const failed = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/options/search"),
  );
  await next(page, "**/api/options/search", (route) => route.abort());
  await button(page, "Guardar e continuar").click();
  await expect(ready(page)).toBeVisible(slow);
  await failed;
  await rests(page);
  expect(asked(farm, options)).toHaveLength(0);
  expect((await storedIn(page)).vaults[0]?.places).toBeUndefined();

  await farm.signal(false);
  await farm.signal(true);
  await listed(page, farm);
  // Com a lista desta abertura no aparelho, voltar à tela não pede outra.
  await comeBack(page);
  await rests(page);
  await page.waitForTimeout(500);
  expect(asked(farm, options)).toHaveLength(1);
  await farm.signal(false);
  await go(page, "#/anotar/leite", "Quantos litros?");
  await expect(page.getByLabel("Destino", { exact: true })).toContainText("Tanque 1");
});

test("F05-CA4 • aberta com a frase, sem lista e com pendência: o sinal traz o envio e a lista", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await next(page, "**/api/options/search", (route) => route.abort());
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await rests(page);
  const vault = await vaultOf("lia", people.lia, farm.device);
  await farm.signal(false);
  await put(page, "items", await sealMilk(vault, "lia", 1, milk("520")));
  await page.reload();
  await page.getByLabel("Seu nome no aplicativo").fill("Lia");
  await phrase(page).fill(phrases.lia);
  await button(page, "Abrir").click();
  await expect(title(page, "O que vai anotar?")).toBeVisible(slow);
  expect(asked(farm, options)).toHaveLength(0);

  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  await listed(page, farm);
  expect(farm.entries.items).toHaveLength(1);
  expect(asked(farm, options)).toHaveLength(1);
});

const notReady = "Este aparelho ainda não está pronto";

const returns: [string, (page: Page, farm: Farm) => Promise<void>][] = [
  ["Tentar de novo", (page) => button(page, "Tentar de novo").click()],
  ["voltar o sinal", (_, farm) => farm.signal(true)],
  ["voltar para a tela", (page) => comeBack(page)],
];
for (const [how, act] of returns)
  test(`F05-CA4 • ${how}, depois de o preparo falhar, também traz a lista`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
    // O aparelho está preparado, mas o disco não abre para o aplicativo até a página permitir.
    await context.addInitScript(() => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...values) {
        if (document.documentElement?.dataset.allowed) return open.apply(this, values);
        performance.mark("recusa");
        throw new DOMException("", "UnknownError");
      };
    });
    await page.goto("/#/anotar/leite");
    await expect(title(page, "Quantos litros?")).toBeVisible();
    await expect(page.getByText(notReady)).toBeVisible();
    if (how === "voltar o sinal") await farm.signal(false);
    // O aplicativo tenta algumas vezes sozinho. Aqui ele já desistiu.
    await page.waitForFunction(() => {
      const last = performance.getEntriesByName("recusa").at(-1);
      return last !== undefined && performance.now() - last.startTime > 1_000;
    });
    await expect(page.getByText(notReady)).toBeVisible();
    expect(asked(farm, options)).toHaveLength(0);
    await page.evaluate(() => {
      document.documentElement.dataset.allowed = "sim";
    });
    await act(page, farm);
    await expect(page.getByLabel("Destino", { exact: true })).toContainText("Tanque 1", slow);
    await listed(page, farm);
    // Com a lista no aparelho, nem outra aba nem a volta da pessoa pede de novo.
    await readAgain(page);
    await comeBack(page);
    await rests(page);
    await page.waitForTimeout(500);
    expect(asked(farm, options)).toHaveLength(1);
  });

/** O disco volta a abrir assim que o aviso aparece, antes de o aplicativo desistir. */
const healSoon = (context: BrowserContext) =>
  context.addInitScript((notice) => {
    const open = IDBFactory.prototype.open;
    let warned = false;
    new MutationObserver(() => {
      if (!document.body?.textContent?.includes(notice)) return;
      warned = true;
      document.documentElement.dataset.warned = "sim";
    }).observe(document, { childList: true, subtree: true });
    IDBFactory.prototype.open = function (...values) {
      if (warned) return open.apply(this, values);
      throw new DOMException("", "UnknownError");
    };
  }, notReady);

test("F05-CA4 • se o disco volta sozinho depois do aviso, a lista também vem, sem tocar em nada", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await healSoon(context);
  await page.goto("/#/anotar/leite");
  await expect(title(page, "Quantos litros?")).toBeVisible();
  await expect(page.locator("html[data-warned]")).toBeAttached(slow);
  await expect(page.getByText(notReady)).toBeHidden(slow);
  await expect(page.getByLabel("Destino", { exact: true })).toContainText("Tanque 1", slow);
  await listed(page, farm);
  expect(asked(farm, options)).toHaveLength(1);
});

test("F05-CA4 • o disco volta sozinho e a lista falha: um pedido por volta da pessoa, sem repetir sozinho", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await healSoon(context);
  let tries = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/options/search")) tries += 1;
  });
  const quiet = async () => {
    await rests(page);
    await page.waitForTimeout(1_500);
  };
  await page.route("**/api/options/search", (route) => route.abort());
  await page.goto("/#/anotar/leite");
  await expect(page.locator("html[data-warned]")).toBeAttached(slow);
  await expect(page.getByText(notReady)).toBeHidden(slow);
  await expect.poll(() => tries, slow).toBe(1);
  // Reler o disco, porque outra aba avisou, não é motivo para pedir.
  for (const _ of [1, 2, 3]) await readAgain(page);
  await quiet();
  expect(tries).toBe(1);
  await comeBack(page);
  await expect.poll(() => tries).toBe(2);
  await quiet();
  expect(tries).toBe(2);

  await page.unroute("**/api/options/search");
  await comeBack(page);
  await expect(page.getByLabel("Destino", { exact: true })).toContainText("Tanque 1", slow);
  await listed(page, farm);
  await comeBack(page);
  await quiet();
  expect(tries).toBe(3);
});

test("F05-CA5 • a lista grava enquanto a outra aba troca a frase: a frase nova abre e a antiga não", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  const other = await context.newPage();
  // Só a primeira aba grava a lista.
  await other.route("**/api/options/search", (route) => route.abort());
  await other.goto("/#/conta");
  await button(other, "Trocar a frase do aparelho").click();
  farm.calls.length = 0;
  await enter(other, "lia");
  await expect(title(other, "Crie a frase deste aparelho")).toBeVisible();
  await phrase(other).fill(phrases.beto);
  // A senha na outra aba renova o acesso desta, que pede a lista de novo. Só depois ela muda.
  await listed(page, farm);
  await rests(page);

  farm.entries.places.push({ id: id(306), label: "Tanque novo", activity: "milk", unit: "litre" });
  const before = (await storedIn(page)).vaults[0]?.places?.sealed;
  // A gravação da lista começou e não terminou quando a outra aba pede a troca.
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/options/search", async (route) => {
    await released;
    await route.fallback();
  });
  await page.reload();
  await expect(ready(page)).toBeVisible(slow);
  const writing = await holdPut(page, "vaults");
  release();
  await writing.reached();
  await button(other, "Guardar e continuar").click();
  await expect
    .poll(
      () =>
        other.evaluate(async () => {
          const { pending = [] } = await navigator.locks.query();
          return pending.some(({ name }) => name === "fazenda-diaria:cofre");
        }),
      slow,
    )
    .toBe(true);
  await writing.release();
  await expect(title(other, "Conta")).toBeVisible(slow);
  await rests(other);
  const [vault] = (await storedIn(page)).vaults;
  expect(vault?.places?.sealed).not.toBe(before);

  await other.close();
  await farm.signal(false);
  await page.goto("/");
  expect(await attempt(page, "Lia", phrases.lia)).toBe(
    "Não foi possível abrir. Confira o nome e a frase.",
  );
  await phrase(page).fill(phrases.beto);
  await button(page, "Abrir").click();
  await expect(title(page, "O que vai anotar?")).toBeVisible(slow);
});

test("F05-CA5 • a lista que chega depois da saída não grava nada, nem para quem entrou", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
  const answer = await hold(farm, page, "**/api/options/search");
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await expect.poll(() => asked(farm, options).length).toBe(1);
  // Beto entra sem lista: a dele falha, para o que aparecer no disco só poder ter vindo de Lia.
  await context.route("**/api/options/search", (route) => route.abort());
  await leave(page);
  await enter(page, "beto");
  await expect(ready(page)).toBeVisible(slow);
  const before = await diskOf(page);
  answer.arrive();
  await rests(page);
  expect(await diskOf(page)).toBe(before);
  expect((await storedIn(page)).vaults.every(({ places }) => places === undefined)).toBe(true);
});
