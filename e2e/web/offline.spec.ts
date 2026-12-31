import { expect, type Page } from "@playwright/test";
import {
  countSums,
  diskOf,
  dropItems,
  fill,
  holdCipher,
  itemsOf,
  newVault,
  origins,
  phrases,
  put,
  sealFor,
  test,
  vaultOf,
  wipe,
} from "./device.js";
import {
  askedPlaces,
  enter,
  type Farm,
  gate,
  hold,
  isStored,
  listed,
  noteId,
  people,
  reply,
  sent,
  simulate,
  type Who,
} from "./farm.js";
import {
  asksUpdate,
  attempt,
  button,
  comeBack,
  field,
  go,
  hides,
  isLost,
  keepOne,
  leave,
  lines,
  lost,
  phrase,
  ready,
  received,
  saved,
  slow,
  spot,
  texts,
  title,
  write,
} from "./screen.js";
import { unlock } from "./server.js";

// A fila do aparelho com a API simulada: falta de espaço, troca de pessoa, acesso recusado e disco
// mexido. As quedas com a API e o banco de verdade estão em offline-real.spec.ts.
test.describe.configure({ timeout: 90_000 });

/** Passa por todas as telas e não acha texto, contagem nem aviso de outra pessoa. */
async function findsNothing(page: Page, who: Who) {
  const start = who === "gestao" ? "Hoje" : "O que vai anotar?";
  for (const [hash, name] of [
    ["#/", start],
    ["#/anotar", "O que vai anotar?"],
    ["#/anotar/livre", "O que aconteceu?"],
    ["#/registros", "Meus registros"],
    ["#/conta", "Conta"],
  ] as const) {
    await go(page, hash, name);
    await hides(page, ["porteira do pasto 3", "R$ 80", "Falta enviar", "Enviar agora"]);
    if (hash === "#/registros")
      await expect(page.getByText("Nada esperando envio")).toBeVisible(slow);
  }
}

