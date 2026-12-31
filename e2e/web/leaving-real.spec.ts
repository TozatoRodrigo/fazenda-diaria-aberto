import { expect, type Page } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { itemsOf, phrases, test, wipe } from "./device.js";
import { people } from "./farm.js";
import {
  account,
  almost,
  button,
  comeBack,
  field,
  freeze,
  go,
  hides,
  isLost,
  leave,
  lines,
  lost,
  phrase,
  ready,
  rest,
  saved,
  slow,
  spot,
  texts,
  title,
  turn,
  write,
} from "./screen.js";
import { countOf, createPhrase, enter, holdAnswer, open, query, type Who } from "./server.js";

// Lia manda sair e apagar o texto, e a resposta da saída demora, com a API e o banco de verdade. É
// o item 14 de "Como vou conferir na F01", em seguranca/F01-decisao-fila.md.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const unsaved = "Comprar um trinco novo.";
const secrets = ["porteira do pasto 3", "R$ 80", "trinco"];
const promise = "O texto que não foi salvo volta quando a mesma pessoa entrar.";

const notice = (page: Page) => page.locator(".callout");

/** Entra com a senha. Quem não tem a frase neste aparelho deixa para criar depois. */
async function comeIn(page: Page, who: Who) {
  await enter(page, who);
  const later = button(page, "Agora não");
  await expect(later.or(account(page, who))).toBeVisible(slow);
  if (await later.isVisible()) await later.click();
  await expect(account(page, who)).toBeVisible();
}

/**
 * O que só existe na memória da aba de Lia: o texto por salvar, a anotação que sumiu do aparelho ou
 * os dois. O relógio fica parado, para a saída só vencer quando o teste quiser. Com `shared`, Beto
 * também já criou a frase dele neste aparelho.
 */
async function prepare(page: Page, { draft = true, losing = true, shared = false } = {}) {
  const context = page.context();
  await freeze(context, new Date());
  await open(page, shared ? "beto" : "lia");
  if (shared) {
    await leave(page);
    await enter(page, "lia");
    await createPhrase(page, "lia");
  }
  await expect(ready(page)).toBeVisible(slow);
  if (losing) {
    await context.setOffline(true);
    await write(page, lines);
    await expect(saved(page)).toBeVisible();
    await wipe(page);
    // O banco reabre em tentativas com 200 ms entre elas, e o relógio está parado.
    await expect(async () => {
      await context.clock.runFor(200);
      await expect(lost(page)).toBeVisible({ timeout: 500 });
    }).toPass(slow);
    await isLost(page);
    await go(page, "#/registros", "Meus registros");
    await context.setOffline(false);
  }
  if (draft) {
    await go(page, "#/anotar/livre", "O que aconteceu?");
    await field(page).fill(unsaved);
  }
  const before = [await countOf("lia"), await countOf("beto")];
  /** Nenhum texto foi para o servidor nem para o disco. */
  return async () => {
    expect([await countOf("lia"), await countOf("beto")]).toEqual(before);
    expect(await itemsOf(page)).toEqual([]);
  };
}

async function tapLeave(page: Page) {
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
}

async function confirmErase(page: Page) {
  await tapLeave(page);
  await expect(page.getByRole("alert")).toHaveText(
    "Há um texto que ainda não foi salvoSe você sair, ele será apagado.",
  );
  await button(page, "Sair e apagar o texto").click();
}

/** O servidor encerra a sessão, e a resposta fica no caminho. */
async function askToErase(page: Page, ask = confirmErase) {
  const answer = await holdAnswer(page, "/api/session/logout");
  await ask(page);
  expect(await answer.status).toBe(200);
  await expect(button(page, "Saindo…")).toBeVisible();
  return {
    lose: answer.lose,
    /** Chega e dá tempo para a tela reagir. */
    async arrive() {
      const ended = page.waitForEvent("requestfinished", (request) =>
        request.url().endsWith("/api/session/logout"),
      );
      await answer.arrive();
      await ended;
      await page.waitForTimeout(500);
    },
  };
}

/** Abre o Diário, e a busca recebe 401. */
const openDiary = (page: Page) => page.evaluate(() => location.assign("#/diario"));

/** Fecha a tela sem perguntar nada ao servidor. */
const askPhrase = (page: Page) =>
  button(page, "Trocar a frase do aparelho").or(button(page, "Criar a frase do aparelho")).click();

