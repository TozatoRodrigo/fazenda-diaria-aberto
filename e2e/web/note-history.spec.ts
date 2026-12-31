import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { enter, type Farm, hold, next, note, noteId, reply, simulate, type Who } from "./farm.js";
import { button, go, hides, leave, ready, received, saved, slow, write } from "./screen.js";

// Histórico, correção e retirada com a API simulada: o que a tela pede, mostra, guarda e apaga.
// Quem pode e o que fica gravado são regras da API, provadas lá.
test.describe.configure({ timeout: 60_000 });

const blue = "Consertar a porteira azul do pasto 3";
const green = "Consertar a porteira verde do pasto 3";
const white = "Consertar a porteira branca do pasto 3";
const latch = "Trocamos o trinco do curral.";
/** O texto que se retira e o que a primeira correção deixou no lugar. */
const secret = "Deixei a receita da vizinha na caixa do curral.";
const shorter = "Deixei um papel da vizinha no curral.";

const mine = `#/diario/${noteId(1)}`;
const unavailable = "Esta anotação não está disponível";
const changed = "Esta anotação mudou";
const uncorrected = "Não houve correção. Este é o texto original.";
const searches = "**/api/notes/search";
const reading = `**/api/notes/${noteId(1)}`;
const wide = { width: 1280, height: 900 };

const box = (page: Page) => page.getByLabel("Texto", { exact: true });
const reason = (page: Page) => page.getByLabel("Motivo", { exact: true });
const whole = (page: Page) => page.locator(".whole");
const items = (page: Page) => page.locator(".history li");
const versions = (page: Page) => page.locator(".note-versions > li");
/** A versão relida depois de um conflito. */
const current = (page: Page) => page.locator(".note-care .callout");
const alert = (page: Page) => page.getByRole("alert");
/** A contagem da lista. Com a nota aberta há outro anúncio, que é o da leitura. */
const count = (page: Page) => page.getByRole("main").getByRole("status").first();
const says = (page: Page, text: string) => page.getByText(text, { exact: true });
const back = (page: Page) => page.getByRole("link", { name: "Voltar ao Diário" }).click();

type Change = { task: string; key: string | undefined; body: Record<string, unknown> };
/** As correções e retiradas que esta aba pediu, mesmo as que não chegaram ao servidor. */
function changesOf(page: Page) {
  const asked: Change[] = [];
  page.on("request", (request) => {
    const task = /\/(corrections|restrict)$/.exec(request.url())?.[1];
    const key = request.headers()["idempotency-key"];
    if (task) asked.push({ task, key, body: request.postDataJSON() });
  });
  return asked;
}

type Start = { who?: Who; hash?: string; text?: string; before?: (farm: Farm) => void };
/** Lia escreveu uma anotação às 16h35 e Beto outra na véspera. São 17h10 de 8 de junho. */
async function start(
  context: BrowserContext,
  page: Page,
  { who = "gestao", hash = mine, text = blue, before }: Start = {},
) {
  await context.clock.install({ time: new Date("2026-06-08T17:10:00-03:00") });
  const notes = [note(1, "lia", "06-08T16:35", text), note(2, "beto", "06-07T14:10", latch)];
  const farm = await simulate(context, notes, who);
  before?.(farm);
  const asked = changesOf(page);
  await page.goto(`/${hash}`);
  return { farm, asked };
}

/** Vai a outro endereço sem recarregar, sem esperar um título. */
const to = (page: Page, hash: string) => page.evaluate((hash) => location.assign(hash), hash);

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });

async function search(page: Page, word: string) {
  await page.getByLabel("Buscar por palavra", { exact: true }).fill(word);
  await button(page, "Buscar").click();
}

async function fillEdit(page: Page, text: string, why = "Texto incorreto") {
  await button(page, "Corrigir anotação").click();
  await box(page).fill(text);
  await reason(page).selectOption({ label: why });
}

const first = "Versão 1 · original8 de junho, 16h42Escrita por Lia";
const second = "Versão 2 · atual8 de junho, 17h10Corrigida por GestãoMotivo: texto incorreto";