for (const [origin, viewport, touch] of origins) {
  for (const who of ["lia", "gestao"] as const) {
    test.describe(`${origin}, ${who === "lia" ? "equipe" : "gestão"}`, () => {
      test.use({ viewport, hasTouch: touch, isMobile: touch });

      test("CA4 e CA5 • sem espaço nada se confirma, o texto fica, e a nova tentativa salva uma vez", async ({
        launch,
      }) => {
        const context = await launch();
        const farm = await simulate(context, [], who, { prepared: [who] });
        await context.addInitScript(() => {
          const ended: string[] = [];
          Object.assign(window, { ended });
          addEventListener("animationend", ({ animationName, elapsedTime }) =>
            ended.push(`${animationName} ${elapsedTime}`),
          );
        });
        const ended = (page: Page) =>
          page.evaluate(() => (window as unknown as { ended: string[] }).ended.splice(0));
        const before = await context.newPage();
        await before.goto("/");
        await expect(ready(before)).toBeVisible(slow);
        await before.close();

        const page = await context.newPage();
        const space = await fill(page);
        await page.goto("/");
        await expect(ready(page)).toBeVisible(slow);
        await farm.signal(false);
        await write(page, lines);
        await expect(page.getByRole("alert")).toHaveText(
          "A anotação não foi guardadaFalta espaço neste aparelho. O texto continua aqui. Libere espaço e tente de novo.",
        );
        await expect(saved(page)).toHaveCount(0);
        await expect(field(page)).toHaveValue(lines);
        await expect(field(page)).toBeEditable();
        expect(await itemsOf(page)).toEqual([]);

        // O navegador pergunta antes de fechar a única cópia do texto.
        const asked = page.waitForEvent("dialog");
        await page.close({ runBeforeUnload: true });
        const dialog = await asked;
        expect(dialog.type()).toBe("beforeunload");
        await dialog.dismiss();
        await expect(field(page)).toHaveValue(lines);

        await space.free();
        await button(page, "Tentar de novo").click();
        await expect(saved(page)).toBeVisible();
        await expect(page.getByText(`Salva no ${origin}`)).toBeVisible();
        await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
        await expect.poll(() => ended(page)).toEqual(["arrive 0.15"]);
        expect(await itemsOf(page)).toHaveLength(1);
        expect(farm.notes).toEqual([]);

        // Sem movimento, a mesma confirmação está escrita na tela.
        await go(page, "#/conta", "Conta");
        await page.getByLabel("Desativar animações").check();
        await write(page, gate);
        await expect(page.getByText(`Salva no ${origin}`)).toBeVisible();
        await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
        await expect(page.locator(".saved")).toHaveCSS("animation-name", "none");
        await go(page, "#/conta", "Conta");
        await page.getByLabel("Desativar animações").uncheck();
        await page.emulateMedia({ reducedMotion: "reduce" });
        await farm.signal(true);
        await write(page, "Sal no cocho.");
        await expect(received(page)).toBeVisible();
        await expect(page.locator(".saved")).toHaveCSS("animation-name", "none");
        expect(await ended(page)).toEqual([]);

        await expect.poll(() => itemsOf(page)).toEqual([]);
        expect(farm.notes.map(({ text }) => text).sort()).toEqual(
          [lines, gate, "Sal no cocho."].sort(),
        );
        expect(new Set(sent(farm).map(({ key }) => key)).size).toBe(3);
        expect(sent(farm)).toHaveLength(3);
      });

      test("CA6 • outra pessoa no mesmo aparelho não vê nem envia, e quem escreveu reencontra", async ({
        page,
        context,
      }) => {
        const farm = await simulate(context, [], who, { prepared: [who, "beto"] });
        const kept = await keepOne(page, who, farm);

        // Sem sinal: a frase de Beto abre só o que é dele.
        await leave(page, { asks: true, cutOff: true });
        await unlock(page, "beto");
        await findsNothing(page, "beto");
        await leave(page);

        // Com sinal: a conta de Beto também não.
        await farm.signal(true);
        await button(page, "Entrar com a senha").click();
        await enter(page, "beto");
        await expect(page.getByRole("link", { name: "Beto, conta" })).toBeVisible();
        await findsNothing(page, "beto");
        await leave(page);
        expect(sent(farm)).toEqual([]);
        expect(await itemsOf(page)).toEqual([kept]);

        await farm.signal(false);
        await page.goto("/");
        await unlock(page, who);
        await go(page, "#/registros", "Meus registros");
        await expect(texts(page)).toHaveText([lines]);
        await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible();

        // O sinal volta sem ninguém na conta: só entrando de novo ela sai.
        await farm.signal(true);
        await expect(page.getByText("Entre de novo para enviar")).toBeVisible();
        expect(sent(farm)).toEqual([]);
        await button(page, "Entrar").click();
        await enter(page, who);
        await expect.poll(() => farm.notes.length).toBe(1);
        await expect.poll(() => itemsOf(page)).toEqual([]);
        expect(farm.notes[0]).toMatchObject({ text: lines, author: people[who].person });
        expect(sent(farm).map(({ key }) => key)).toEqual([kept.key]);
      });

      test("CA6 e CA10 • acesso encerrado, de outra pessoa ou de outro aparelho: só a conferência sai", async ({
        page,
        context,
      }) => {
        const farm = await simulate(context, [], who, { prepared: [who] });
        const kept = await keepOne(page, who, farm);
        await page.goto("/");
        await unlock(page, who);
        await go(page, "#/registros", "Meus registros");
        const trouble = page.getByText("Entre de novo para enviar");
        const onlyChecks = async () => {
          expect(farm.calls.length).toBeGreaterThan(0);
          expect(new Set(farm.calls.map(({ path }) => path))).toEqual(
            new Set(["GET /api/session"]),
          );
          farm.calls.length = 0;
          expect(await itemsOf(page)).toEqual([kept]);
          await expect(texts(page)).toHaveText([lines]);
        };

        farm.calls.length = 0;
        farm.who = null;
        await farm.signal(true);
        await expect(trouble).toBeVisible();
        await onlyChecks();

        farm.who = "beto";
        await button(page, "Enviar agora").click();
        await expect.poll(() => farm.calls.length).toBeGreaterThan(0);
        await expect(trouble).toBeVisible();
        await onlyChecks();

        const { device } = farm;
        farm.who = who;
        farm.device = noteId(8);
        await button(page, "Enviar agora").click();
        await expect(page.getByText("Guardada em um acesso anterior deste aparelho")).toBeVisible();
        await expect(button(page, "Enviar agora")).toHaveCount(0);
        await onlyChecks();
        expect(farm.notes).toEqual([]);

        // O acesso certo volta, e ela chega uma vez.
        farm.device = device;
        await page.reload();
        await expect(received(page)).toBeVisible();
        expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
        expect(sent(farm).map(({ key }) => key)).toEqual([kept.key]);
      });
    });
  }
}

test("CA3 • o sinal volta enquanto a tela ainda pergunta de quem é o acesso: a anotação sai sozinha", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const kept = await keepOne(page, "lia", farm);
  await page.goto("/");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  const asking = await hold(farm, page, "**/api/session");
  const asked = page.waitForRequest("**/api/session");
  await unlock(page, "lia");
  await go(page, "#/registros", "Meus registros");
  await asked;
  await farm.signal(true);
  await page.waitForFunction(() => navigator.onLine);
  expect(sent(farm)).toEqual([]);
  asking.lose();
  await expect(received(page)).toBeVisible();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(sent(farm).map(({ key }) => key)).toEqual([kept.key]);
});

