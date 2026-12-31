import { type BrowserContext, expect, type Page } from "@playwright/test";
import { holdPut, itemsOf, phrases, put, sealFor, test, vaultOf, wipe } from "./device.js";
import { enter, type Farm, hold, noteId, people, reply, sent, simulate, type Who } from "./farm.js";
import {
  account,
  almost,
  button,
  comeBack,
  enterToSend,
  field,
  freeze,
  go,
  hides,
  isLost,
  keepOne,
  leave,
  lines,
  lost,
  outlast,
  parked,
  phrase,
  ready,
  rest,
  rests,
  saved,
  slow,
  texts,
  title,
  turn,
  write,
} from "./screen.js";
import { unlock } from "./server.js";

// A tela de Lia fecha com algo pela metade, com a API simulada: um envio no caminho, ou um texto
// que só existe na memória da aba.
test.describe.configure({ timeout: 90_000 });

type Scene = { page: Page; context: BrowserContext; farm: Farm };

async function comeIn(page: Page, who: Who) {
  await enter(page, who);
  await expect(account(page, who)).toBeVisible();
}

/** Outra aba, com a sessão de Lia, em que Beto entra por cima sem ninguém sair. */
async function comeOver({ context }: Scene) {
  const other = await context.newPage();
  await other.goto("/#/conta");
  await button(other, "Trocar a frase do aparelho")
    .or(button(other, "Criar a frase do aparelho"))
    .click();
  await comeIn(other, "beto");
}

const start = new Date("2026-06-08T17:00:00-03:00");

/**
 * Seis anotações de Lia, com as duas primeiras já no servidor e os recibos no caminho. O relógio
 * fica parado, para o pedido não vencer no meio. Com `late`, faltam 10 segundos para o prazo.
 */