test("F03-CA1 • corrigir porteira azul para verde guarda as duas versões, e a busca segue o texto novo", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page, { hash: "#/diario" });
  await search(page, "azul");
  await expect(count(page)).toHaveText("1 resultado");
  await items(page).getByRole("link").click();
  await button(page, "Corrigir anotação").click();
  await expect(page.getByRole("heading", { name: "Corrigir a anotação" })).toBeFocused();
  await expect(box(page)).toHaveValue(blue);
  // Privacidade não é motivo de correção, e a tela diz o que fazer.
  await expect(reason(page).locator("option")).toHaveText([
    "Escolha",
    "Texto incorreto",
    "Faltava informação",
    "Data incorreta",
    "Quantidade incorreta",
    "Unidade incorreta",
    "Valor incorreto",
    "Destino incorreto",
    "Anotação repetida",
    "Conta que não bate",
    "Outro motivo",
  ]);
  await expect(
    page.getByText("Para proteger a privacidade de alguém, cancele e retire"),
  ).toBeVisible();
  await box(page).fill(green);
  await reason(page).selectOption({ label: "Texto incorreto" });
  await button(page, "Salvar correção").dblclick();

  await expect(says(page, "Correção salva")).toBeFocused();
  await expect(whole(page)).toHaveText(green);
  await expect(page.getByRole("article").getByText("Lia · 8 de junho")).toBeVisible();
  expect(asked).toEqual([
    {
      task: "corrections",
      key: expect.stringMatching(/\S{16,}/),
      body: { expectedVersion: 1, text: green, reason: "wrong_text" },
    },
  ]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveText([`${second}${green}`, `${first}${blue}`]);
  await expect(says(page, uncorrected)).toHaveCount(0);

  await back(page);
  await expect(count(page)).toHaveText("0 resultados");
  await expect(items(page)).toHaveCount(0);
  await search(page, "verde");
  await expect(count(page)).toHaveText("1 resultado");
  await expect(items(page)).toContainText(green);
  await expect(items(page)).toContainText("Lia16h35");
});

test("F03-CA1 • sem busca, a lista que já estava na tela mostra o texto novo", async ({
  page,
  context,
}) => {
  await page.setViewportSize(wide);
  const { farm } = await start(context, page);
  await expect(items(page).first()).toContainText(blue);
  await fillEdit(page, green);
  // A lista que já vinha a caminho traz o texto de antes. Ela não vale mais.
  const late = await hold(farm, page, searches);
  await button(page, "Atualizar").click();
  await expect(count(page)).toHaveText("Buscando…");
  await button(page, "Salvar correção").click();
  await expect(says(page, "Correção salva")).toBeVisible();
  await expect(items(page).first()).toContainText(green);
  late.arrive();
  await expect(count(page)).toHaveText("2 anotações");
  await expect(items(page).first()).toContainText(green);
  await hides(page, [blue]);
});

test("F03-CA1 e CA5 • a autora lê o histórico, e a equipe não vê corrigir nem retirar", async ({
  page,
  context,
}) => {
  await start(context, page, {
    who: "lia",
    before: (farm) => farm.revisions.correct(noteId(1), green),
  });
  await expect(whole(page)).toHaveText(green);
  await expect(page.getByText("A gestão corrigiu esta anotação.")).toBeVisible();
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveText([`${second}${green}`, `${first}${blue}`]);
  await expect(page.getByRole("button", { name: /corrigir|retirar|restringir/i })).toHaveCount(0);
});

test("F03-CA1 • um histórico comprido vem em partes, e o foco segue na versão que chegou", async ({
  page,
  context,
}) => {
  await start(context, page, {
    before: (farm) => {
      for (let turn = 2; turn <= 23; turn += 1)
        farm.revisions.correct(noteId(1), `Volta ${turn} da porteira.`);
    },
  });
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveCount(20);
  await expect(versions(page).last()).toContainText("Versão 4");
  await next(page, "**/history", (route) => route.abort());
  await button(page, "Mostrar mais").click();
  await expect(alert(page)).toContainText("Não foi possível mostrar mais");
  await expect(versions(page)).toHaveCount(20);
  await button(page, "Tentar de novo").click();
  await expect(versions(page)).toHaveCount(23);
  await expect(versions(page).nth(20)).toBeFocused();
  await expect(versions(page).last()).toHaveText(`${first}${blue}`);
  await expect(button(page, "Mostrar mais")).toHaveCount(0);
});

test("F03-CA2 • a segunda aba recebe o conflito, relê e só então corrige de novo", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  const other = await context.newPage();
  const later = changesOf(other);
  await other.goto(`/${mine}`);
  await fillEdit(other, white, "Faltava informação");
  await fillEdit(page, green);
  await button(page, "Salvar correção").dblclick();
  await expect(says(page, "Correção salva")).toBeVisible();
  expect(asked).toHaveLength(1);

  await tapTwice(other, "Salvar correção");
  await expect(says(other, changed)).toBeVisible();
  await expect(other.getByText("Alguém corrigiu depois que você abriu.")).toBeVisible();
  await expect(box(other)).toHaveValue(white);
  await expect(reason(other)).toHaveValue("missing_data");
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);

  // Reler também pode falhar. O que a pessoa digitou continua.
  await next(other, reading, (route) => route.abort());
  await button(other, "Ler a versão atual").click();
  await expect(other.getByText("Não foi possível ler agora.")).toBeVisible();
  await expect(box(other)).toHaveValue(white);
  await button(other, "Ler a versão atual").click();
  await expect(says(other, "Como está agora")).toBeFocused();
  await expect(current(other)).toContainText(green);
  await expect(says(other, changed)).toHaveCount(0);
  await expect(box(other)).toHaveValue(white);
  await expect(reason(other)).toHaveValue("missing_data");
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);

  await button(other, "Salvar correção").click();
  await expect(says(other, "Correção salva")).toBeVisible();
  await expect(whole(other)).toHaveText(white);
  expect(later.map(({ body }) => body.expectedVersion)).toEqual([1, 2]);
  expect(later[0]?.key).not.toBe(later[1]?.key);
  expect(farm.revisions.versions(noteId(1)).map(({ text }) => text)).toEqual([white, green, blue]);

  // A primeira aba abre o histórico e passa a mostrar o texto de agora.
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveCount(3);
  await expect(whole(page)).toHaveText(white);
  await expect(items(page).first()).toContainText(white);
});