test("CA4 • sem o preparo, salvar não confirma e o texto fica na tela", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    const { register } = ServiceWorkerContainer.prototype;
    ServiceWorkerContainer.prototype.register = function (...values) {
      return document.documentElement.dataset.allowed
        ? register.apply(this, values)
        : Promise.reject(new DOMException("", "SecurityError"));
    };
  });
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await expect(ready(page)).toBeHidden();
  await write(page, lines);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Este aparelho ainda não está pronto");
  await expect(alert).toContainText("Confira a conexão e tente de novo.");
  await expect(field(page)).toHaveValue(lines);
  await expect(saved(page)).toHaveCount(0);
  expect(await itemsOf(page)).toEqual([]);
  expect(sent(farm)).toEqual([]);
  await page.evaluate(() => {
    document.documentElement.dataset.allowed = "sim";
  });
  await button(page, "Tentar de novo").first().click();
  await expect(ready(page)).toBeVisible(slow);
  await button(page, "Tentar de novo").or(button(page, "Salvar")).click();
  await expect(received(page)).toBeVisible();
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
});

test("CA4 • navegador sem a cifra não salva nem confirma", async ({ page, context }) => {
  await context.addInitScript(() =>
    Object.defineProperty(Crypto.prototype, "subtle", { get: () => undefined }),
  );
  const farm = await simulate(context, [], "lia", { prepared: [] });
  await page.goto("/");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await write(page, lines);
  await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
  await expect(field(page)).toHaveValue(lines);
  await expect(saved(page)).toHaveCount(0);
  expect(sent(farm)).toEqual([]);
});

test("CA4 e CA6 • quem ainda não criou a frase não salva, com sinal ou sem", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], null, { prepared: ["lia"] });
  await page.goto("/");
  await enter(page, "beto");
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible();
  await button(page, "Agora não").click();
  await write(page, lines);
  for (const signal of [true, false]) {
    await farm.signal(signal);
    await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
    await expect(field(page)).toHaveValue(lines);
    await expect(saved(page)).toHaveCount(0);
    await button(page, "Tentar de novo").click();
  }
  expect(await itemsOf(page)).toEqual([]);
  expect(sent(farm)).toEqual([]);

  // Preparar pede a senha, devolve o texto e então salva.
  await farm.signal(true);
  await button(page, "Preparar este aparelho").click();
  await expect(page.getByText("Para criar a frase deste aparelho")).toBeVisible();
  await enter(page, "beto");
  await phrase(page).fill(phrases.beto);
  await button(page, "Guardar e continuar").click();
  await expect(field(page)).toHaveValue(lines, slow);
  await button(page, "Tentar de novo").or(button(page, "Salvar")).click();
  await expect(received(page)).toBeVisible();
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
});

test("F00-B11 • apagar tudo depois de uma recusa começa outra anotação, com a hora dela", async ({
  launch,
}) => {
  const context = await launch();
  await context.clock.install({ time: new Date("2026-06-08T13:00:00-03:00") });
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const before = await context.newPage();
  await before.goto("/");
  await expect(ready(before)).toBeVisible(slow);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  const failed = page.getByText("A anotação não foi guardada");

  // Repetir sem apagar mantém a hora da primeira tentativa.
  await write(page, gate);
  await expect(failed).toBeVisible();
  await context.clock.fastForward("05:00");
  await space.free();
  await button(page, "Tentar de novo").click();
  await expect(received(page)).toBeVisible();
  expect(farm.notes[0]?.occurredAt).toMatch(/^2026-06-08T16:00/);
  await page.close();

  const again = await context.newPage();
  const full = await fill(again);
  await again.goto("/");
  await expect(ready(again)).toBeVisible(slow);
  await write(again, gate);
  await expect(again.getByText("A anotação não foi guardada")).toBeVisible();
  await field(again).fill("");
  await full.free();
  await context.clock.fastForward("03:00:00");
  // Três horas depois, a tela fechou por falta de uso.
  await expect(title(again, "Entrar")).toBeVisible();
  await enter(again, "lia");
  await write(again, "Vacina do lote 4.");
  await expect(received(again)).toBeVisible();
  expect(farm.notes.map(({ text }) => text)).toEqual([gate, "Vacina do lote 4."]);
  expect(farm.notes[1]?.occurredAt).toMatch(/^2026-06-08T19:0\d/);
  expect(new Set(sent(farm).map(({ key }) => key)).size).toBe(2);
});

