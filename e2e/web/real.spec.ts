import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { itemsOf } from "./device.js";
import { inspect } from "./inspect.js";
import { enterToSend } from "./screen.js";
import {
  accountOf,
  createPhrase,
  enter,
  freshCode,
  holdAnswer,
  isFree,
  open,
  startApp,
} from "./server.js";
import { hear } from "./translations.js";

// A F00 com a API e o banco de verdade. As contas são inventadas pela própria API em cada cópia.
test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const field = (page: Page) => page.getByLabel("Sua anotação");
const button = (page: Page, name: string) => page.getByRole("button", { name });
const arrived = (page: Page) => page.getByText("Recebida no Diário");
const inDiary = (page: Page, text: string) => page.getByRole("link", { name: text });

async function leave(page: Page) {
  await page.goto("/#/conta");
  await button(page, "Sair").click();
  await expect(title(page, "Entrar")).toBeVisible();
}

async function write(page: Page, text: string) {
  await page.goto("/#/anotar/livre");
  await field(page).fill(text);
  await button(page, "Salvar").click();
}

async function save(page: Page, text: string) {
  await write(page, text);
  await expect(title(page, "Anotação salva")).toBeVisible();
  await expect(arrived(page)).toBeVisible();
}

test("CA2 e CA9 • a sessão fica em cookies que a página não lê", async ({ page, context }) => {
  await open(page, "lia");
  const cookies = await context.cookies();
  const guarded = { httpOnly: true, secure: true, sameSite: "Strict" };
  expect(cookies).toHaveLength(2);
  expect(cookies.find(({ name }) => name === "farm_session")).toMatchObject({
    ...guarded,
    expires: -1,
  });
  expect(cookies.find(({ name }) => name === "farm_device")).toMatchObject(guarded);
  await page.goto("/#/anotar/livre");
  await field(page).fill("Texto que ainda não foi salvo.");
  const left = await page.evaluate(async () => [
    document.cookie,
    localStorage.length,
    sessionStorage.length,
    (await indexedDB.databases()).map(({ name }) => name),
  ]);
  expect(left).toEqual(["", 0, 0, ["fazenda-diaria"]]);
  // O texto por salvar não está na fila, e o cache só tem arquivos que qualquer pessoa baixa.
  expect(await itemsOf(page)).toEqual([]);
  const kept = await page.evaluate(async () => {
    const [name = "", ...others] = await caches.keys();
    const requests = await (await caches.open(name)).keys();
    return { others, paths: requests.map(({ url }) => new URL(url).pathname) };
  });
  expect(kept.others).toEqual([]);
  expect(kept.paths).toContain("/");
  expect(kept.paths.filter((path) => !/^\/($|((assets|fonts)\/)?[\w-]+\.\w+$)/.test(path))).toEqual(
    [],
  );
});

test("CA3 e CA5 • a anotação volta do banco com autoria, hora e chegada", async ({
  page,
  browser,
}) => {
  // Os testes dividem o banco. Só este usa este texto, porque ele conta as anotações com ele.
  const text = "A porteira do corredor novo só fecha com um calço.";
  const reading = page.getByRole("article");
  await open(page, "lia");
  await save(page, text);
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  await expect(reading).toContainText(
    /Lia · \d+ de .+A porteira.+Anotada\d\dh\d\dRecebida no Diário\d\dh\d\d/,
  );
  const shown = await reading.innerText();
  await page.reload();
  await expect(reading.getByText(text)).toBeVisible();
  expect(await reading.innerText()).toBe(shown);

  // Outro aparelho não tem nada guardado. A mesma anotação só pode vir do banco.
  const { origin } = new URL(page.url());
  const elsewhere = await browser.newPage({ baseURL: origin });
  await open(elsewhere, "lia");
  await elsewhere.goto("/#/diario");
  await expect(inDiary(elsewhere, text)).toHaveCount(1);
  await elsewhere.close();
});