test("F03-CA2 • Atualizar no meio da correção mostra a versão nova e guarda o que foi digitado", async ({
  page,
  context,
}) => {
  await page.setViewportSize(wide);
  const { farm, asked } = await start(context, page);
  await fillEdit(page, white);
  farm.revisions.correct(noteId(1), green);
  await button(page, "Atualizar").click();
  await expect(says(page, changed)).toBeVisible();
  await expect(whole(page)).toHaveText(green);
  await expect(items(page).first()).toContainText(green);
  await expect(box(page)).toHaveValue(white);
  expect(asked).toEqual([]);
  await button(page, "Ler a versão atual").click();
  await expect(current(page)).toContainText(green);

  // Outra correção chega antes. Desta vez a pessoa relê pelo Atualizar.
  farm.revisions.correct(noteId(1), latch);
  await button(page, "Salvar correção").click();
  await expect(says(page, changed)).toBeVisible();
  await button(page, "Atualizar").click();
  await expect(current(page)).toContainText(latch);
  await expect(says(page, changed)).toHaveCount(0);
  await expect(box(page)).toHaveValue(white);
  await button(page, "Salvar correção").click();
  await expect(says(page, "Correção salva")).toBeVisible();
  expect(asked.map(({ body }) => body.expectedVersion)).toEqual([2, 3]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(4);
});

test("F03-CA2 • sem texto, comprido demais ou sem motivo, nada é enviado", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await button(page, "Corrigir anotação").click();
  await box(page).fill("  \n ");
  await button(page, "Salvar correção").click();
  await expect(box(page)).toHaveAttribute("aria-invalid", "true");
  await expect(box(page)).toBeFocused();
  await expect(says(page, "Escreva o que aconteceu.")).toBeVisible();
  await expect(says(page, "Escolha o motivo da correção.")).toBeVisible();
  await box(page).fill("a".repeat(8001));
  await reason(page).selectOption({ label: "Outro motivo" });
  await button(page, "Salvar correção").click();
  await expect(box(page)).toBeFocused();
  await expect(page.getByText("Passou 1 caractere do limite.")).toBeVisible();
  await box(page).fill(green);
  await reason(page).selectOption({ label: "Escolha" });
  await button(page, "Salvar correção").click();
  await expect(reason(page)).toBeFocused();
  await expect(reason(page)).toHaveAttribute("aria-invalid", "true");
  await expect(box(page)).toHaveAttribute("aria-invalid", "false");
  expect(asked).toEqual([]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(1);
  // Cancelar descarta o que foi digitado e devolve o foco ao botão que abriu.
  await button(page, "Cancelar").click();
  await expect(button(page, "Corrigir anotação")).toBeFocused();
  await expect(whole(page)).toHaveText(blue);
  await button(page, "Corrigir anotação").click();
  await expect(box(page)).toHaveValue(blue);
});

test("F03-CA2 • texto igual ao atual não é enviado, e a tela diz que nada mudou", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await button(page, "Corrigir anotação").click();
  await reason(page).selectOption({ label: "Texto incorreto" });
  await button(page, "Salvar correção").click();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveAttribute("aria-invalid", "true");
  await expect(box(page)).toHaveAccessibleDescription(/Nada mudou no texto\./);
  await expect(box(page)).toHaveValue(blue);
  await expect(reason(page)).toHaveAttribute("aria-invalid", "false");
  expect(asked).toEqual([]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(1);
  // Mudar o texto tira o aviso, e a correção sai uma vez.
  await box(page).fill(green);
  await expect(page.getByText("Nada mudou no texto.")).toHaveCount(0);
  await button(page, "Salvar correção").click();
  await expect(says(page, "Correção salva")).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
});

test("F03-CA2 • quem volta ao texto antigo depois de uma resposta perdida vê o que já tinha chegado", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await fillEdit(page, green);
  const lost = await hold(farm, page, "**/corrections");
  await button(page, "Salvar correção").click();
  lost.lose();
  await expect(alert(page)).toContainText("A correção não foi salva");
  await box(page).fill(blue);
  await button(page, "Tentar de novo").click();
  await expect(says(page, changed)).toBeVisible();
  await expect(page.getByText("Nada mudou no texto.")).toHaveCount(0);
  await expect(box(page)).toHaveValue(blue);
  expect(asked).toHaveLength(1);
  await button(page, "Ler a versão atual").click();
  await expect(current(page)).toContainText(green);
  // Agora o texto antigo é uma mudança de verdade.
  await button(page, "Salvar correção").click();
  await expect(whole(page)).toHaveText(blue);
  expect(asked.map(({ body }) => body.expectedVersion)).toEqual([1, 2]);
  expect(farm.revisions.versions(noteId(1)).map(({ text }) => text)).toEqual([blue, green, blue]);
});