test("CA9 • a gravação que não termina não deixa nada no disco nem sai do aparelho", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  // O disco aceita o pedido e desfaz a transação antes de terminar.
  await page.evaluate(() => {
    const { add } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.add = function (...values) {
      const request = add.apply(this, values);
      request.addEventListener("success", () => this.transaction.abort());
      IDBObjectStore.prototype.add = add;
      return request;
    };
  });
  await listed(page, farm);
  farm.calls.length = 0;
  await write(page, lines);
  await expect(page.getByRole("alert")).toHaveText(
    "A anotação não foi guardadaO texto continua aqui. Não feche esta tela e tente de novo.",
  );
  await expect(field(page)).toHaveValue(lines);
  await expect(saved(page)).toHaveCount(0);
  expect(await itemsOf(page)).toEqual([]);
  expect(farm.calls).toEqual([]);
  await button(page, "Tentar de novo").click();
  await expect(received(page)).toBeVisible();
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
});

test("F05 • a lista de destinos espera o aplicativo se guardar e sai sozinha, uma vez só", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  // Só a guarda do aplicativo pede este arquivo. Sem ele, ela não termina.
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route("**/fonts/OFL.txt", async (route) => {
    await released;
    await route.continue();
  });
  const keeping = context.waitForEvent("request", (request) =>
    request.url().endsWith("/fonts/OFL.txt"),
  );
  await page.goto("/");
  expect((await keeping).serviceWorker()).not.toBeNull();
  await page.waitForTimeout(8_000);
  expect(await isStored(page)).toBe(false);
  expect(askedPlaces(farm)).toHaveLength(0);
  release();
  await listed(page, farm);
  await expect(ready(page)).toBeVisible(slow);
  // Nenhum outro pedido sai depois.
  await page.waitForTimeout(5_000);
  expect(askedPlaces(farm)).toHaveLength(1);
});

test("CA9 • o que um aplicativo mais novo guardou fica como está e não é enviado", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  const vault = await vaultOf("lia", people.lia, farm.device);
  const note = { text: gate, occurredAt: "2026-06-08T19:35:00.000Z" };
  await put(page, "items", { ...(await sealFor(vault, phrases.lia, noteId(1), note)), format: 3 });
  await listed(page, farm);
  const before = await diskOf(page);
  farm.calls.length = 0;
  await page.goto("/#/registros");
  await page.reload();
  await expect(page.getByText("Atualize o aplicativo para ler esta anotação")).toBeVisible();
  await expect(page.getByText("Ela continua guardada e não será enviada até lá.")).toBeVisible();
  await expect(button(page, "Enviar agora")).toHaveCount(0);
  await hides(page, [gate]);
  // Outra anotação sai, e a desconhecida continua igual, byte a byte.
  await write(page, lines);
  await expect(received(page)).toBeVisible();
  await expect.poll(() => diskOf(page)).toBe(before);
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);

  // O cofre inteiro em formato novo: nada se abre, se cria nem se apaga.
  await put(page, "vaults", { ...vault, format: 2 });
  const newer = await diskOf(page);
  await page.goto("/#/registros");
  await page.reload();
  await asksUpdate(page);
  await expect(button(page, "Tentar de novo")).toHaveCount(0);
  await write(page, lines);
  await expect(page.getByRole("alert")).toHaveText(
    "Atualize o aplicativo para anotar neste aparelhoA anotação não foi guardada. O texto continua aqui. Copie antes de fechar.",
  );
  await expect(field(page)).toHaveValue(lines);
  await expect(saved(page)).toHaveCount(0);
  expect(await diskOf(page)).toBe(newer);
  expect(farm.notes).toHaveLength(1);
});

test("CA9 • a recusada fica guardada, não segura as outras e só sai de novo a pedido", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  let refuse = true;
  const tried: string[] = [];
  await page.route("**/api/notes", (route) => {
    const body = route.request().postData() ?? "";
    tried.push(body);
    return refuse && body.includes("trinco")
      ? reply(route, 409, { code: "KEY_CONFLICT" })
      : route.fallback();
  });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  for (const text of ["Troquei o trinco.", lines, gate]) {
    await write(page, text);
    await expect(saved(page)).toBeVisible();
  }
  await go(page, "#/registros", "Meus registros");
  await farm.signal(true);
  await expect(received(page)).toHaveCount(2);
  await expect(page.getByText("O sistema recusou esta anotação")).toBeVisible();
  await expect(texts(page)).toHaveText(["Troquei o trinco."]);
  expect(farm.notes.map(({ text }) => text).sort()).toEqual([lines, gate].sort());
  // Voltar à aba não insiste na recusada.
  tried.length = 0;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await write(page, "Sal no cocho.");
  await expect(received(page)).toBeVisible();
  expect(tried).toHaveLength(1);
  refuse = false;
  await go(page, "#/registros", "Meus registros");
  await button(page, "Enviar agora").click();
  await expect.poll(() => farm.notes.length).toBe(4);
  await expect.poll(() => itemsOf(page)).toEqual([]);
});