test("CA4 e CA12 • 8.000 caracteres com emoji, linhas e marcação voltam iguais", async ({
  page,
}) => {
  const start =
    '  <b>R$ 80</b> D\'água & "trinco"\n\n\tá a\u0301 👩‍🌾 <img src=x onerror=alert(1)>\n';
  const text = start + "🐄".repeat(8000 - [...start].length);
  await open(page, "lia");
  await page.goto("/#/anotar/livre");
  await field(page).fill(text);
  await expect(page.getByText("8.000 de 8.000")).toBeVisible();
  await button(page, "Salvar").click();
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  const whole = page.locator(".whole");
  await expect(whole).toBeVisible();
  expect(await whole.evaluate((element) => element.textContent)).toBe(text);
  await expect(whole.locator("*")).toHaveCount(0);
});

test("CA6 • recibo perdido no caminho: enviar de novo não repete a anotação", async ({ page }) => {
  const text = "Trocamos o trinco da porteira do curral.";
  await open(page, "lia");
  const answer = await holdAnswer(page, "/api/notes");
  await write(page, text);
  expect(await answer.status).toBe(201);
  await answer.lose();
  await expect(title(page, "Anotação salva")).toBeVisible();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await expect(arrived(page)).toHaveCount(0);
  const repeated = page.waitForResponse("**/api/notes");
  await button(page, "Enviar agora").click();
  expect((await repeated).status()).toBe(200);
  await expect(arrived(page)).toBeVisible();
  await page.goto("/#/diario");
  await expect(inDiary(page, text)).toHaveCount(1);
});

test("CA6 • depois do recibo perdido, outro texto é outra anotação, e a primeira não se repete", async ({
  page,
}) => {
  const text = "Levamos o sal para o cocho do pasto 1.";
  const changed = `${text} Faltou um saco.`;
  await open(page, "lia");
  const answer = await holdAnswer(page, "/api/notes");
  await write(page, text);
  expect(await answer.status).toBe(201);
  await answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  const answers: number[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/api/notes")) answers.push(response.status());
  });
  await button(page, "Anotar outra").click();
  await field(page).fill(changed);
  await button(page, "Salvar").click();
  await expect(arrived(page)).toBeVisible();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(answers.sort()).toEqual([200, 201]);
  await page.goto("/#/diario");
  // O primeiro texto também faz parte do segundo.
  await expect(inDiary(page, text)).toHaveCount(2);
  await expect(inDiary(page, changed)).toHaveCount(1);
});

test("CA7 • Beto não encontra a anotação de Lia, nem pelo endereço", async ({ page }) => {
  const text = "Conferimos a cerca do pasto de cima.";
  await open(page, "lia");
  await save(page, text);
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  await expect(page.getByRole("article").getByText(text)).toBeVisible();
  const address = page.url();
  await leave(page);
  await enter(page, "beto");
  await createPhrase(page, "beto");
  await page.goto("/#/diario");
  await expect(page.getByText(/^\d+ anotaç/)).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);
});

test("CA7 • a gestão só entra com o código e lê o que a equipe escreveu", async ({ page }) => {
  const text = "O bebedouro do pasto 2 está vazando.";
  await open(page, "beto");
  await save(page, text);
  await leave(page);
  await enter(page, "gestao");
  await expect(page.getByText("Não foi possível entrar.")).toBeVisible();
  await page.getByLabel("Código da gestão").fill(await freshCode());
  await button(page, "Entrar").click();
  await createPhrase(page, "gestao");
  await page.goto("/#/diario");
  await inDiary(page, text).click();
  await expect(page.getByRole("article")).toContainText("Beto · ");
  await expect(page.getByText("Só Beto e a gestão podem ler esta anotação.")).toBeVisible();
});