test("F03-CA2 • clique duplo e resposta perdida repetem a mesma chave e gravam uma versão só", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await fillEdit(page, green);
  const lost = await hold(farm, page, "**/corrections");
  await tapTwice(page, "Salvar correção");
  await expect(button(page, "Salvando…")).toBeVisible();
  // O que já foi enviado não muda no caminho.
  await box(page).press("5");
  await expect(box(page)).toHaveValue(green);
  await expect(reason(page)).toBeDisabled();
  lost.lose();
  await expect(alert(page)).toContainText("A correção não foi salva");
  await expect(box(page)).toHaveValue(green);
  await expect(whole(page)).toHaveText(blue);
  await tapTwice(page, "Tentar de novo");
  await expect(says(page, "Correção salva")).toBeVisible();
  await expect(whole(page)).toHaveText(green);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toEqual(asked[0]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
});

test("F03-CA2 • quem cancela ou muda o texto depois de uma resposta perdida vê o que já tinha chegado", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await fillEdit(page, green);
  const lost = await hold(farm, page, "**/corrections");
  await button(page, "Salvar correção").click();
  lost.lose();
  await expect(alert(page)).toContainText("A correção não foi salva");
  await button(page, "Cancelar").click();
  await expect(whole(page)).toHaveText(green);
  await expect(button(page, "Corrigir anotação")).toBeFocused();

  await fillEdit(page, white);
  const again = await hold(farm, page, "**/corrections");
  await button(page, "Salvar correção").click();
  again.lose();
  await expect(alert(page)).toContainText("A correção não foi salva");
  await box(page).fill(latch);
  await button(page, "Tentar de novo").click();
  await expect(says(page, changed)).toBeVisible();
  await expect(page.getByText("A correção que você enviou antes já tinha chegado.")).toBeVisible();
  await expect(box(page)).toHaveValue(latch);
  await button(page, "Ler a versão atual").click();
  await expect(current(page)).toContainText(white);
  await button(page, "Salvar correção").click();
  await expect(whole(page)).toHaveText(latch);
  const [, two, three, four, ...others] = asked;
  expect(others).toEqual([]);
  expect(three?.key).toBe(two?.key);
  expect(four?.key).not.toBe(two?.key);
  expect(farm.revisions.versions(noteId(1)).map(({ text }) => text)).toEqual([
    latch,
    white,
    green,
    blue,
  ]);
});

test("F03-CA3 • sem correção, o histórico só é pedido ao abrir, mostra o original e diz isso", async ({
  page,
  context,
}) => {
  const { farm } = await start(context, page, { who: "lia" });
  await expect(whole(page)).toHaveText(blue);
  await expect(page.getByText("A gestão corrigiu esta anotação.")).toHaveCount(0);
  const asked = () => farm.calls.filter(({ path }) => path.endsWith("/history")).length;
  expect(asked()).toBe(0);
  const slowly = await hold(farm, page, "**/history");
  await button(page, "Ver histórico").click();
  await expect(says(page, "Buscando o histórico…")).toBeVisible();
  await expect(says(page, uncorrected)).toHaveCount(0);
  slowly.arrive();
  await expect(says(page, uncorrected)).toBeVisible();
  await expect(versions(page)).toHaveText([`${first}${blue}`]);
  await button(page, "Fechar histórico").click();
  await expect(versions(page)).toHaveCount(0);
  await expect(button(page, "Ver histórico")).toBeFocused();
});