test("SI 3 • criar ou trocar a frase pede a senha de novo, e a frase igual à senha é recusada aqui", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], null, { prepared: [] });
  farm.password = "trinco novo 7";
  const create = title(page, "Crie a frase deste aparelho");
  const keep = async (typed: string) => {
    await phrase(page).fill(typed);
    await button(page, "Guardar e continuar").click();
  };
  await page.goto("/");
  await enter(page, "lia", farm.password);
  await expect(create).toBeVisible();

  // Recarregar antes de terminar: a sessão continua, a criação não.
  await page.reload();
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await button(page, "Preparar este aparelho").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "lia", farm.password);
  await expect(create).toBeVisible();

  farm.calls.length = 0;
  for (const same of ["trinco novo 7", "TRINCO NOVO 7", "Trincó Nôvo 7", " trinco  novo  7 "]) {
    await keep(same);
    const refusal = page.getByText("A frase precisa ser diferente da sua senha.");
    await expect(refusal).toBeVisible(slow);
    await expect(phrase(page)).toBeFocused();
  }
  // A quinta recusa apaga a chave de comparação e volta à senha.
  await keep("trinconovo7");
  await expect(page.getByText("Para criar a frase deste aparelho, entre de novo")).toBeVisible(
    slow,
  );
  expect(farm.calls).toEqual([]);
  expect(JSON.parse(await diskOf(page))).toEqual({ vaults: [], items: [] });

  await enter(page, "lia", farm.password);
  await expect(create).toBeVisible();
  farm.calls.length = 0;
  await keep(phrases.lia);
  await expect(title(page, "O que aconteceu?")).toBeVisible(slow);
  await expect(ready(page)).toBeVisible(slow);
  expect(farm.calls.map(({ body }) => body ?? "").join()).not.toContain("abacate");

  // Trocar também pede a senha, e a frase antiga deixa de abrir.
  await go(page, "#/conta", "Conta");
  await button(page, "Trocar a frase do aparelho").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "lia", farm.password);
  await expect(create).toBeVisible();
  await keep(phrases.beto);
  await expect(title(page, "Conta")).toBeVisible(slow);
  await farm.signal(false);
  await page.goto("/");
  await page.getByLabel("Seu nome no aplicativo").fill("Lia");
  await phrase(page).fill(phrases.lia);
  await button(page, "Abrir").click();
  await expect(page.getByText("Confira o nome e a frase.")).toBeVisible(slow);
  await phrase(page).fill(phrases.beto);
  await button(page, "Abrir").click();
  await expect(title(page, "O que vai anotar?")).toBeVisible(slow);
});

test("SI 4 • 5 erros esperam 1 minuto em todas as abas, com o mesmo recado e o mesmo cálculo", async ({
  page,
  context,
}) => {
  await context.clock.install();
  const sums = await countSums(context);
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  const before = await diskOf(page);
  await page.goto("/");
  const seen: [string, number][] = [];
  for (const [alias, typed] of [
    ["Lia", "abacate viola neblina sina"],
    ["Ninguém", phrases.lia],
    ["Beto", "outra frase qualquer"],
    ["Lia", "Abacate viola neblina sino"],
  ] as const)
    seen.push([await attempt(page, alias, typed), await sums(page)]);
  expect(seen).toEqual(
    Array(4).fill(["Não foi possível abrir. Confira o nome e a frase.", 1] as const),
  );
  const wait = "Muitas tentativas. Espere 1 minuto e tente de novo. Nada foi apagado.";
  expect(await attempt(page, "Lia", "a quinta frase errada")).toBe(wait);
  await page.reload();
  await sums(page);
  expect(await attempt(page, "Lia", phrases.lia)).toBe(wait);
  const other = await context.newPage();
  await other.goto("/");
  expect(await attempt(other, "Lia", phrases.lia)).toBe(wait);
  await context.clock.fastForward("00:50");
  expect(await attempt(other, "Lia", phrases.lia)).toBe(wait);
  // Durante a espera, nem a frase certa é calculada.
  expect([await sums(page), await sums(other)]).toEqual([0, 0]);
  expect(await diskOf(page)).toBe(before);
  await context.clock.fastForward("00:15");
  await unlock(page, "lia");
  await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible();
});