async function sendSix(page: Page, context: BrowserContext, late = false) {
  await freeze(context, start);
  const farm = await simulate(context, [], "lia", { prepared: ["lia", "beto"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  const vault = await vaultOf("lia", people.lia, farm.device);
  for (let order = 1; order <= 6; order += 1) {
    const note = { text: `Segredo de Lia ${order}`, occurredAt: `2026-06-08T1${order}:00:00.000Z` };
    await put(page, "items", await sealFor(vault, phrases.lia, noteId(order), note));
  }
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route("**/api/notes", async (route) => {
    const { status, body } = farm.receive(route.request());
    if (sent(farm).length <= 2) await released;
    await reply(route, status, body);
  });
  if (late) await context.clock.fastForward(almost);
  await farm.signal(true);
  await expect.poll(() => sent(farm).length).toBe(2);
  return { farm, release };
}

type Way = {
  how: string;
  /** Acontece quando o prazo vence. */
  late?: boolean;
  close: (scene: Scene) => Promise<void>;
  /** Como Lia volta. */
  back: (scene: Scene) => Promise<void>;
};

const closings: Way[] = [
  {
    how: "Lia sai e Beto entra",
    async close({ page }) {
      await leave(page, { asks: true });
      await comeIn(page, "beto");
    },
    async back({ page }) {
      await leave(page);
      await comeIn(page, "lia");
    },
  },
  {
    how: "Lia sai por outra aba",
    async close({ page, context }) {
      const other = await context.newPage();
      await other.goto("/");
      await expect(other.getByText("Falta enviar 6 anotações")).toBeVisible();
      await leave(other, { asks: true });
      await expect(title(page, "Entrar")).toBeVisible();
    },
    back: ({ page }) => comeIn(page, "lia"),
  },
  {
    how: "Beto entra por outra aba",
    async close(scene) {
      await comeOver(scene);
      await expect(account(scene.page, "beto")).toBeVisible();
    },
    async back({ page }) {
      await leave(page);
      await comeIn(page, "lia");
    },
  },
  {
    how: "a tela fica parada 15 minutos",
    late: true,
    async close({ page, context }) {
      await context.clock.fastForward(rest);
      await expect(parked(page)).toBeVisible();
    },
    back: ({ page }) => comeIn(page, "lia"),
  },
  {
    how: "o servidor recusa o acesso",
    async close({ page, farm }) {
      // Só se fala em enviar o que está no aparelho. O texto perdido não está guardado nele.
      const waits = (await itemsOf(page)).length;
      farm.who = null;
      await page.evaluate(() => location.assign("#/diario"));
      // Duas já estão no servidor, com o recibo no caminho: a tela não diz que nada foi enviado.
      const then = waits
        ? "O que falta continua guardado neste aparelho."
        : "Seu acesso terminou. Entre de novo para continuar.";
      await expect(page.getByText(then)).toBeVisible();
      await expect(page.getByText("Nada foi enviado")).toHaveCount(0);
      await expect(enterToSend(page)).toHaveCount(waits ? 1 : 0);
    },
    back: ({ page }) => comeIn(page, "lia"),
  },
  {
    how: "a página fica guardada para o botão Voltar",
    async close({ page }) {
      await turn(page, "pagehide");
      await expect(page.getByText("Conferindo o acesso…")).toBeVisible();
    },
    async back({ page }) {
      await turn(page, "pageshow");
      await expect(account(page, "lia")).toBeVisible();
    },
  },
];

/** Os dois recibos chegam agora, e a rodada de envio de antes não continua. */
async function stops({ page, farm }: Scene, release: () => void) {
  const before = await itemsOf(page);
  expect(before.map(({ status }) => status).sort()).toEqual([
    ...Array(2).fill("unconfirmed"),
    ...Array(4).fill("waiting"),
  ]);
  release();
  await rests(page);
  expect(sent(farm)).toHaveLength(2);
  expect(await itemsOf(page)).toEqual(before);
  expect(farm.notes.map(({ author }) => author.alias)).toEqual(["Lia", "Lia"]);
}

/** Com o acesso de Lia confirmado de novo, tudo chega uma vez e em nome dela. */
async function arrives({ page, farm }: Scene) {
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.notes.map(({ text, author }) => `${author.alias}: ${text}`).sort()).toEqual(
    [1, 2, 3, 4, 5, 6].map((order) => `Lia: Segredo de Lia ${order}`),
  );
  await go(page, "#/registros", "Meus registros");
  await expect(page.getByText("6 anotações")).toBeVisible();
}

for (const { how, late, close, back } of closings)
  test(`F01-B9 • com o envio no meio, ${how}: nenhum pedido novo e nenhuma marca nova`, async ({
    page,
    context,
  }) => {
    const { farm, release } = await sendSix(page, context, late);
    const scene = { page, context, farm };
    await close(scene);
    await hides(page, ["Segredo de Lia", "Falta enviar"]);
    await stops(scene, release);
    await hides(page, ["Segredo de Lia", "Falta enviar"]);
    await back(scene);
    await arrives(scene);
  });

test("F01-B9 • com o envio no meio, o prazo do acesso vence sem sinal: a tela segue com Lia, e nada sai até a sessão responder", async ({
  page,
  context,
}) => {
  const { farm, release } = await sendSix(page, context, true);
  const scene = { page, context, farm };
  await context.route("**/api/session", (route) => route.abort());
  await outlast(page);
  // Sem a sessão, o Diário sai do Início e as pendências ficam.
  await expect(page.getByRole("heading", { name: "No seu Diário" })).toHaveCount(0);
  await expect(page.getByText("Falta enviar 6 anotações")).toBeVisible();
  await stops(scene, release);
  await context.unroute("**/api/session");
  await context.route("**/api/session", (route) => route.fallback());
  await comeBack(page);
  await arrives(scene);
});

test("F01-B9 e F01-B19 • a tela fecha entre a marca no disco e o pedido: o texto não sai", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  const mark = await holdPut(page, "items");
  await farm.signal(true);
  await mark.reached();
  await leave(page, { asks: true });
  await expect(title(page, "Entrar")).toBeVisible();
  await mark.release();
  await rests(page);
  expect(sent(farm)).toEqual([]);
  // A marca que já estava sendo gravada pode terminar. Ela só avisa, sem apagar nada.
  expect((await itemsOf(page)).map(({ status }) => status)).toEqual(["unconfirmed"]);
  await comeIn(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.notes.map(({ text, author }) => [author.alias, text])).toEqual([["Lia", lines]]);
});

test("F01-Q5 • o servidor recusa o acesso com 1 anotação por enviar: a entrada diz que ela continua guardada", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  farm.who = null;
  await farm.signal(true);
  await expect(enterToSend(page)).toBeVisible(slow);
  await expect(
    page.getByText("Nada foi enviado. A anotação continua guardada neste aparelho.", {
      exact: true,
    }),
  ).toBeVisible();
  await hides(page, ["porteira do pasto 3", "R$ 80"]);
  expect(farm.notes).toEqual([]);
  // A promessa se cumpre: a mesma pessoa entra, e a anotação chega.
  await comeIn(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.notes.map(({ text, author }) => [author.alias, text])).toEqual([["Lia", lines]]);
});