test("F03-CA3 • histórico que não abriu nunca parece anotação sem correção", async ({
  page,
  context,
}) => {
  await start(context, page);
  const history = [{ version: 1, text: blue }];
  const failures: ((route: Route) => Promise<void>)[] = [
    (route) => reply(route, 503, { code: "UNAVAILABLE" }),
    (route) => route.abort(),
    // Respostas fora do contrato: sem autor e data, e a de outra anotação.
    (route) =>
      reply(route, 200, { note: note(1, "lia", "06-08T16:35", blue), history, nextCursor: null }),
    (route) =>
      reply(route, 200, {
        note: note(2, "beto", "06-07T14:10", latch),
        history: [],
        nextCursor: null,
      }),
  ];
  for (const [turn, failure] of failures.entries()) {
    await next(page, "**/history", failure);
    const asked = page.waitForRequest("**/history");
    await button(page, turn ? "Tentar de novo" : "Ver histórico").click();
    await asked;
    await expect(alert(page)).toContainText("Não foi possível abrir o histórico");
    await expect(says(page, uncorrected)).toHaveCount(0);
    await expect(versions(page)).toHaveCount(0);
    await expect(whole(page)).toHaveText(blue);
  }
  await button(page, "Tentar de novo").click();
  await expect(says(page, uncorrected)).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
});

test("F03-CA3 • correção que falha mantém o rascunho, a chave e a versão original", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await fillEdit(page, `${green}\n<b>Hoje</b>`, "Outro motivo");
  const refused = (status: number, code: string) => (route: Route) =>
    reply(route, status, { code });
  const failures: [(route: Route) => Promise<void>, string][] = [
    [refused(503, "UNAVAILABLE"), "O sistema está fora do ar."],
    [refused(429, "RATE_LIMITED"), "Foram muitas tentativas."],
    [(route) => route.abort(), "O sistema não respondeu."],
    [refused(400, "INVALID_INPUT"), "O sistema não aceitou o texto ou o motivo."],
    [refused(403, "FORBIDDEN"), "Só a gestão pode corrigir uma anotação."],
    // Um recibo que não é desta anotação não confirma nada.
    [
      (route) =>
        reply(route, 200, { id: noteId(2), version: 2, receivedAt: "2026-06-08T20:10:00Z" }),
      "O sistema não respondeu.",
    ],
  ];
  for (const [failure, text] of failures) {
    await next(page, "**/corrections", failure);
    await page.getByRole("button", { name: /^(Salvar correção|Tentar de novo)$/ }).click();
    await expect(alert(page)).toContainText("A correção não foi salva");
    await expect(alert(page)).toContainText(text);
    await expect(box(page)).toHaveValue(`${green}\n<b>Hoje</b>`);
    await expect(reason(page)).toHaveValue("other");
    await expect(whole(page)).toHaveText(blue);
  }
  expect(farm.revisions.versions(noteId(1))).toHaveLength(1);

  // O navegador pergunta antes de fechar a única cópia do texto.
  const dialog = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  expect((await dialog).type()).toBe("beforeunload");
  await (await dialog).dismiss();

  // Ir a outra tela e voltar também não apaga.
  await go(page, "#/conta", "Conta");
  await to(page, mine);
  await expect(box(page)).toHaveValue(`${green}\n<b>Hoje</b>`);
  await expect(reason(page)).toHaveValue("other");
  await button(page, "Tentar de novo").click();
  await expect(says(page, "Correção salva")).toBeVisible();
  expect(await whole(page).innerText()).toBe(`${green}\n<b>Hoje</b>`);
  expect(new Set(asked.map(({ key }) => key)).size).toBe(1);
  expect(asked).toHaveLength(failures.length + 1);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
});

test("F03-CA3 • quem sai da tela durante o envio volta e vê a correção salva, sem enviar de novo", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page);
  await fillEdit(page, green);
  const slowly = await hold(farm, page, "**/corrections");
  await button(page, "Salvar correção").click();
  await expect(button(page, "Salvando…")).toBeVisible();
  await go(page, "#/conta", "Conta");
  await to(page, mine);
  slowly.arrive();
  await expect(whole(page)).toHaveText(green);
  await expect(box(page)).toHaveCount(0);
  await expect(button(page, "Corrigir anotação")).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
});

test("F03-CA4 • anotação com R$ 80 que chega tarde, muda e é retirada não cria lançamento nem revisão", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await write(page, "Trinco da porteira por R$ 80");
  await expect(saved(page)).toBeVisible();
  await farm.signal(true);
  await expect(received(page)).toBeVisible(slow);
  const [late] = farm.notes;
  if (!late) throw new Error("Falta a anotação no servidor.");
  await leave(page);
  await enter(page, "gestao");
  await expect(page.getByRole("link", { name: /, conta$/ })).toBeVisible(slow);
  await to(page, `#/diario/${late.id}`);
  await fillEdit(page, "Trinco da porteira por R$ 90", "Valor incorreto");
  await button(page, "Salvar correção").click();
  await expect(says(page, "Correção salva")).toBeVisible();
  await expect(whole(page)).toHaveText("Trinco da porteira por R$ 90");
  expect(farm.revisions.versions(late.id)).toHaveLength(2);
  await button(page, "Retirar por privacidade").click();
  await button(page, "Retirar anotação").click();
  await expect(says(page, "Anotação retirada")).toBeVisible();
  expect(farm.notes).toEqual([]);
  // Um lançamento chega pendente de revisão. Nenhum foi pedido, e nenhum existe.
  expect(farm.calls.filter(({ path }) => path === "POST /api/entries")).toEqual([]);
  expect(farm.entries.items).toEqual([]);
});