test("SI 5 • o segredo do servidor mudou: a frase abre, a anotação sai e a conta volta a abrir", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  const kept = await keepOne(page, "lia", farm);
  farm.secret = "outro segredo";
  await page.goto("about:blank");
  await farm.signal(true);
  await page.goto("/#/registros");
  await expect(page.getByText("Abra o que está guardado aqui")).toBeVisible();
  await hides(page, ["porteira do pasto 3", "R$ 80"]);
  expect(sent(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([kept]);
  await phrase(page).fill(phrases.lia);
  await button(page, "Abrir").click();
  await expect(received(page)).toBeVisible(slow);
  expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await expect(page.getByText("Abra o que está guardado aqui")).toHaveCount(0);
});

test("SI 6 • o disco mexido por fora não abre, não sai e não é apagado", async ({
  page,
  context,
}) => {
  // Os dois já usaram este aparelho. A lista de destinos de cada um está no cofre dele.
  const farm = await simulate(context, [], "beto", { prepared: ["lia", "beto"] });
  await page.goto("/");
  await listed(page, farm);
  await leave(page);
  await enter(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm, 2);
  const here = await vaultOf("lia", people.lia, farm.device);
  const before = await vaultOf("lia", people.lia, noteId(8));
  await put(page, "vaults", before);
  const sealed = (order: number) =>
    sealFor(here, phrases.lia, noteId(order), {
      text: `Segredo ${order}`,
      occurredAt: `2026-06-08T19:0${order}:00.000Z`,
    });
  const [content, person, device, key] = await Promise.all([1, 2, 3, 4].map(sealed));
  if (!content || !person || !device || !key) throw new Error("Faltam as anotações.");
  const bytes = new Uint8Array(content.sealed);
  bytes[4] = (bytes[4] ?? 0) ^ 1;
  await put(page, "items", content);
  await put(page, "items", { ...person, person: people.beto.person.id });
  await put(page, "items", { ...device, device: before.device });
  await put(page, "items", { ...key, key: noteId(5) });
  const disk = await diskOf(page);

  await page.goto("/#/registros");
  await page.reload();
  const broken = page.getByText("Não foi possível ler esta anotação");
  await expect(broken).toHaveCount(2);
  // A do outro aparelho só se tenta abrir com a frase daquele acesso.
  await phrase(page).fill(phrases.lia);
  await button(page, "Abrir").click();
  await expect(broken).toHaveCount(3, slow);
  await expect(button(page, "Enviar agora")).toHaveCount(0);
  await hides(page, ["Segredo"]);
  await leave(page);
  await enter(page, "beto");
  await expect(page.getByRole("link", { name: "Beto, conta" })).toBeVisible();
  await go(page, "#/registros", "Meus registros");
  await expect(broken).toHaveCount(1);
  await expect(button(page, "Enviar agora")).toHaveCount(0);
  await hides(page, ["Segredo"]);
  expect(sent(farm)).toEqual([]);
  expect(await diskOf(page)).toBe(disk);
});

for (const signal of [true, false]) {
  test(`SI 7 • saída, troca e tela parada em 2 abas, ${signal ? "com" : "sem"} sinal: nenhum texto de quem estava antes`, async ({
    page,
    context,
  }) => {
    await context.clock.install();
    const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
    // Nada chega ao Diário: a anotação fica na tela até a troca de pessoa.
    await context.route("**/api/notes", (route) =>
      signal ? reply(route, 503, { code: "UNAVAILABLE" }) : route.fallback(),
    );
    await page.goto("/");
    await expect(ready(page)).toBeVisible(slow);
    await farm.signal(signal);
    await write(page, lines);
    await expect(saved(page)).toBeVisible();
    const other = await context.newPage();
    const tabs = [page, other];
    const secrets = ["porteira do pasto 3", "R$ 80", "trinco"];
    const come = async (tab: Page, who: Who) => {
      if (!signal) return unlock(tab, who);
      await enter(tab, who);
      await expect(
        tab.getByRole("link", { name: `${people[who].person.alias}, conta` }),
      ).toBeVisible();
    };
    /** As duas abas com a anotação à vista e um texto por salvar na segunda. */
    const show = async () => {
      await go(page, "#/registros", "Meus registros");
      await expect(texts(page)).toHaveText([lines]);
      await go(other, "#/registros", "Meus registros");
      await expect(texts(other)).toHaveText([lines]);
      await go(other, "#/anotar/livre", "O que aconteceu?");
      await field(other).fill("Rascunho do trinco");
    };
    await other.goto("/");
    if (!signal) await come(other, "lia");
    // A outra aba também abriu com a frase. As duas são de Lia.
    await expect(page.getByRole("link", { name: "Lia, conta" })).toBeVisible(slow);

    await show();
    // Sem sinal, a página abriu com a conta e a outra aba com a frase.
    await leave(page, { asks: true, cutOff: !signal });
    for (const tab of tabs) {
      await expect(title(tab, signal ? "Entrar" : "Abrir sem sinal")).toBeVisible();
      await hides(tab, secrets);
      await tab.goBack();
      await hides(tab, secrets);
    }

    for (const tab of tabs) await tab.goto("/");
    await come(page, "beto");
    for (const tab of tabs) {
      await hides(tab, [...secrets, "Falta enviar"]);
      await tab.goBack();
      await hides(tab, [...secrets, "Falta enviar"]);
    }
    await page.goto("/");
    if (!signal) await unlock(page, "beto");
    await leave(page);

    for (const tab of tabs) await tab.goto("/");
    await come(page, "lia");
    if (!signal) await come(other, "lia");
    await expect(other.getByRole("link", { name: "Lia, conta" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Lia, conta" })).toBeVisible();
    await show();
    await context.clock.fastForward("15:30");
    for (const tab of tabs) {
      await expect(tab.getByText("A tela ficou parada")).toBeVisible();
      await hides(tab, secrets);
      await tab.goBack();
      await hides(tab, secrets);
    }
    expect(await itemsOf(page)).toHaveLength(1);
    expect(farm.notes).toEqual([]);
  });
}

/** Outra aba preparou o aparelho de novo, depois que o navegador apagou a guarda. */
async function replaceVault(page: Page, farm: Farm) {
  await dropItems(page);
  await put(page, "vaults", await newVault("lia", people.lia, farm.device));
}

test("B7 • outra guarda no lugar da que estava aberta: a anotação que sumiu não vira “Recebida”", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  await go(page, "#/registros", "Meus registros");
  const arrivals = await spot(page, "Recebida");
  await replaceVault(page, farm);
  await comeBack(page);
  await isLost(page);
  await expect(texts(page)).toHaveText([lines]);
  expect(await arrivals()).toBe(0);
  expect(sent(farm)).toEqual([]);
});

test("B7 • outra guarda no lugar da que estava aberta: o que se salva depois abre com a frase", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await replaceVault(page, farm);
  // Esta aba ainda não sabe da troca quando a pessoa toca em Salvar.
  await field(page).fill(gate);
  await button(page, "Salvar").click();
  await expect(saved(page).or(page.getByRole("alert"))).toBeVisible();
  if (!(await saved(page).isVisible())) {
    await expect(field(page)).toHaveValue(gate);
    await button(page, "Tentar de novo").click();
    await expect(saved(page)).toBeVisible();
  }
  await page.goto("/");
  await unlock(page, "lia");
  await go(page, "#/registros", "Meus registros");
  await expect(texts(page)).toHaveText([gate]);
  expect(await itemsOf(page)).toHaveLength(1);
});

test("CA4 e B7 • a guarda some no instante de salvar: nada se confirma e o texto fica", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await page.goto("/");
  // Aberto só com a frase, sem a conta.
  await unlock(page, "lia");
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await field(page).fill(gate);
  const cipher = await holdCipher(page, "encrypt");
  await button(page, "Salvar").click();
  await cipher.reached();
  await wipe(page);
  await cipher.release();
  await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
  await expect(field(page)).toHaveValue(gate);
  await expect(field(page)).toBeEditable();
  await expect(saved(page)).toHaveCount(0);
  await expect(ready(page)).toHaveCount(0);
  expect(JSON.parse(await diskOf(page))).toEqual({ vaults: [], items: [] });
});

test("CA4 e B7 • a guarda some logo antes de uma leitura: a tela diz o que se perdeu e não trava", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  // O recado de outra aba e o aviso de que o banco fechou chegam com esta aba ocupada, nesta ordem.
  // A leitura que o recado pede começa com o banco já fechado, e o Chromium nunca responde a ela.
  const reading = page.evaluate(() => {
    const end = performance.now() + 2000;
    new BroadcastChannel("fazenda-diaria:fila").postMessage(null);
    while (performance.now() < end);
  });
  await page.waitForTimeout(500);
  await wipe(page);
  await reading;
  await isLost(page);
  await expect(texts(page)).toHaveText([lines]);
  await write(page, gate);
  await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
  await expect(field(page)).toHaveValue(gate);
  await expect(field(page)).toBeEditable();
  expect(sent(farm)).toEqual([]);
});

