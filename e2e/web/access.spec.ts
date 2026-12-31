import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  enter,
  type Farm,
  gate,
  hold,
  listed,
  next,
  note,
  noteId,
  reply,
  simulate,
  type Who,
} from "./farm.js";

// Entrada, saída, prazo e troca de conta com a API simulada.
test.describe.configure({ timeout: 60_000 });

const beto = "Trocamos o trinco da porteira do curral.";
const notes = () => [note(1, "lia", "06-08T16:35", gate), note(2, "beto", "06-07T14:10", beto)];

const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const account = (page: Page, name: string) => page.getByRole("link", { name: `${name}, conta` });
const signIn = (page: Page) => page.getByRole("button", { name: "Entrar" });
const sent = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);

/** Duas abas do mesmo navegador, já com a pessoa dentro. */
async function twoTabs(context: BrowserContext, page: Page, who: Who, paths: [string, string]) {
  const farm = await simulate(context, notes(), who);
  const other = await context.newPage();
  await page.goto(paths[0]);
  await other.goto(paths[1]);
  return { farm, other, tabs: [page, other] };
}

async function start(context: BrowserContext) {
  await context.clock.install({ time: new Date("2026-06-08T17:00:00-03:00") });
}

test("CA2 • a equipe começa em Anotar, com 0 anotações e caminho para escrever", async ({
  page,
  context,
}) => {
  await simulate(context);
  await page.goto("/");
  await enter(page, "lia");
  await expect(title(page, "O que vai anotar?")).toBeFocused();
  await expect(page.getByText("0 anotações")).toBeVisible();
  await expect(page.getByRole("link", { name: "Anotação livre" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText([
    "Anotar",
    "Meus registros",
    "Diário",
  ]);
});

test("CA2 • a gestão começa em Hoje, com acesso a Anotar e Diário", async ({ page, context }) => {
  await simulate(context, notes());
  await page.goto("/");
  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeFocused();
  await expect(page.getByText("2 anotações")).toBeVisible();
  const menu = page.getByRole("navigation").getByRole("link");
  await expect(menu).toHaveText(["Hoje", "Anotar", "Registros", "Diário"]);
  await menu.nth(1).click();
  await expect(title(page, "O que vai anotar?")).toBeFocused();
  await menu.nth(3).click();
  await expect(page.getByRole("link", { name: beto })).toBeVisible();
});

test("CA2 • sem o primeiro acesso, orienta a conexão e a nova tentativa", async ({
  page,
  context,
}) => {
  await simulate(context, [], null, { prepared: [] });
  await next(page, "**/api/session", (route) => route.abort());
  await page.goto("/");
  await expect(title(page, "Conecte para preparar este aparelho")).toBeVisible();
  await next(page, "**/api/session", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(title(page, "O sistema está fora do ar")).toBeFocused();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(title(page, "Entrar")).toBeFocused();
});

test("M2 • campo em branco recebe o foco e nada é enviado", async ({ page, context }) => {
  const farm = await simulate(context);
  await page.goto("/");
  await signIn(page).click();
  const [identifier, password] = [
    page.getByLabel("Identificação"),
    page.getByLabel("Senha", { exact: true }),
  ];
  await expect(identifier).toBeFocused();
  await expect(identifier).toHaveAccessibleDescription("Escreva sua identificação.");
  await identifier.fill("lia");
  await identifier.press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription("Escreva sua senha.");
  await expect(identifier).toHaveValue("lia");
  expect(sent(farm, "POST /api/session")).toEqual([]);
});

test("M2 • cada recusa da entrada é explicada e mantém o que foi digitado", async ({
  page,
  context,
}) => {
  await simulate(context);
  await page.goto("/");
  await page.getByLabel("Identificação").fill("lia");
  await page.getByLabel("Senha", { exact: true }).fill("segredo");
  const lost = "O sistema não respondeu. Confira a conexão e tente de novo.";
  const refusals = [
    [400, "INVALID_INPUT", "Confira os campos e tente de novo."],
    [
      401,
      "UNAUTHENTICATED",
      "Não foi possível entrar. Confira a identificação, a senha e, se for da gestão, o código.",
    ],
    [408, "", lost],
    [429, "RATE_LIMITED", "Muitas tentativas. Espere 15 minutos e tente de novo."],
    [503, "UNAVAILABLE", "O sistema não está disponível agora. Espere um pouco e tente de novo."],
  ] as const;
  for (const [status, code, message] of refusals) {
    await next(page, "**/api/session", (route) => reply(route, status, { code }));
    await signIn(page).click();
    await expect(page.getByRole("alert")).toHaveText(message);
  }
  await next(page, "**/api/session", (route) => route.abort());
  await signIn(page).click();
  await expect(page.getByRole("alert")).toHaveText(lost);
  await expect(page.getByLabel("Identificação")).toHaveValue("lia");
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue("segredo");
  await signIn(page).click();
  await expect(account(page, "Lia")).toBeVisible();
});

test("M2 • toques repetidos em Entrar fazem um só pedido", async ({ page, context }) => {
  const farm = await simulate(context);
  await page.goto("/");
  // Só depois da pergunta que a abertura faz no mesmo endereço, senão ela é que ficaria presa.
  await expect(signIn(page)).toBeVisible();
  const answer = await hold(farm, page, "**/api/session");
  await page.getByLabel("Identificação").fill("lia");
  await page.getByLabel("Senha", { exact: true }).fill("segredo");
  await signIn(page).dblclick();
  await page.getByLabel("Senha", { exact: true }).press("Enter");
  await expect(page.getByRole("status")).toHaveText("Entrando…");
  answer.arrive();
  await expect(account(page, "Lia")).toBeVisible();
  expect(sent(farm, "POST /api/session")).toHaveLength(1);
});

test("CA7 • sem o segundo fator a gestão não entra, e o código vale com espaço no meio", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, notes());
  await page.goto("/");
  await page.getByLabel("Identificação").fill("gestao");
  await page.getByLabel("Senha", { exact: true }).fill("segredo");
  await signIn(page).click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível entrar.");
  await expect(page.getByText(gate)).toHaveCount(0);
  await page.getByLabel("Código da gestão").fill("123 456");
  await signIn(page).click();
  await expect(title(page, "Hoje")).toBeVisible();
  const bodies = sent(farm, "POST /api/session").map(({ body }) => JSON.parse(body ?? ""));
  expect(bodies).toEqual([
    { identifier: "gestao", password: "segredo" },
    { identifier: "gestao", password: "segredo", secondFactor: "123456" },
  ]);
});

test("CA7 • sair fecha as duas abas, e Voltar não mostra nada", async ({ page, context }) => {
  const { farm, tabs } = await twoTabs(context, page, "lia", ["/#/diario", "/#/diario"]);
  for (const tab of tabs) await expect(tab.getByText(gate)).toBeVisible();
  await account(page, "Lia").click();
  await page.getByRole("button", { name: "Sair" }).click();
  for (const tab of tabs) await expect(tab.getByText("Você saiu da conta.")).toBeVisible();
  await page.goBack();
  for (const tab of tabs) {
    await expect(signIn(tab)).toBeVisible();
    await expect(tab.getByText(gate)).toHaveCount(0);
  }
  // Combinado da arquitetura: a saída vai sem corpo e sem Content-Type.
  expect(sent(farm, "POST /api/session/logout")).toEqual([
    {
      who: "lia",
      path: "POST /api/session/logout",
      type: undefined,
      key: undefined,
      body: null,
    },
  ]);
});

test("CA7 • acesso revogado fecha as duas abas no primeiro pedido", async ({ page, context }) => {
  const { farm, tabs } = await twoTabs(context, page, "lia", ["/#/diario", "/#/diario"]);
  for (const tab of tabs) await expect(tab.getByText(gate)).toBeVisible();
  // Com um pedido da abertura ainda a caminho, seria ele a descobrir que o acesso acabou.
  await listed(page, farm, tabs.length);
  farm.who = null;
  await page.getByRole("button", { name: "Atualizar" }).click();
  for (const tab of tabs) {
    await expect(tab.getByText("Seu acesso terminou. Entre de novo")).toBeVisible();
    await expect(tab.getByText(gate)).toHaveCount(0);
  }
});

test("CA7 e CA11 • sem uso por 15 minutos, as duas abas fecham sem pedir nada", async ({
  page,
  context,
}) => {
  await start(context);
  const { farm, tabs } = await twoTabs(context, page, "lia", ["/#/diario", "/#/diario"]);
  for (const tab of tabs) await expect(tab.getByText(gate)).toBeVisible();
  await listed(page, farm, tabs.length);
  const before = farm.calls.length;
  await context.clock.fastForward("14:00");
  for (const tab of tabs) await expect(tab.getByText(gate)).toBeVisible();
  await context.clock.fastForward("01:00");
  for (const tab of tabs) {
    await expect(tab.getByText("A tela ficou parada e foi fechada")).toBeVisible();
    await expect(tab.getByText(gate)).toHaveCount(0);
  }
  expect(farm.calls).toHaveLength(before);
});

test("CA11 • escrever mantém as duas abas, com uma renovação a cada 5 minutos no máximo", async ({
  page,
  context,
}) => {
  await start(context);
  const { farm, other, tabs } = await twoTabs(context, page, "lia", [
    "/#/anotar/livre",
    "/#/diario",
  ]);
  await expect(other.getByText(gate)).toBeVisible();
  for (let minute = 1; minute <= 20; minute += 1) {
    await context.clock.fastForward("01:00");
    const renewed = minute % 5 === 0 && page.waitForResponse("**/api/session");
    await page.getByLabel("Sua anotação").press("a");
    // A resposta precisa chegar antes de o relógio andar de novo.
    if (renewed) await (await renewed).finished();
  }
  // Uma consulta por aba na abertura e quatro renovações em 20 minutos.
  expect(sent(farm, "GET /api/session")).toHaveLength(2 + 4);
  await expect(page.getByLabel("Sua anotação")).toHaveValue("a".repeat(20));
  await expect(other.getByText(gate)).toBeVisible();
  await context.clock.fastForward("15:00");
  for (const tab of tabs) await expect(signIn(tab)).toBeVisible();
});

test("M3 • o texto não salvo some no bloqueio e só volta para a mesma pessoa", async ({
  page,
  context,
}) => {
  await start(context);
  await simulate(context, [], "lia");
  await page.goto("/#/anotar/livre");
  const field = page.getByLabel("Sua anotação");
  await field.fill(gate);
  await context.clock.fastForward("15:00");
  await expect(page.getByText("volta quando a mesma pessoa entrar")).toBeVisible();
  expect(await page.content()).not.toContain(gate);
  await enter(page, "lia");
  await expect(field).toHaveValue(gate);
  await context.clock.fastForward("15:00");
  await enter(page, "beto");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await page.getByRole("link", { name: "Anotação livre Escreva com suas palavras" }).click();
  await expect(field).toHaveValue("");
});

test("CA11 • a resposta atrasada de Lia não aparece depois que Beto entra", async ({
  page,
  context,
}) => {
  const { farm, other, tabs } = await twoTabs(context, page, "lia", [`/#/diario`, "/"]);
  await page.getByRole("link", { name: gate }).click();
  await expect(page.getByText("Recebida no Diário")).toBeVisible();
  await expect(other.getByText(gate)).toBeVisible();
  const late = await hold(farm, other, "**/api/notes/search");
  const asked = other.waitForRequest("**/api/notes/search");
  await other.getByRole("link", { name: "Diário", exact: true }).click();
  const request = await asked;

  await account(page, "Lia").click();
  await page.getByRole("button", { name: "Sair" }).click();
  await enter(page, "beto");
  for (const tab of tabs) await expect(account(tab, "Beto")).toBeVisible();
  late.arrive();
  await (await request.response())?.finished();

  for (const tab of tabs) {
    await expect(tab.getByText(beto)).toBeVisible();
    await expect(tab.getByText(gate)).toHaveCount(0);
  }
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(noteId(1)));
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  await other.goBack();
  for (const tab of tabs) await expect(tab.getByText(gate)).toHaveCount(0);
});

test("CA11 • a recusa atrasada de Lia não fecha a tela de Beto", async ({ page, context }) => {
  const { other, tabs } = await twoTabs(context, page, "lia", ["/#/conta", "/"]);
  let refuse = () => {};
  const late = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  await next(other, "**/api/notes/search", async (route) => {
    await late;
    await reply(route, 401, { code: "UNAUTHENTICATED" });
  });
  const asked = other.waitForRequest("**/api/notes/search");
  await other.getByRole("link", { name: "Diário", exact: true }).click();
  const request = await asked;

  await page.getByRole("button", { name: "Sair" }).click();
  await enter(page, "beto");
  await expect(other.getByText(beto)).toBeVisible();
  refuse();
  await (await request.response())?.finished();

  await other.getByRole("link", { name: "Diário", exact: true }).click();
  await other.getByRole("button", { name: "Atualizar" }).click();
  await expect(other.getByText(beto)).toBeVisible();
  for (const tab of tabs) await expect(account(tab, "Beto")).toBeVisible();
});

// O Playwright desliga a guarda de páginas do navegador. O teste dá os dois avisos no lugar dele.
test("CA11 • a página guardada para o botão Voltar fica vazia e volta com quem entrou", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, notes(), "lia");
  const event = (name: string) =>
    page.evaluate((type) => {
      dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
    }, name);
  await page.goto("/#/diario");
  await expect(page.getByText(gate)).toBeVisible();
  await event("pagehide");
  await expect(page.getByText(gate)).toHaveCount(0);
  farm.who = "beto";
  farm.session += 1;
  await event("pageshow");
  await expect(page.getByText(beto)).toBeVisible();
  await expect(page.getByText(gate)).toHaveCount(0);
});

