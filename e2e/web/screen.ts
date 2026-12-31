import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import { itemsOf } from "./device.js";
import { type Farm, people, sent, type Who } from "./farm.js";

// O que os testes da fila procuram e tocam na tela, com a API de verdade ou a de mentira.

/** Conferir uma frase leva cerca de um segundo de cálculo, e mais com o computador ocupado. */
export const slow = { timeout: 20_000 };
export const lines = "Consertar a porteira do pasto 3\nOrçamento de R$ 80";

export const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
export const field = (page: Page) => page.getByLabel("Sua anotação");
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const saved = (page: Page) => title(page, "Anotação salva");
export const ready = (page: Page) => page.getByText("Pronto para anotar sem sinal");
export const received = (page: Page) => page.getByText("Recebida no Diário");
export const account = (page: Page, who: Who) =>
  page.getByRole("link", { name: `${people[who].person.alias}, conta` });
export const phrase = (page: Page) => page.getByLabel("Frase do aparelho", { exact: true });
/** Os textos das anotações, com as quebras de linha. */
export const texts = (page: Page) => page.locator(".literal");

/** Os dois textos aprovados para a anotação que sumiu do aparelho sem recibo. */
export const lost = (page: Page) =>
  page.getByText("Esta anotação não está mais guardada aqui", { exact: true });
export const unsure = (page: Page) =>
  page.getByText(
    "O navegador apagou o que estava neste aparelho, e não há confirmação de que ela chegou. Confira no Diário antes de anotar de novo.",
    { exact: true },
  );

/** A tela dá um fim à anotação que sumiu do aparelho. Sem recibo, ela não diz que chegou. */
export async function isLost(page: Page) {
  const arrived = page.getByText(/^Recebida/);
  await expect(lost(page).or(arrived).first()).toBeVisible();
  await expect(arrived).toHaveCount(0);
  await expect(lost(page)).toBeVisible();
  await expect(unsure(page)).toBeVisible();
}

/** Há uma guarda que só um aplicativo mais novo abre. A frase não ajudaria. */
export async function asksUpdate(page: Page) {
  await expect(
    page.getByText("Atualize o aplicativo para abrir suas anotações", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Com sinal, feche o aplicativo e abra de novo. O que está guardado aqui continua protegido e não será enviado até lá.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(phrase(page)).toHaveCount(0);
}

/** Tudo o que a página tem, à vista ou não. */
const everything = (page: Page) =>
  page.evaluate(() =>
    [
      document.title,
      location.href,
      document.documentElement.outerHTML,
      ...[...document.querySelectorAll("input, textarea")].map((field) => {
        const { value } = field as HTMLInputElement;
        return value;
      }),
    ].join("\n"),
  );

/** A página não tem nenhum desses textos, nem no título, no endereço ou em um campo. */
export async function hides(page: Page, texts: string[]) {
  const all = await everything(page);
  for (const text of texts) expect(all).not.toContain(text);
}

/** Conta as vezes em que a palavra esteve na tela, mesmo que tenha sumido logo depois. */
export async function spot(page: Page, word: string) {
  const seen = await page.evaluateHandle((word) => {
    const seen = { times: 0 };
    const look = () => {
      if (document.body.textContent.includes(word)) seen.times += 1;
    };
    look();
    const anywhere = { subtree: true, childList: true, characterData: true };
    new MutationObserver(look).observe(document.body, anywhere);
    return seen;
  }, word);
  return () => seen.evaluate(({ times }) => times);
}

const paintOf = (field: Locator) =>
  field.evaluate((element) => {
    const { backgroundColor, borderTopColor } = getComputedStyle(element);
    return { backgroundColor, borderTopColor };
  });
const free = { backgroundColor: "rgb(255, 255, 255)", borderTopColor: "rgb(7, 70, 56)" };

/** O campo não aceita letras e mostra isso: perde o branco e o verde de quem aceita. */
export async function looksLocked(field: Locator) {
  await expect(field).not.toBeEditable();
  const { backgroundColor, borderTopColor } = await paintOf(field);
  expect(backgroundColor).not.toBe(free.backgroundColor);
  expect(borderTopColor).not.toBe(free.borderTopColor);
}

/** O campo aceita letras e se parece com um que aceita. */
export async function looksFree(field: Locator) {
  await expect(field).toBeEditable();
  expect(await paintOf(field)).toEqual(free);
}

/** O servidor recusou o acesso, e ainda falta enviar algo. A entrada não mostra nada do que é. */
export const enterToSend = (page: Page) =>
  page.getByRole("status").getByText("Entre de novo para enviar", { exact: true });

/** A pessoa volta para esta aba. O aplicativo relê o que está no aparelho. */
export const comeBack = (page: Page) =>
  page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });

/** Outra aba avisa que o disco mudou. Esta relê o que está guardado. */
export async function readAgain(page: Page) {
  await page.evaluate(() => new BroadcastChannel("fazenda-diaria:fila").postMessage(null));
  await page.waitForTimeout(300);
}

/** Nenhuma aba está enviando nem espera a vez de enviar. */
export const rests = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { held = [], pending = [] } = await navigator.locks.query();
          return [...held, ...pending].filter(({ name }) => name === "fazenda-diaria:envio").length;
        }),
      slow,
    )
    .toBe(0);

/**
 * Para o relógio em `time`, para nenhum pedido vencer no meio do teste. Ele anda entre um comando e
 * outro, por isso começa um minuto antes.
 */
export async function freeze(context: BrowserContext, time: Date) {
  await context.clock.install({ time: time.getTime() - 60_000 });
  await context.clock.pauseAt(time);
}

/** Quase todo o prazo do acesso, que é de 15 minutos, e o que falta para ele vencer. */
export const almost = "14:50";
export const rest = "00:12";

export const parked = (page: Page) => page.getByText("A tela ficou parada");

/**
 * O que a página recebe quando o navegador a guarda e a devolve. O navegador dos testes não guarda
 * páginas, por isso os avisos são os do teste.
 */
export const turn = (page: Page, type: "pagehide" | "pageshow") =>
  page.evaluate((type) => {
    dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
  }, type);

/** Uma tecla sem resposta do servidor. O prazo vence logo depois, com a tela em uso. */
export async function outlast(page: Page) {
  const unheard = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/session"),
  );
  await page.keyboard.press("Shift");
  await unheard;
  // A tela só sabe que não houve resposta depois de receber a falha.
  await page.waitForTimeout(200);
  await page.context().clock.fastForward(rest);
}

/**
 * Toca no campo em que se vai digitar. Dois toques em menos de meio segundo no mesmo ponto da janela
 * são um toque duplo, mesmo em campos diferentes, e o navegador ignora o que se digita em seguida.
 */
export async function touch(control: Locator) {
  await control.page().waitForTimeout(600);
  await control.tap();
  await expect(control).toBeFocused();
}

/** Vai a outro endereço sem recarregar, como quem toca em um link. */
export async function go(page: Page, hash: string, name: string) {
  await page.evaluate((to) => location.assign(to), hash);
  await expect(title(page, name)).toBeVisible();
}

export async function write(page: Page, text: string) {
  await go(page, "#/anotar", "O que vai anotar?");
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await field(page).fill(text);
  await button(page, "Salvar").click();
}

/**
 * Sai pela Conta. Com anotação esperando, a tela pergunta antes. Quem entrou com a conta e ficou
 * sem sinal não consegue avisar o sistema, e fecha só neste aparelho.
 */
export async function leave(page: Page, { asks = false, cutOff = false } = {}) {
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  if (asks) await button(page, "Sair").click();
  if (cutOff) await button(page, "Fechar neste aparelho").click();
  await expect(page.getByRole("link", { name: /, conta$/ })).toHaveCount(0);
}

/** Abre o aplicativo já preparado, com sinal ou sem, e deixa uma anotação esperando. */
export async function keepOne(page: Page, who: Who, farm: Farm) {
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await write(page, lines);
  await expect(saved(page)).toBeVisible();
  await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
  const [kept, ...others] = await itemsOf(page);
  expect(others).toEqual([]);
  expect(kept).toMatchObject({ person: people[who].person.id, status: "waiting" });
  if (!kept) throw new Error("Falta a anotação no disco.");
  expect(sent(farm)).toEqual([]);
  return kept;
}

/** Tenta uma frase com a tela fechada e devolve o aviso que apareceu. */
export async function attempt(page: Page, alias: string, typed: string) {
  await page.getByLabel("Seu nome no aplicativo").fill(alias);
  await phrase(page).fill(typed);
  await button(page, "Abrir").click();
  await expect(button(page, "Abrir")).toBeVisible(slow);
  return page.getByRole("alert").innerText();
}

/**
 * Gira o celular com uma linha no alto da tela. Deitada, a janela é mais baixa e só o que estava no
 * alto cabe: a linha continua à vista e, em pé de novo, volta ao mesmo lugar.
 */
export async function turnAt(page: Page, row: Locator) {
  const place = () => row.evaluate((row) => Math.round(row.getBoundingClientRect().top));
  await row.evaluate(async (row) => {
    row.scrollIntoView({ block: "start" });
    // A página só sabe que rolou no quadro seguinte.
    for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
  });
  const before = await place();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(place).toBe(before);
}