test("B7 • a guarda some no meio da troca da frase: a troca não termina, e repetir prepara de novo", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.route("**/api/notes", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await keepOne(page, "lia", farm);
  await farm.signal(true);
  await go(page, "#/conta", "Conta");
  await button(page, "Trocar a frase do aparelho").click();
  await enter(page, "lia");
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible();
  const arrivals = await spot(page, "Recebida");
  await phrase(page).fill(phrases.beto);
  const cipher = await holdCipher(page, "wrapKey");
  await button(page, "Guardar e continuar").click();
  await cipher.reached();
  await wipe(page);
  await cipher.release();
  await expect(
    page.getByText("Este aparelho ainda não está pronto. Confira a conexão e tente de novo."),
  ).toBeVisible(slow);
  await button(page, "Guardar e continuar").click();
  await expect(title(page, "Conta")).toBeVisible(slow);
  await go(page, "#/registros", "Meus registros");
  await isLost(page);
  await expect(texts(page)).toHaveText([lines]);
  await expect(button(page, "Preparar este aparelho")).toHaveCount(0);
  expect(await arrivals()).toBe(0);
});

test("CA6 e B7 • a que sumiu só existe nesta tela: sair e fechar perguntam, o preparo a devolve, e outra pessoa não a vê", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
  await keepOne(page, "lia", farm);
  await wipe(page);
  await isLost(page);

  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();

  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Há um texto que ainda não foi salvoSe você sair, ele será apagado.",
  );
  await expect(button(page, "Sair e apagar o texto")).toBeVisible();
  await page.getByRole("link", { name: "Ver Meus registros" }).click();
  await expect(title(page, "Meus registros")).toBeVisible();
  await expect(texts(page)).toHaveText([lines]);

  await farm.signal(true);
  await button(page, "Preparar este aparelho").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["porteira do pasto 3", "R$ 80"]);
  await enter(page, "lia");
  await phrase(page).fill(phrases.lia);
  await button(page, "Guardar e continuar").click();
  await expect(title(page, "Meus registros")).toBeVisible(slow);
  await expect(lost(page)).toBeVisible();
  await expect(texts(page)).toHaveText([lines]);

  // Na tela de entrar, o texto só volta para quem o escreveu.
  await go(page, "#/conta", "Conta");
  await button(page, "Trocar a frase do aparelho").click();
  await enter(page, "beto");
  await button(page, "Agora não").click();
  await expect(page.getByRole("link", { name: "Beto, conta" })).toBeVisible();
  const nothing = async () => {
    await go(page, "#/registros", "Meus registros");
    await expect(lost(page)).toHaveCount(0);
    await hides(page, ["porteira do pasto 3", "R$ 80", "Recebida"]);
  };
  await nothing();
  await leave(page);
  await enter(page, "lia");
  await expect(page.getByRole("link", { name: "Lia, conta" })).toBeVisible();
  await nothing();
  expect(sent(farm)).toEqual([]);
});

