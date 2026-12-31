import { type BrowserContext, expect, type Page } from "@playwright/test";
import {
  countSums,
  diskOf,
  fill,
  holdCipher,
  itemsOf,
  newVault,
  phrases,
  put,
  sealFor,
  test,
  undo,
  vaultOf,
} from "./device.js";
import { enter, gate, hold, listed, noteId, people, reply, sent, simulate } from "./farm.js";
import {
  asksUpdate,
  attempt,
  button,
  comeBack,
  go,
  keepOne,
  leave,
  lines,
  phrase,
  readAgain,
  ready,
  received,
  saved,
  slow,
  title,
  write,
} from "./screen.js";
import { unlock } from "./server.js";

// O aparelho no limite, com a API simulada: disco que recusa, guarda de um aplicativo mais novo,
// duas abas ao mesmo tempo e quem tenta adivinhar a frase.
test.describe.configure({ timeout: 90_000 });

const occurredAt = "2026-06-08T19:35:00.000Z";
const full =
  "Falta espaço neste aparelho. Libere espaço e tente de novo. Nada foi apagado." as const;
const wrong = "Não foi possível abrir. Confira o nome e a frase.";
const wait = "Muitas tentativas. Espere 1 minuto e tente de novo. Nada foi apagado.";
const guess = "abacate viola neblina sina";
const three = [lines, gate, "Troquei o trinco."];

/** Três anotações de Lia guardadas sem sinal, em um aparelho que depois ficou sem espaço. */
async function outOfRoom(launch: () => Promise<BrowserContext>) {
  const context = await launch();
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const before = await context.newPage();
  await before.goto("/");
  await expect(ready(before)).toBeVisible(slow);
  await farm.signal(false);
  for (const text of three) {
    await write(before, text);
    await expect(saved(before)).toBeVisible(slow);
  }
  expect(await itemsOf(before)).toHaveLength(3);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await farm.signal(true);
  return { page, farm, space };
}

test("F01-B11 • o recibo chega e o aparelho não apaga na primeira vez: 1 linha só, e repetir não soma", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const { key } = await keepOne(page, "lia", farm);
  await go(page, "#/registros", "Meus registros");
  await undo(page, "delete", "items");
  const once = async () => {
    await expect(received(page)).toHaveCount(1);
    await expect(page.getByText("1 anotação", { exact: true })).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByText(/Falta enviar|Envio sem confirmação/)).toHaveCount(0);
  };
  await farm.signal(true);
  await once();
  expect((await itemsOf(page)).map((item) => item.key)).toEqual([key]);

  // A próxima rodada repete com a mesma chave, recebe o mesmo recibo e libera o espaço.
  await comeBack(page);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  await once();
  expect(sent(farm).map((call) => call.key)).toEqual([key, key]);
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
});

test("F01-B12 • guarda em formato novo de um acesso anterior: a tela pede a atualização, não a frase", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  const older = await vaultOf("lia", people.lia, noteId(8));
  const item = await sealFor(older, phrases.lia, noteId(1), { text: gate, occurredAt });
  await put(page, "vaults", { ...older, format: 2 });
  await put(page, "items", { ...item, format: 2 });
  await listed(page, farm);
  const before = await diskOf(page);
  await page.goto("/#/registros");
  await page.reload();
  await asksUpdate(page);
  await expect(page.getByText("Nada esperando envio")).toHaveCount(0);
  // O cofre deste acesso continua servindo, e o outro fica igual, byte a byte.
  await write(page, lines);
  await expect(received(page)).toBeVisible();
  await expect.poll(() => diskOf(page)).toBe(before);
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
});

test("F01-B12 • só há guarda em formato novo: com a tela fechada, ninguém oferece a frase", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const offer = page.getByText("Abrir sem sinal");
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await leave(page);
  await expect(offer).toBeVisible();
  const vault = await vaultOf("lia", people.lia, farm.device);
  await put(page, "vaults", { ...vault, format: 2 });
  await page.reload();
  await expect(title(page, "Entrar")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(offer).toHaveCount(0);
  await farm.signal(false);
  await page.reload();
  await expect(title(page, "Conecte para preparar este aparelho")).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test("F01-B13 • uma aba abre com a frase antiga enquanto a outra troca: a frase nova continua valendo", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  // O segredo do servidor mudou: cada aba só abre com a frase.
  farm.secret = "outro";
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto("/#/registros");
    await tab.reload();
    await expect(tab.getByText("Abra o que está guardado aqui")).toBeVisible();
    await phrase(tab).fill(phrases.lia);
  }
  await button(other, "Abrir").click();
  await expect(other.getByText("Nada esperando envio")).toBeVisible(slow);
  const cipher = await holdCipher(page, "wrapKey");
  await button(page, "Abrir").click();
  await cipher.reached();

  await go(other, "#/conta", "Conta");
  await button(other, "Trocar a frase do aparelho").click();
  await enter(other, "lia");
  await expect(title(other, "Crie a frase deste aparelho")).toBeVisible();
  await phrase(other).fill(phrases.beto);
  await button(other, "Guardar e continuar").click();
  // A troca termina antes, ou espera a vez dela.
  const waits = () =>
    other.evaluate(async () => {
      const { pending = [] } = await navigator.locks.query();
      return pending.some(({ name }) => name === "fazenda-diaria:cofre");
    });
  await expect
    .poll(async () => (await title(other, "Conta").isVisible()) || (await waits()), slow)
    .toBe(true);
  await cipher.release();
  await expect(title(other, "Conta")).toBeVisible(slow);
  await page.waitForTimeout(500);

  await other.close();
  await farm.signal(false);
  await page.goto("/");
  expect(await attempt(page, "Lia", phrases.lia)).toBe(wrong);
  await phrase(page).fill(phrases.beto);
  await button(page, "Abrir").click();
  await expect(title(page, "O que vai anotar?")).toBeVisible(slow);
});