/** Nem o texto por salvar nem a anotação que sumiu estão em alguma tela. */
async function isGone(page: Page) {
  await go(page, "#/registros", "Meus registros");
  await expect(lost(page)).toHaveCount(0);
  await hides(page, secrets);
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await expect(field(page)).toHaveValue("");
  await hides(page, secrets);
}

/** Os dois textos voltaram. */
async function isBack(page: Page) {
  await go(page, "#/registros", "Meus registros");
  await expect(lost(page)).toHaveCount(1);
  await expect(texts(page)).toHaveText([lines]);
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await expect(field(page)).toHaveValue(unsaved);
}

/** A tela fechou como saída confirmada, sem prometer o texto de volta. */
async function isErased(page: Page) {
  await expect(notice(page)).toHaveText("Você saiu da conta.");
  await hides(page, secrets);
}

for (const [what, kinds] of [
  ["o texto por salvar", { losing: false }],
  ["o texto perdido", { draft: false }],
] as const)
  test(`F01-B18 • outro pedido recebe 401 antes da resposta da saída: ${what} se apaga na hora`, async ({
    page,
  }) => {
    const unchanged = await prepare(page, kinds);
    const { arrive } = await askToErase(page);
    await openDiary(page);
    await isErased(page);
    await arrive();
    await isErased(page);
    await comeIn(page, "lia");
    await isGone(page);
    await unchanged();
  });

test("F01-B18 • a resposta da saída nunca chega, e outro pedido recebe 401: os textos se apagam na hora", async ({
  page,
  context,
}) => {
  const unchanged = await prepare(page);
  await askToErase(page);
  await openDiary(page);
  await isErased(page);
  await context.clock.fastForward("00:16");
  await isErased(page);
  await comeIn(page, "lia");
  await isGone(page);
  await unchanged();
});

test("F01-B18 • outra aba recebe o 401 primeiro e fecha esta: os textos se apagam, e a resposta nunca chega", async ({
  page,
  context,
}) => {
  const unchanged = await prepare(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(account(other, "lia")).toBeVisible();
  await askToErase(page);
  await openDiary(other);
  await expect(notice(other)).toHaveText("Seu acesso terminou. Entre de novo para continuar.");
  await isErased(page);
  await context.clock.fastForward("00:16");
  await comeIn(page, "lia");
  await isGone(page);
  await unchanged();
});

test("F01-B18 • a saída não chega ao servidor: depois do aviso, um 401 fecha a tela e os textos voltam", async ({
  page,
}) => {
  const unchanged = await prepare(page);
  await page.route("**/api/session/logout", (route) => route.abort());
  await confirmErase(page);
  await expect(page.getByText("A saída não foi confirmada")).toBeVisible();
  await isBack(page);
  const ended = await query(
    `UPDATE sessions SET revoked_at = now() FROM users u
      WHERE u.id = user_id AND u.identifier = 'lia' AND revoked_at IS NULL RETURNING device_id`,
  );
  expect(ended.length).toBeGreaterThan(0);
  await openDiary(page);
  await expect(notice(page)).toHaveText(
    `Seu acesso terminou. Entre de novo para continuar. ${promise}`,
  );
  await hides(page, secrets);
  await comeIn(page, "lia");
  await isBack(page);
  await unchanged();
});

/** A tela de Lia fecha durante a espera, e a pessoa entra. Devolve as abas em que ela escreve. */
const entries: {
  how: string;
  /** O 401 já confirmou a saída, e nada de Lia ficou. */
  erased?: boolean;
  come: (page: Page, other: Page, who: Who) => Promise<Page[]>;
}[] = [
  {
    how: "entra depois de um 401",
    erased: true,
    async come(page, _, who) {
      await openDiary(page);
      await isErased(page);
      await comeIn(page, who);
      return [page];
    },
  },
  {
    how: "entra depois de a tela fechar sem 401",
    async come(page, _, who) {
      await askPhrase(page);
      await comeIn(page, who);
      return [page];
    },
  },
  {
    how: "entra por outra aba",
    async come(page, other, who) {
      await askPhrase(other);
      await comeIn(other, who);
      await expect(account(page, who)).toBeVisible();
      return [page, other];
    },
  },
];

for (const { how, erased = false, come } of entries)
  for (const who of ["beto", "lia"] as const) {
    const { alias } = people[who].person;
    test(`F01-B18 • ${alias} ${how} e escreve, e só então a resposta da saída chega: a tela e o texto ficam`, async ({
      page,
      context,
    }) => {
      const unchanged = await prepare(page);
      const other = await context.newPage();
      await other.goto("/#/conta");
      await expect(title(other, "Conta")).toBeVisible();
      const { arrive } = await askToErase(page);
      const tabs = await come(page, other, who);
      if (who === "beto" || erased) await isGone(page);
      const text = `Depois da saída, ${alias} escreveu aqui.`;
      const closings = [];
      for (const tab of tabs) {
        await go(tab, "#/anotar/livre", "O que aconteceu?");
        await field(tab).fill(text);
        closings.push(await spot(tab, "Conferindo o acesso…"), await spot(tab, "Identificação"));
      }
      await arrive();
      for (const seen of closings) expect(await seen()).toBe(0);
      for (const tab of tabs) {
        await expect(account(tab, who)).toBeVisible();
        await expect(title(tab, "O que aconteceu?")).toBeVisible();
        await expect(field(tab)).toHaveValue(text);
        if (who === "beto") await hides(tab, secrets);
        await go(tab, "#/registros", "Meus registros");
        // O que era da própria Lia continua com ela: apagar levaria junto o que ela escreveu agora.
        const kept = who === "lia" && !erased && tab === page ? 1 : 0;
        await expect(lost(tab)).toHaveCount(kept);
      }
      await unchanged();
    });
  }

test("F01-B18 • Lia entra por outra aba, e esta não consegue conferir o acesso: a resposta da saída não fecha nada", async ({
  page,
  context,
}) => {
  const unchanged = await prepare(page);
  const other = await context.newPage();
  await other.goto("/#/conta");
  await expect(title(other, "Conta")).toBeVisible();
  const { arrive } = await askToErase(page);
  await page.route("**/api/session", (route) => route.abort());
  const unheard = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/session"),
  );
  await askPhrase(other);
  await comeIn(other, "lia");
  await unheard;
  await arrive();
  await expect(account(other, "lia")).toBeVisible();
  await expect(title(page, "Conta")).toBeVisible();
  await expect(button(page, "Saindo…")).toHaveCount(0);
  await isBack(page);
  await unchanged();
});