test("F01-Q5 • o acesso termina com um envio sem confirmação: nenhuma tela diz que nada foi enviado", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await keepOne(page, "lia", farm);
  const receipt = await hold(farm, page, "**/api/notes");
  await farm.signal(true);
  await expect.poll(() => sent(farm).length, slow).toBe(1);
  await farm.signal(false);
  receipt.lose();
  await go(page, "#/registros", "Meus registros");
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  const still = page.getByText("O que falta continua guardado neste aparelho.", { exact: true });
  await button(page, "Enviar agora").click();
  await expect(
    page.getByRole("alert").filter({ hasText: "O sistema não respondeu" }),
  ).toBeVisible();
  await expect(still).toBeVisible();
  await expect(page.getByText("Nada foi enviado")).toHaveCount(0);

  farm.who = null;
  await farm.signal(true);
  await expect(enterToSend(page)).toBeVisible(slow);
  await expect(title(page, "Entrar")).toBeVisible();
  await expect(still).toBeVisible();
  await expect(page.getByText("Nada foi enviado")).toHaveCount(0);
  await hides(page, ["porteira do pasto 3", "R$ 80"]);
  // O servidor já tinha a anotação. A mesma chave não a repete.
  await comeIn(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.notes.map(({ text, author }) => [author.alias, text])).toEqual([["Lia", lines]]);
});

const unsaved = "Comprar um trinco novo.";
const secrets = ["porteira do pasto 3", "R$ 80", "trinco"];

/**
 * Lia salva às 16h35 sem sinal, e o navegador apaga a guarda. A anotação só existe na memória desta
 * aba, junto com um texto que ela ainda não salvou.
 */
async function loseOne(page: Page, context: BrowserContext) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await write(page, lines);
  await expect(saved(page)).toBeVisible();
  await wipe(page);
  await isLost(page);
  await go(page, "#/registros", "Meus registros");
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await field(page).fill(unsaved);
  farm.calls.length = 0;
  return { page, context, farm };
}

/** Os dois textos voltaram, uma vez, com a hora em que Lia salvou. Nada disso saiu da aba. */
async function isBack({ page, farm }: Scene) {
  await go(page, "#/registros", "Meus registros");
  await isLost(page);
  await expect(lost(page)).toHaveCount(1);
  await expect(texts(page)).toHaveText([lines]);
  await expect(page.getByText("8 de junho às 16h35")).toHaveCount(1);
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await expect(field(page)).toHaveValue(unsaved);
  for (const secret of secrets) expect(JSON.stringify(farm.calls)).not.toContain(secret);
  expect(await itemsOf(page)).toEqual([]);
}

/** Nem a anotação que sumiu nem o texto por salvar estão em alguma tela. */
async function isGone(page: Page) {
  await go(page, "#/registros", "Meus registros");
  await expect(lost(page)).toHaveCount(0);
  await hides(page, secrets);
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await expect(field(page)).toHaveValue("");
  await go(page, "#/anotar", "O que vai anotar?");
  await hides(page, [...secrets, "não está mais guardada", "não foi salvo"]);
}

/** Entra de novo no aparelho que perdeu a guarda, sem criar a frase. */
async function comeAgain({ page, farm }: Scene) {
  await farm.signal(true);
  await enter(page, "lia");
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible();
  await button(page, "Agora não").click();
  await expect(account(page, "lia")).toBeVisible();
}

test("F01-B17 • sem sinal e com a tela em uso, o prazo vence: 20 minutos depois Lia entra e o texto perdido está lá", async ({
  page,
  context,
}) => {
  const scene = await loseOne(page, context);
  await context.clock.fastForward(almost);
  await outlast(page);
  await expect(parked(page)).toBeVisible();
  await hides(page, secrets);
  await context.clock.fastForward("20:00");
  await comeAgain(scene);
  await isBack(scene);
});