test("F01-B13 • Lia cria a frase, sai por outra aba e Beto entra: a criação dela não atrapalha a dele", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], null, { prepared: [] });
  const create = title(page, "Crie a frase deste aparelho");
  await page.goto("/");
  await enter(page, "lia");
  await expect(create).toBeVisible();
  await phrase(page).fill(phrases.lia);
  const cipher = await holdCipher(page, "wrapKey");
  await button(page, "Guardar e continuar").click();
  await cipher.reached();
  const other = await context.newPage();
  await other.goto("/");
  await leave(other);
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "beto");
  await expect(create).toBeVisible();

  await cipher.release();
  const vaults = async () => JSON.parse(await diskOf(page)).vaults as { person: string }[];
  await expect.poll(async () => (await vaults()).length, slow).toBe(1);
  await phrase(page).fill(phrases.beto);
  await button(page, "Guardar e continuar").click();
  await expect(title(page, "O que vai anotar?")).toBeVisible(slow);
  await expect(ready(page)).toBeVisible(slow);
  expect((await vaults()).map(({ person }) => person)).toEqual([
    people.lia.person.id,
    people.beto.person.id,
  ]);
  expect(farm.who).toBe("beto");
});

test("F01-B10 • sem espaço e com sinal: as 3 chegam, e cada uma só sai do aparelho com o recibo dela", async ({
  launch,
}) => {
  const { page, farm } = await outOfRoom(launch);
  const first = await hold(farm, page, "**/api/notes");
  await page.goto("/#/registros");
  await expect(received(page)).toHaveCount(2);
  await expect.poll(() => farm.notes.length).toBe(3);
  await expect.poll(async () => (await itemsOf(page)).length).toBe(1);
  expect((await itemsOf(page))[0]?.key).toBe(sent(farm)[0]?.key);
  first.arrive();
  await expect(received(page)).toHaveCount(3);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(farm.notes.map(({ text }) => text).sort()).toEqual([...three].sort());
  expect(sent(farm)).toHaveLength(3);
});

test("F01-B10 • qualquer falha ao marcar a situação não segura o envio", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  await undo(page, "put", "items", { always: true });
  await farm.signal(true);
  await expect(received(page)).toBeVisible();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(sent(farm)).toHaveLength(1);
});

test("F01-B10 • sem espaço, 1 resposta perdida e 1 recusada: a outra chega, a situação fica na tela, e repetir não duplica", async ({
  launch,
}) => {
  const { page, farm } = await outOfRoom(launch);
  let trouble = true;
  await page.route("**/api/notes", async (route) => {
    const body = route.request().postData() ?? "";
    if (!trouble || body.includes("Troquei")) return route.fallback();
    if (body.includes("não está fechando")) return reply(route, 409, { code: "KEY_CONFLICT" });
    farm.receive(route.request());
    return route.abort();
  });
  await page.goto("/#/registros");
  const situations = async () => {
    await expect(received(page)).toHaveCount(1);
    await expect(page.getByText("Envio sem confirmação")).toHaveCount(1);
    await expect(page.getByText("O sistema recusou esta anotação")).toHaveCount(1);
    await expect(page.getByRole("listitem")).toHaveCount(3);
  };
  await situations();
  await expect(button(page, "Enviar agora")).toBeVisible();
  await readAgain(page);
  await situations();
  expect(farm.notes).toHaveLength(2);

  // Ao recarregar, o que não coube no disco se perde: as duas voltam a “Falta enviar”.
  let opened = false;
  await page.route("**/api/session", (route) => {
    if (opened && trouble) return route.abort();
    opened = true;
    return route.fallback();
  });
  // A rodada que começa sozinha precisa ficar sem resposta antes de o servidor voltar.
  const unheard = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/session"),
  );
  await page.reload();
  await unheard;
  await expect(page.getByText("Falta enviar à gestão")).toHaveCount(2);
  await expect(page.getByText(/^Enviando…$/)).toHaveCount(0);
  expect((await itemsOf(page)).map(({ status }) => status)).toEqual(["waiting", "waiting"]);
  trouble = false;
  await button(page, "Enviar agora").click();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(farm.notes.map(({ text }) => text).sort()).toEqual([...three].sort());
});