/** A tela fechou sem 401 e sem resposta. Enquanto isso, ela não promete nada. */
async function closeWaiting(page: Page) {
  await askPhrase(page);
  await expect(notice(page)).toHaveText(
    "Para criar a frase deste aparelho, entre de novo com sua senha.",
  );
  await hides(page, secrets);
}

test("F01-B18 • a tela fecha sem 401, e a resposta da saída chega antes de alguém entrar: os textos se apagam", async ({
  page,
}) => {
  const unchanged = await prepare(page);
  const { arrive } = await askToErase(page);
  await closeWaiting(page);
  await arrive();
  await isErased(page);
  await comeIn(page, "lia");
  await isGone(page);
  await unchanged();
});

test("F01-B18 • a tela fecha sem 401, e a resposta da saída se perde: a saída não se confirmou, e os textos voltam", async ({
  page,
}) => {
  const unchanged = await prepare(page);
  const { lose } = await askToErase(page);
  await closeWaiting(page);
  await lose();
  await expect(notice(page)).toHaveText(
    `Para criar a frase deste aparelho, entre de novo com sua senha. ${promise}`,
  );
  await comeIn(page, "lia");
  await isBack(page);
  await unchanged();
});

for (const refused of [false, true])
  test(`F01-B18 • o prazo do acesso vence durante a espera, sem sinal, e depois ${refused ? "outro pedido recebe 401" : "a resposta chega"}: o texto se apaga`, async ({
    page,
    context,
  }) => {
    const unchanged = await prepare(page, { losing: false });
    // Faltam 10 segundos para o prazo, e a conferência não tem resposta. A tela segue com Lia.
    await context.clock.fastForward(almost);
    await context.route("**/api/session", (route) => route.abort());
    const { arrive } = await askToErase(page);
    await context.clock.fastForward(rest);
    await expect(button(page, "Sair")).toBeVisible();
    await context.unroute("**/api/session");
    if (refused) await comeBack(page);
    else await arrive();
    await isErased(page);
    await comeIn(page, "lia");
    await isGone(page);
    await unchanged();
  });