test("F03-CA5 • retirar pede confirmação, diz o efeito e tira a anotação de todos os caminhos", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page, {
    hash: "#/diario",
    text: secret,
    before: (farm) => farm.revisions.correct(noteId(1), shorter, "other"),
  });
  await search(page, "vizinha");
  await expect(count(page)).toHaveText("1 resultado");
  await items(page).getByRole("link").click();
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveCount(2);
  await button(page, "Retirar por privacidade").click();
  await expect(page.getByRole("heading", { name: "Retirar esta anotação?" })).toBeFocused();
  await expect(
    page.getByText(
      "Ela sai do Diário, da busca e do histórico, para quem escreveu e para a gestão.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Não dá para desfazer.")).toBeVisible();
  await expect(versions(page)).toHaveCount(0);
  await button(page, "Cancelar").click();
  await expect(button(page, "Retirar por privacidade")).toBeFocused();
  expect(asked).toEqual([]);

  await button(page, "Retirar por privacidade").click();
  await button(page, "Retirar anotação").dblclick();
  await expect(says(page, "Anotação retirada")).toBeFocused();
  await hides(page, [secret, shorter]);
  expect(asked).toEqual([
    {
      task: "restrict",
      key: expect.stringMatching(/\S{16,}/),
      body: { expectedVersion: 2, reason: "privacy" },
    },
  ]);
  expect(farm.revisions.versions(noteId(1))).toEqual([]);

  await back(page);
  await expect(count(page)).toHaveText("0 resultados");
  await hides(page, [secret, shorter]);
  await search(page, "receita");
  await expect(page.getByText("Nenhuma anotação encontrada")).toBeVisible();
  await button(page, "Limpar filtros").click();
  await expect(count(page)).toHaveText("1 anotação");
  await expect(items(page)).toHaveCount(1);
  await hides(page, [secret, shorter]);

  // Pelo endereço, ela responde como uma que não existe. Sair e voltar não muda isso.
  await to(page, mine);
  await expect(says(page, unavailable)).toBeVisible();
  await expect(button(page, "Ver histórico")).toHaveCount(0);
  await go(page, "#/conta", "Conta");
  await to(page, mine);
  await expect(says(page, unavailable)).toBeVisible();
  await hides(page, [secret, shorter]);
  await page.reload();
  await expect(says(page, unavailable)).toBeVisible();
  await hides(page, [secret, shorter]);
});

for (const [name, size] of [
  ["celular", { width: 390, height: 844 }],
  ["computador", wide],
] as const)
  test(`F03-CA5 • no ${name}, a autora deixa de ver a anotação retirada em detalhe, histórico, busca e volta`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    const { farm } = await start(context, page, {
      who: "lia",
      hash: "#/diario",
      text: secret,
      before: (farm) => {
        farm.revisions.correct(noteId(1), shorter, "other");
        farm.notes.push(note(3, "lia", "06-06T09:20", "Pintamos o cocho."));
      },
    });
    await items(page).filter({ hasText: shorter }).getByRole("link").click();
    await button(page, "Ver histórico").click();
    await expect(versions(page)).toHaveCount(2);
    farm.revisions.withdraw(noteId(1));
    if (size === wide) await button(page, "Atualizar").click();
    else {
      // No celular a lista fica escondida. Reabrir o histórico já mostra que ela saiu.
      await button(page, "Fechar histórico").click();
      await button(page, "Ver histórico").click();
    }
    await expect(says(page, unavailable)).toBeVisible();
    await expect(versions(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(1);
    await hides(page, [secret, shorter]);

    if (size !== wide) await back(page);
    await expect(count(page)).toHaveText("1 anotação");
    await search(page, "vizinha");
    await expect(count(page)).toHaveText("0 resultados");
    await go(page, "#/conta", "Conta");
    await go(page, "#/diario", "Diário");
    await expect(count(page)).toHaveText("1 anotação");
    await hides(page, [secret, shorter]);
    await to(page, mine);
    await expect(says(page, unavailable)).toBeVisible();
    await hides(page, [secret, shorter]);
  });

test("F03-CA5 • a lista que já vinha a caminho não traz de volta a anotação retirada", async ({
  page,
  context,
}) => {
  await page.setViewportSize(wide);
  const { farm } = await start(context, page, { text: secret });
  await expect(items(page)).toHaveCount(2);
  await button(page, "Retirar por privacidade").click();
  const late = await hold(farm, page, searches);
  await button(page, "Atualizar").click();
  await expect(count(page)).toHaveText("Buscando…");
  await button(page, "Retirar anotação").click();
  await expect(says(page, "Anotação retirada")).toBeVisible();
  await expect(items(page)).toHaveCount(1);
  late.arrive();
  await expect(count(page)).toHaveText("1 anotação");
  await expect(items(page)).toHaveCount(1);
  await hides(page, [secret]);
});

test("F03-CA5 • retirada sem resposta pode ser repetida com a mesma chave, e nada se perde antes", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page, { text: secret });
  await button(page, "Retirar por privacidade").click();
  await next(page, "**/restrict", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Retirar anotação").click();
  await expect(alert(page)).toContainText("A anotação não foi retirada");
  await expect(whole(page)).toHaveText(secret);
  expect(farm.notes).toHaveLength(2);
  const lost = await hold(farm, page, "**/restrict");
  await tapTwice(page, "Retirar anotação");
  await expect(button(page, "Retirando…")).toBeVisible();
  lost.lose();
  await expect(alert(page)).toContainText("Tente de novo: nada será feito duas vezes.");
  await tapTwice(page, "Retirar anotação");
  await expect(says(page, "Anotação retirada")).toBeVisible();
  expect(asked).toHaveLength(3);
  expect(new Set(asked.map(({ key }) => key)).size).toBe(1);
  expect(farm.notes).toHaveLength(1);
  await hides(page, [secret]);
});