test("F01-B17 • Lia toca em Preparar este aparelho e entra por outra aba: o texto perdido volta na primeira, e só nela", async ({
  page,
  context,
}) => {
  const scene = await loseOne(page, context);
  await scene.farm.signal(true);
  await button(page, "Preparar este aparelho").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, secrets);
  const other = await context.newPage();
  await other.goto("/#/anotar/livre");
  await button(other, "Preparar este aparelho").click();
  await enter(other, "lia");
  await phrase(other).fill(phrases.lia);
  await button(other, "Guardar e continuar").click();
  await expect(ready(other)).toBeVisible(slow);
  await expect(account(page, "lia")).toBeVisible();
  await isBack(scene);
  await expect(ready(page)).toBeVisible(slow);
  await isGone(other);
});

for (const { how, late, close, back } of closings.slice(3))
  test(`F01-B17 • ${how}: com a tela fechada não há texto, e Lia volta e encontra o que perdeu`, async ({
    page,
    context,
  }) => {
    const scene = await loseOne(page, context);
    await scene.farm.signal(true);
    if (late) await context.clock.fastForward(almost);
    await close(scene);
    await hides(page, secrets);
    if (how.includes("Voltar")) await back(scene);
    else await comeAgain(scene);
    await isBack(scene);
  });

test("F01-B17 • sair por outra aba fecha esta sem apagar: o texto perdido volta quando Lia entra aqui", async ({
  page,
  context,
}) => {
  const scene = await loseOne(page, context);
  await scene.farm.signal(true);
  const other = await context.newPage();
  await other.goto("/");
  await leave(other);
  await expect(page.getByText("Você saiu da conta.")).toBeVisible();
  await hides(page, secrets);
  await comeAgain(scene);
  await isBack(scene);
});

test("F01-B17 • sair nesta aba avisa antes e apaga o texto perdido e o que faltava salvar", async ({
  page,
  context,
}) => {
  const scene = await loseOne(page, context);
  await scene.farm.signal(true);
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Há um texto que ainda não foi salvoSe você sair, ele será apagado.",
  );
  await button(page, "Sair e apagar o texto").click();
  await expect(page.getByText("Você saiu da conta.")).toBeVisible();
  await hides(page, secrets);
  await comeAgain(scene);
  await isGone(page);
});

const takeovers: { how: string; signal: boolean; come: (scene: Scene) => Promise<void> }[] = [
  {
    how: "com a senha, nesta aba",
    signal: true,
    async come({ page, context }) {
      await context.clock.fastForward("15:30");
      await expect(parked(page)).toBeVisible();
      await comeIn(page, "beto");
    },
  },
  {
    how: "com a senha, em outra aba",
    signal: true,
    async come(scene) {
      await comeOver(scene);
      await expect(account(scene.page, "beto")).toBeVisible();
    },
  },
  {
    how: "com a frase, nesta aba",
    signal: false,
    async come({ page, context }) {
      await context.clock.fastForward("15:30");
      await expect(parked(page)).toBeVisible();
      await unlock(page, "beto");
    },
  },
  {
    how: "com a frase, em outra aba",
    signal: false,
    async come({ page, context }) {
      const other = await context.newPage();
      await other.goto("/");
      await unlock(other, "beto");
      await isGone(other);
      await expect(title(page, "Abrir sem sinal")).toBeVisible();
    },
  },
];

for (const { how, signal, come } of takeovers)
  test(`F01-B17 • Beto entra ${how}: nenhum texto de Lia, nem depois que ela volta`, async ({
    page,
    context,
  }) => {
    const scene = await loseOne(page, context);
    const { farm } = scene;
    await put(page, "vaults", await vaultOf("beto", people.beto, farm.device));
    await farm.signal(signal);
    await come(scene);
    await hides(page, secrets);
    const beto = account(page, "beto");
    if (await beto.isVisible()) {
      await isGone(page);
      await leave(page);
    }
    await farm.signal(true);
    // Sem sinal, a sessão de Lia continuava aberta no servidor, e a conferência já a devolve.
    const password = button(page, "Entrar com a senha");
    const lia = account(page, "lia");
    const identifier = page.getByLabel("Identificação");
    await expect(password.or(lia).or(identifier)).toBeVisible();
    if (await password.isVisible()) await password.click();
    if (await identifier.isVisible()) await comeAgain(scene);
    await expect(lia).toBeVisible();
    await isGone(page);
  });