test("CA7 e CA11 • sair fecha as duas abas, e a resposta atrasada de Lia não aparece para Beto", async ({
  page,
  context,
}) => {
  const text = "Vacina do lote 4 anotada na caderneta.";
  await open(page, "lia");
  await save(page, text);
  const other = await context.newPage();
  await other.goto("/#/conta");
  await expect(title(other, "Conta")).toBeVisible();
  const late = await holdAnswer(other, "/api/notes/search");
  await other.getByRole("link", { name: "Diário", exact: true }).click();
  expect(await late.status).toBe(200);
  await leave(page);
  await expect(title(other, "Entrar")).toBeVisible();
  await enter(page, "beto");
  await createPhrase(page, "beto");
  for (const tab of [page, other])
    await expect(tab.getByRole("link", { name: "Beto, conta" })).toBeVisible();
  await late.arrive();
  await expect(other.getByText(/^\d+ anotaç/)).toBeVisible();
  for (const tab of [page, other]) await expect(tab.getByText(text)).toHaveCount(0);
});

test("CA7 e M3 • acesso encerrado no servidor fecha a tela, e a anotação segue quando a mesma pessoa volta", async ({
  page,
  context,
}) => {
  const text = "O trator ficou no galpão com o tanque cheio.";
  await open(page, "lia");
  await page.goto("/#/anotar/livre");
  await field(page).fill(text);
  // Uma aba sem o app encerra a sessão, e nada avisa a tela aberta.
  const outside = await context.newPage();
  await outside.goto("/health");
  const status = await outside.evaluate(async () => {
    const { csrf } = await (await fetch("/api/session")).json();
    const headers = { "X-CSRF-Token": csrf };
    return (await fetch("/api/session/logout", { method: "POST", headers })).status;
  });
  expect(status).toBe(200);
  await button(page, "Salvar").click();
  await expect(enterToSend(page)).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);
  expect(await itemsOf(page)).toHaveLength(1);
  await enter(page, "lia");
  await page.goto("/#/registros");
  await expect(page.getByText("Recebida no Diário")).toBeVisible();
  await page.goto("/#/diario");
  await expect(inDiary(page, text)).toHaveCount(1);
});

test("CA9 • sessão trocada por fora do app: o código antigo é recusado, a tela busca o novo e a anotação chega uma vez", async ({
  page,
  context,
}) => {
  const text = "Tirei as telhas soltas do barracão.";
  await open(page, "lia");
  const outside = await context.newPage();
  await outside.goto("/health");
  const { identifier, password } = await accountOf("lia");
  // A troca acontece depois da conferência do acesso e antes de o envio sair do aparelho.
  await page.route(
    "**/api/notes",
    async (route) => {
      const status = await outside.evaluate(async (body) => {
        const headers = { "Content-Type": "application/json" };
        return (await fetch("/api/session", { method: "POST", headers, body })).status;
      }, JSON.stringify({ identifier, password }));
      expect(status).toBe(200);
      await route.continue();
    },
    { times: 1 },
  );
  const answers: number[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/api/notes")) answers.push(response.status());
  });
  await save(page, text);
  expect(answers).toEqual([403, 201]);
  await page.goto("/#/diario");
  await expect(inDiary(page, text)).toHaveCount(1);
});

test("CA10 • depois de 5 senhas erradas, a tela pede para esperar", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Identificação").fill("visita");
  await page.getByLabel("Senha", { exact: true }).fill("senha errada");
  for (const status of [401, 401, 401, 401, 401, 429]) {
    const answer = page.waitForResponse("**/api/session");
    await button(page, "Entrar").click();
    expect((await answer).status()).toBe(status);
    await expect(button(page, "Entrar")).toHaveAttribute("aria-disabled", "false");
  }
  await expect(page.getByText("Muitas tentativas. Espere 15 minutos")).toBeVisible();
});