test("F03-CA5 • quem desiste depois de uma retirada sem resposta vê que ela já tinha saído", async ({
  page,
  context,
}) => {
  const { farm } = await start(context, page, { text: secret });
  await button(page, "Retirar por privacidade").click();
  const lost = await hold(farm, page, "**/restrict");
  await button(page, "Retirar anotação").click();
  lost.lose();
  await expect(alert(page)).toContainText("A anotação não foi retirada");
  await button(page, "Cancelar").click();
  await expect(says(page, unavailable)).toBeVisible();
  await hides(page, [secret]);
});

test("F03-CA5 • corrigida por outra pessoa antes da retirada, a anotação só sai depois de relida", async ({
  page,
  context,
}) => {
  const { farm, asked } = await start(context, page, { text: secret });
  await button(page, "Retirar por privacidade").click();
  farm.revisions.correct(noteId(1), shorter, "other");
  await button(page, "Retirar anotação").click();
  await expect(says(page, changed)).toBeVisible();
  await expect(page.getByText("Ela ainda não foi retirada.")).toBeVisible();
  expect(farm.revisions.versions(noteId(1))).toHaveLength(2);
  await button(page, "Ler a versão atual").click();
  await expect(says(page, "Como está agora")).toBeFocused();
  await expect(current(page)).toContainText(shorter);
  await button(page, "Retirar anotação").click();
  await expect(says(page, "Anotação retirada")).toBeVisible();
  expect(asked.map(({ body }) => body.expectedVersion)).toEqual([1, 2]);
  await hides(page, [secret, shorter]);
});

test("F03-CA5 • sessão vencida ou encerrada não deixa texto nem correção para quem entra depois", async ({
  page,
  context,
}) => {
  const { farm } = await start(context, page);
  await fillEdit(page, green);
  farm.who = null;
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Seu acesso terminou. Entre de novo")).toBeVisible();
  await hides(page, [blue, green]);
  await enter(page, "gestao");
  await expect(page.getByRole("link", { name: /, conta$/ })).toBeVisible();
  await to(page, mine);
  await expect(whole(page)).toHaveText(blue);
  await expect(box(page)).toHaveCount(0);
  await fillEdit(page, green);
  await leave(page);
  await hides(page, [blue, green]);
  expect(farm.revisions.versions(noteId(1))).toHaveLength(1);
});