test("M2 • saída sem confirmação mantém a conta aberta e pode ser repetida", async ({
  page,
  context,
}) => {
  await simulate(context, notes(), "lia");
  await page.goto("/#/conta");
  await next(page, "**/api/session/logout", (route) => route.abort());
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("alert")).toContainText("A saída não foi confirmada");
  await expect(account(page, "Lia")).toBeVisible();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Você saiu da conta.")).toBeVisible();
});

test("M3 • sair com texto por salvar pergunta antes de apagar", async ({ page, context }) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/#/anotar/livre");
  const field = page.getByLabel("Sua anotação");
  await field.fill(gate);
  await account(page, "Lia").click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("alert")).toContainText("Há um texto que ainda não foi salvo");
  await expect(page.getByRole("link", { name: "Voltar ao texto" })).toBeFocused();
  expect(sent(farm, "POST /api/session/logout")).toEqual([]);
  await page.getByRole("link", { name: "Voltar ao texto" }).click();
  await expect(field).toHaveValue(gate);
  await account(page, "Lia").click();
  await page.getByRole("button", { name: "Sair" }).click();
  await page.getByRole("button", { name: "Sair e apagar o texto" }).click();
  await expect(page.getByText("Você saiu da conta.")).toHaveText("Você saiu da conta.");
  await enter(page, "lia");
  await page.getByRole("link", { name: "Anotação livre Escreva com suas palavras" }).click();
  await expect(field).toHaveValue("");
});

test("CA9 • código de sessão antigo é trocado, e a anotação chega uma vez", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/#/anotar/livre");
  await page.getByLabel("Sua anotação").fill(gate);
  // O código muda depois da conferência do acesso e antes de o servidor atender o envio.
  await next(page, "**/api/notes", async (route) => {
    farm.session += 1;
    const { status, body } = farm.receive(route.request());
    expect(status).toBe(403);
    await reply(route, status, body);
  });
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(title(page, "Anotação salva")).toBeFocused();
  await expect(page.getByText("Recebida no Diário")).toBeVisible();
  const [first, second, ...others] = sent(farm, "POST /api/notes");
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(farm.notes).toHaveLength(1);
});