test("M2 • 45 anotações chegam em partes, na ordem e sem repetir", async ({ page }) => {
  await open(page, "beto");
  const total = await page.evaluate(async () => {
    const { csrf } = await (await fetch("/api/session")).json();
    const post = (path: string, body: object, more = {}) =>
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, ...more },
        body: JSON.stringify(body),
      });
    for (let turn = 1; turn <= 45; turn += 1) {
      const occurredAt = new Date(Date.now() - turn * 3_600_000).toISOString();
      const key = { "Idempotency-Key": crypto.randomUUID() };
      await post("/api/notes", { text: `Volta ${turn} pelo pasto.`, occurredAt }, key);
    }
    return (await (await post("/api/notes/search", { limit: 1 })).json()).total;
  });
  await page.goto("/#/diario");
  await expect(page.getByText(`Mostrando 20 de ${total} anotações`)).toBeVisible();
  while (await button(page, "Mostrar mais").isVisible()) {
    const before = await page.getByRole("listitem").count();
    await button(page, "Mostrar mais").click();
    await expect.poll(() => page.getByRole("listitem").count()).toBeGreaterThan(before);
  }
  await expect(page.getByText(`${total} anotações`)).toBeVisible();
  const laps = (await page.getByRole("listitem").allInnerTexts()).join(" ").match(/Volta \d+/g);
  expect(laps).toEqual(Array.from({ length: 45 }, (_, index) => `Volta ${index + 1}`));
});

test.describe("app e banco que param e voltam", () => {
  const { origin, port, databasePort } = settings("local");
  test.use({ baseURL: origin, viewport: { width: 390, height: 844 } });
  let folder = "";
  let app: Awaited<ReturnType<typeof startApp>> | undefined;

  test.beforeEach(async () => {
    folder = resolve(await mkdtemp(join(tmpdir(), "reinicio-")));
    await symlink(resolve("dist"), join(folder, "dist"));
  });
  test.afterEach(async () => {
    await app?.stop();
    if (folder) await rm(folder, { recursive: true });
  });

  test("CA1, CA5 e CA6 • nada se perde nem se repete", async ({ page, request }) => {
    test.setTimeout(180_000);
    await hear(page.context());
    const first = "A porteira do pasto 3 não está fechando direito.";
    const second = "Trocamos o trinco da porteira do curral.";
    const directory = join(folder, ".pg/local");
    const reading = page.getByRole("article");
    app = await startApp(folder);
    expect((await request.get("/health")).status()).toBe(200);
    await open(page, "lia", directory);
    await expect(page.getByText("0 anotações")).toBeVisible();
    await save(page, first);
    await page.goto("/#/diario");
    await expect(page.getByText("1 anotação")).toBeVisible();
    await inDiary(page, first).click();
    await expect(reading.getByText(first)).toBeVisible();
    const shown = await reading.innerText();

    await app.stop();
    expect(await Promise.all([port, databasePort].map(isFree))).toEqual([true, true]);
    await page.getByRole("link", { name: "Voltar ao Diário" }).click();
    await button(page, "Atualizar").click();
    await expect(page.getByText("Dados anteriores")).toBeVisible();
    await expect(inDiary(page, first)).toBeVisible();
    await inspect(page, "app-parado");

    app = await startApp(folder);
    await leave(page);
    await enter(page, "lia", directory);
    await page.goto("/#/diario");
    await expect(page.getByText("1 anotação")).toBeVisible();
    await inDiary(page, first).click();
    await expect(reading.getByText(first)).toBeVisible();
    expect(await reading.innerText()).toBe(shown);
    await inspect(page, "nota-depois-de-reiniciar");

    await app.tell("db:stop");
    expect((await request.get("/health")).status()).toBe(503);
    await write(page, second);
    await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
    await expect(arrived(page)).toHaveCount(0);
    expect(await itemsOf(page)).toHaveLength(1);
    await inspect(page, "banco-parado");
    await app.tell("db:start");
    await button(page, "Enviar agora").click();
    await expect(arrived(page)).toBeVisible();
    await expect.poll(() => itemsOf(page)).toEqual([]);
    await page.goto("/#/diario");
    await expect(page.getByText("2 anotações")).toBeVisible();
    await expect(inDiary(page, second)).toHaveCount(1);
    await app.stop();
    app = undefined;
    expect(await Promise.all([port, databasePort].map(isFree))).toEqual([true, true]);
  });
});