test("F01-B10 • o recibo chega e o aparelho não apaga: ela fica, as outras seguem, e repetir não duplica", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  for (const text of three) {
    await write(page, text);
    await expect(saved(page)).toBeVisible();
  }
  await go(page, "#/registros", "Meus registros");
  await undo(page, "delete", "items");
  await farm.signal(true);
  await expect(received(page)).toHaveCount(3);
  await expect.poll(async () => (await itemsOf(page)).length).toBe(1);
  await page.goto("/#/registros");
  await page.reload();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(farm.notes).toHaveLength(3);
  expect(sent(farm)).toHaveLength(4);
});

test("F01-B10 • abrir com a frase sem espaço: nenhum cálculo e o mesmo aviso para qualquer nome, até liberar", async ({
  launch,
}) => {
  const context = await launch();
  const sums = await countSums(context);
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const before = await context.newPage();
  await before.goto("/");
  await expect(ready(before)).toBeVisible(slow);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await farm.signal(false);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  for (const [alias, typed] of [
    ["Lia", phrases.lia],
    ["Lia", guess],
    ["Ninguém", phrases.lia],
  ] as const)
    expect([await attempt(page, alias, typed), await sums(page)]).toEqual([full, 0]);
  await space.free();
  await unlock(page, "lia");
});

/** Erros contados no disco, lidos por fora do aplicativo. */
const errorsOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const row = db.transaction("attempts").objectStore("attempts").get("phrase");
          row.onsuccess = () => {
            db.close();
            resolve(row.result?.errors ?? 0);
          };
        };
      }),
  );

test("F01-B10 • a frase certa abre mesmo quando o disco não devolve a tentativa, que continua contada", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  // A primeira gravação conta a tentativa. A segunda, que a devolve, falha.
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    let times = 0;
    IDBObjectStore.prototype.put = function (...values) {
      const request = put.apply(this, values);
      if (this.name === "attempts") times += 1;
      if (this.name === "attempts" && times === 2)
        request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
  });
  await unlock(page, "lia");
  expect(await errorsOf(page)).toBe(1);
});

/** Lia e Beto preparados, sem sinal e com a tela fechada. Cada tentativa custa 1 cálculo por cofre. */
async function guessing(page: Page, context: BrowserContext) {
  await context.clock.install({ time: new Date("2026-06-08T17:00:00-03:00") });
  const sums = await countSums(context);
  const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  const fails = async (times: number, alias = "Lia") => {
    for (let time = 1; time <= times; time += 1)
      expect([await attempt(page, alias, guess), await sums(page)]).toEqual([wrong, 2]);
  };
  /** Beto abre com a própria frase e sai. */
  const passes = async () => {
    await unlock(page, "beto");
    await leave(page);
    await sums(page);
  };
  return { farm, sums, fails, passes };
}

for (const alias of ["Lia", "Ninguém"])
  test(`F01-B14 • 4 erros como ${alias}, Beto abre e sai: o quinto já pede a espera, e depois é 1 por minuto`, async ({
    page,
    context,
  }) => {
    const { sums, fails, passes } = await guessing(page, context);
    await fails(4, alias);
    await passes();
    expect([await attempt(page, alias, guess), await sums(page)]).toEqual([wait, 2]);
    expect([await attempt(page, alias, guess), await sums(page)]).toEqual([wait, 0]);
    await context.clock.fastForward("01:01");
    expect([await attempt(page, alias, guess), await sums(page)]).toEqual([wait, 2]);
    expect([await attempt(page, "Lia", phrases.lia), await sums(page)]).toEqual([wait, 0]);
  });

test("F01-B14 • a frase pedida dentro da conta entra na mesma contagem", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  const older = await newVault("lia", people.lia, noteId(8));
  await put(page, "vaults", older);
  await put(
    page,
    "items",
    await sealFor(older, phrases.lia, noteId(1), { text: gate, occurredAt }),
  );
  await page.goto("/#/registros");
  await page.reload();
  const inside = async (typed: string) => {
    await phrase(page).fill(typed);
    await button(page, "Abrir").click();
  };
  for (let time = 1; time <= 4; time += 1) {
    await inside(guess);
    await expect(button(page, "Abrindo…")).toBeVisible();
    await expect(page.getByText("Não foi possível abrir. Confira a frase.")).toBeVisible(slow);
  }
  await inside(phrases.lia);
  await expect(page.getByText("Guardada em um acesso anterior deste aparelho")).toBeVisible(slow);
  await leave(page);
  await farm.signal(false);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  expect(await attempt(page, "Beto", guess)).toBe(wait);
});

test("F01-B14 • a contagem recomeça depois de 15 minutos sem erro, e a frase certa não adia isso", async ({
  page,
  context,
}) => {
  const { sums, fails, passes } = await guessing(page, context);
  await fails(4);
  await context.clock.fastForward("14:00");
  expect([await attempt(page, "Lia", guess), await sums(page)]).toEqual([wait, 2]);
  await context.clock.fastForward("15:01");
  await fails(4);
  await context.clock.fastForward("10:00");
  await passes();
  await context.clock.fastForward("05:01");
  await fails(1);
});