/** Com a tela fechada, digita o nome e a frase e manda abrir. */
async function openWithPhrase(page: Page, who: Who) {
  await button(page, "Abrir sem sinal").click();
  await page.getByLabel("Seu nome no aplicativo").fill(people[who].person.alias);
  await phrase(page).fill(phrases[who]);
  await button(page, "Abrir").click();
}

for (const who of ["beto", "lia"] as const) {
  const { alias } = people[who].person;
  test(`F01-B24 • ${alias} abre com a frase e escreve, e só então a resposta da saída chega: a tela e o texto ficam`, async ({
    page,
  }) => {
    const unchanged = await prepare(page, { losing: false, shared: true });
    const { arrive } = await askToErase(page);
    await askPhrase(page);
    await openWithPhrase(page, who);
    await expect(account(page, who)).toBeVisible(slow);
    if (who === "beto") await isGone(page);
    const text = `Depois da saída, ${alias} escreveu aqui.`;
    await go(page, "#/anotar/livre", "O que aconteceu?");
    await field(page).fill(text);
    const seen = await spot(page, "Identificação");
    await arrive();
    expect(await seen()).toBe(0);
    await expect(account(page, who)).toBeVisible();
    await expect(field(page)).toHaveValue(text);
    await hides(page, secrets);
    await unchanged();
  });
}

test("F01-B24 • Lia sai do aplicativo e volta pelo botão Voltar durante a espera: os textos se apagam, e a resposta se perde", async ({
  page,
}) => {
  const unchanged = await prepare(page);
  const { lose } = await askToErase(page);
  await turn(page, "pagehide");
  await turn(page, "pageshow");
  await isErased(page);
  await lose();
  await isErased(page);
  await comeIn(page, "lia");
  await isGone(page);
  await unchanged();
});

test("F01-B23 • a resposta da saída chega durante a conferência da frase de Beto: a tela avisa, e tentar de novo abre", async ({
  page,
  context,
}) => {
  const unchanged = await prepare(page, { losing: false, shared: true });
  const { arrive } = await askToErase(page);
  await askPhrase(page);
  // Outra página segura a vez de conferir a frase até o teste soltar.
  const other = await context.newPage();
  await other.goto("/icon.svg");
  const turnOf = await other.evaluateHandle(
    () =>
      new Promise<{ release: () => void }>((held) => {
        void navigator.locks.request(
          "fazenda-diaria:frase",
          () => new Promise<void>((release) => held({ release })),
        );
      }),
  );
  await openWithPhrase(page, "beto");
  await expect(button(page, "Abrindo…")).toBeVisible();
  await arrive();
  await turnOf.evaluate(({ release }) => release());
  await expect(page.getByRole("alert")).toHaveText(
    "Não foi possível abrir agora. Tente de novo. Nada foi apagado.",
    slow,
  );
  await expect(account(page, "beto")).toHaveCount(0);
  await button(page, "Abrir").click();
  await expect(account(page, "beto")).toBeVisible(slow);
  await isGone(page);
  await unchanged();
});

/** Durante a espera, o campo mostra o que já tinha e não aceita mais nada. */
async function isLocked(page: Page, text: string) {
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await expect(field(page)).not.toBeEditable();
  await field(page).focus();
  await page.keyboard.type("Escrito durante a espera.");
  await expect(field(page)).toHaveValue(text);
}

for (const refused of [false, true])
  test(`F01-B22 • Lia sai sem texto e abre a anotação durante a espera: o campo não aceita nada até ${refused ? "outro pedido receber 401" : "a resposta chegar"}`, async ({
    page,
  }) => {
    const unchanged = await prepare(page, { draft: false, losing: false });
    const { arrive } = await askToErase(page, tapLeave);
    await isLocked(page, "");
    if (refused) await openDiary(page);
    else await arrive();
    await isErased(page);
    await comeIn(page, "lia");
    await go(page, "#/anotar/livre", "O que aconteceu?");
    await expect(field(page)).toBeEditable();
    await expect(field(page)).toHaveValue("");
    await unchanged();
  });

test("F01-B22 • a saída não se confirma: o campo solta, com o texto que já tinha", async ({
  page,
}) => {
  const unchanged = await prepare(page, { losing: false });
  const { lose } = await askToErase(page);
  await isLocked(page, unsaved);
  await lose();
  await expect(field(page)).toBeEditable();
  await field(page).press("Control+End");
  await page.keyboard.type(" E um cadeado.");
  await expect(field(page)).toHaveValue(`${unsaved} E um cadeado.`);
  await unchanged();
});