for (const arrives of [true, false])
  test(`CA3 e B7 • a guarda some com o envio no caminho: ${arrives ? "o recibo que chega vale" : "sem resposta, a tela não diz que chegou"}`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
    await keepOne(page, "lia", farm);
    await go(page, "#/registros", "Meus registros");
    const sending = await hold(farm, page, "**/api/notes");
    const left = page.waitForRequest("**/api/notes");
    await farm.signal(true);
    await left;
    const arrivals = await spot(page, "Recebida");
    await wipe(page);
    await isLost(page);
    await expect(texts(page)).toHaveText([lines]);
    expect(await arrivals()).toBe(0);
    if (arrives) {
      sending.arrive();
      await expect(received(page)).toBeVisible();
      await expect(lost(page)).toHaveCount(0);
      await expect(texts(page)).toHaveCount(0);
    } else {
      sending.lose();
      await expect(page.getByText("Enviando…")).toHaveCount(0);
      await comeBack(page);
      await expect(lost(page)).toBeVisible();
      await expect(texts(page)).toHaveText([lines]);
      expect(await arrivals()).toBe(0);
    }
    expect(farm.notes.map(({ text }) => text)).toEqual([lines]);
    expect(sent(farm)).toHaveLength(1);
  });

test("CA4 e B7 • tudo some e o aplicativo demora a voltar ao aparelho: a tela já não diz que está salva", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    const { register } = ServiceWorkerContainer.prototype;
    ServiceWorkerContainer.prototype.register = function (...values) {
      return document.documentElement.dataset.slow
        ? new Promise(() => {})
        : register.apply(this, values);
    };
  });
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  await page.evaluate(() => {
    document.documentElement.dataset.slow = "sim";
  });
  await wipe(page, "indexeddb,service_workers,cache_storage");
  await isLost(page);
  await expect(page.getByText(/^Salva no/)).toHaveCount(0);
  await button(page, "Anotar outra").click();
  await expect(title(page, "O que aconteceu?")).toBeVisible();
  await expect(ready(page)).toBeHidden();
  await field(page).fill(gate);
  await button(page, "Salvar").click();
  await expect(button(page, "Salvando…")).toBeVisible();
  await expect(field(page)).toHaveValue(gate);
  await expect(saved(page)).toHaveCount(0);
});

test("CA8 • sem rede o aplicativo abre em qualquer endereço, e a API nunca vem do aparelho", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  const health = await page.goto("/health");
  expect(await health?.json()).toMatchObject({ api: "up" });
  expect((await page.goto("/endereco/que-nao-existe"))?.status()).toBe(404);
  await farm.signal(false);
  await page.goto("/endereco/que-nao-existe");
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  const outcome = await page.evaluate(async () => {
    const names = await caches.keys();
    const kept = await Promise.all(
      names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)),
    );
    const answer = await fetch("/api/session").then(
      ({ status }) => status,
      () => "sem resposta",
    );
    return { answer, api: kept.flat().filter((url) => url.includes("/api")) };
  });
  expect(outcome).toEqual({ answer: "sem resposta", api: [] });
});