test("F03-CA6 • girar durante a correção mantém texto, seleção, foco e motivo", async ({
  page,
  context,
}) => {
  await start(context, page);
  await fillEdit(page, green, "Data incorreta");
  await box(page).focus();
  await box(page).evaluate((area: HTMLTextAreaElement) => {
    const from = area.value.indexOf("verde");
    area.setSelectionRange(from, from + 5);
  });
  for (const size of [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toBeInViewport({ ratio: 1 });
    await expect(reason(page)).toHaveValue("wrong_date");
  }
  await page.keyboard.type("branca");
  await expect(box(page)).toHaveValue(white);
});

test("F03-CA6 • girar mantém no alto a mesma versão do histórico", async ({ page, context }) => {
  await start(context, page, {
    before: (farm) => {
      for (let turn = 2; turn <= 14; turn += 1)
        farm.revisions.correct(noteId(1), `Volta ${turn}. ${`${latch} `.repeat(6)}`.trim());
    },
  });
  await button(page, "Ver histórico").click();
  await expect(versions(page)).toHaveCount(14);
  /** Espera a posição ficar igual por alguns quadros. */
  const still = () =>
    page.evaluate(async () => {
      let last = -1;
      for (let same = 0; same < 5; ) {
        await new Promise(requestAnimationFrame);
        same = scrollY === last ? same + 1 : 0;
        last = scrollY;
      }
    });
  /** A versão que está logo abaixo da barra e a distância até o texto dela. */
  const atTop = () =>
    page.evaluate(() => {
      const edge = Math.max(0, document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0);
      const item = [...document.querySelectorAll(".note-versions > li")].find(
        (item) => item.getBoundingClientRect().bottom > edge + 1,
      );
      const text = item?.querySelector(".literal")?.getBoundingClientRect().top ?? 0;
      return {
        name: item?.querySelector(".strong")?.textContent,
        distance: Math.round(text - edge),
      };
    });
  // O texto da versão 8 fica encostado na barra.
  for (let turn = 0; turn < 2; turn += 1) {
    await versions(page)
      .nth(6)
      .locator(".literal")
      .evaluate((text) => {
        const edge = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
        scrollBy(0, text.getBoundingClientRect().top - Math.max(0, edge));
      });
    await still();
  }
  const before = await atTop();
  expect(before.name).toBe("Versão 8");
  for (let round = 0; round < 2; round += 1) {
    await page.setViewportSize({ width: 844, height: 390 });
    await still();
    expect((await atTop()).name).toBe(before.name);
    await page.setViewportSize({ width: 390, height: 844 });
    await still();
    expect(await atTop()).toEqual(before);
  }
});

test("F03-CA7 • para a colega, a anotação de Lia responde como uma que não existe", async ({
  page,
  context,
}) => {
  const { farm } = await start(context, page, { who: "beto", hash: "#/diario" });
  await expect(items(page)).toHaveCount(1);
  const seen: string[] = [];
  for (const order of [1, 99]) {
    await to(page, `#/diario/${noteId(order)}`);
    const path = `GET /api/notes/${noteId(order)}`;
    await expect.poll(() => farm.calls.some((call) => call.path === path)).toBe(true);
    await expect(says(page, unavailable)).toBeVisible();
    await expect(page.getByRole("button", { name: /histórico|corrigir|retirar/i })).toHaveCount(0);
    seen.push(await page.getByRole("article").innerText());
  }
  expect(seen[0]).toBe(seen[1]);
  await hides(page, [blue]);
});

for (const [task, act] of [
  ["o histórico", (page: Page) => button(page, "Ver histórico").click()],
  [
    "corrigir",
    async (page: Page) => {
      await fillEdit(page, green);
      await button(page, "Salvar correção").click();
    },
  ],
  [
    "retirar",
    async (page: Page) => {
      await button(page, "Retirar por privacidade").click();
      await button(page, "Retirar anotação").click();
    },
  ],
] as const)
  test(`F03-CA7 • 404 ao pedir ${task} tira a anotação da tela e da lista`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(wide);
    const { farm } = await start(context, page);
    await expect(items(page)).toHaveCount(2);
    await expect(whole(page)).toHaveText(blue);
    farm.revisions.withdraw(noteId(1));
    await act(page);
    await expect(says(page, unavailable)).toBeVisible();
    await expect(items(page)).toHaveCount(1);
    await hides(page, [blue, green]);
    // A correção pela metade também não volta.
    await go(page, "#/conta", "Conta");
    await to(page, mine);
    await expect(says(page, unavailable)).toBeVisible();
    await hides(page, [blue, green]);
  });

test("F03-CA7 • 403 no histórico, na retirada e na leitura é dito sem mostrar texto novo", async ({
  page,
  context,
}) => {
  await page.setViewportSize(wide);
  const { farm } = await start(context, page);
  const denied = (route: Route) => reply(route, 403, { code: "FORBIDDEN" });
  await next(page, "**/history", denied);
  await button(page, "Ver histórico").click();
  await expect(alert(page)).toContainText("Sem permissão");
  await expect(versions(page)).toHaveCount(0);
  await expect(says(page, uncorrected)).toHaveCount(0);
  await button(page, "Retirar por privacidade").click();
  await next(page, "**/restrict", denied);
  await button(page, "Retirar anotação").click();
  await expect(alert(page)).toContainText("Só a gestão pode retirar uma anotação.");
  expect(farm.notes).toHaveLength(2);
  // Quando a leitura também é negada, o texto sai.
  await next(page, reading, denied);
  await next(page, searches, denied);
  await button(page, "Atualizar").click();
  await expect(page.getByText("Sem permissão")).toHaveCount(2);
  await hides(page, [blue]);
});
