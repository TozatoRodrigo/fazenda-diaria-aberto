import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { gate, hold, next, reply, simulate, type Who } from "./farm.js";

// Anotação livre com a API simulada: limites, falhas de envio e texto literal.
test.describe.configure({ timeout: 60_000 });

const field = (page: Page) => page.getByLabel("Sua anotação");
const save = (page: Page) => page.getByRole("button", { name: "Salvar" });
const send = (page: Page) => page.getByRole("button", { name: "Enviar agora" });
const arrived = (page: Page) => page.getByText("Recebida no Diário");
const saved = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Anotação salva", exact: true });

/** Abre a escrita e guarda a chave e o corpo de cada envio, mesmo dos que ficam sem resposta. */
async function open(page: Page, context: BrowserContext, who: Who = "lia") {
  const farm = await simulate(context, [], who);
  const attempts: { key: string | undefined; body: string | null }[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/notes"))
      attempts.push({ key: request.headers()["idempotency-key"], body: request.postData() });
  });
  await page.goto("/#/anotar/livre");
  return { farm, attempts };
}

test("CA3 • pede só o texto e relê do servidor com autoria, hora local e chegada", async ({
  page,
  context,
}) => {
  await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const { farm, attempts } = await open(page, context);
  await expect(page.getByText("Só você e a gestão podem ler.")).toBeVisible();
  await expect(page.getByText("Evite dados pessoais, documentos, senhas")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(1);
  await expect(field(page)).toHaveAccessibleDescription(/Cabem até 8\.000 caracteres/);
  await field(page).fill(gate);
  await save(page).click();
  await expect(saved(page)).toBeFocused();
  await expect(page.getByText("Anotada em 8 de junho, às 16h35.")).toBeVisible();
  await expect(page.getByText("Recebida no Diário às 16h42.")).toBeVisible();
  expect(Object.keys(JSON.parse(attempts[0]?.body ?? "")).sort()).toEqual(["occurredAt", "text"]);

  await page.getByRole("link", { name: "Ver no Diário" }).click();
  const reading = page.getByRole("article");
  await expect(reading.getByText(gate)).toBeVisible();
  await expect(reading.getByText("Lia · 8 de junho")).toBeVisible();
  await expect(reading.getByRole("definition")).toHaveText(["16h35", "16h42"]);
  expect(farm.calls.map(({ path }) => path)).toContain(`GET /api/notes/${farm.notes[0]?.id}`);
});

test("CA3 • a gestão também anota e sabe quem pode ler", async ({ page, context }) => {
  const { farm } = await open(page, context, "gestao");
  await expect(page.getByText("Só a gestão pode ler.")).toBeVisible();
  await field(page).fill(gate);
  await save(page).click();
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  await expect(page.getByText("Só a gestão pode ler esta anotação.")).toBeVisible();
  expect(farm.notes).toHaveLength(1);
});

test("CA4 • Enter quebra a linha sem enviar", async ({ page, context }) => {
  const { attempts } = await open(page, context);
  await field(page).pressSequentially("Trinco");
  await field(page).press("Enter");
  await field(page).pressSequentially("Cocho");
  await expect(field(page)).toHaveValue("Trinco\nCocho");
  expect(attempts).toEqual([]);
});

test("CA4 • exatos 8.000 pontos de código voltam iguais do servidor", async ({ page, context }) => {
  const text = `${"a".repeat(7997)}\ná🐄`;
  expect([...text]).toHaveLength(8000);
  const { farm } = await open(page, context);
  await field(page).fill(text);
  await expect(page.getByText("8.000 de 8.000")).toBeVisible();
  await save(page).click();
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  await expect(page.locator(".whole")).toBeVisible();
  expect(await page.locator(".whole").textContent()).toBe(text);
  expect(farm.notes.map((note) => note.text)).toEqual([text]);
});

const refused = [
  ["8.001 pontos de código", `${"a".repeat(8000)}🐄`, "Passou 1 caractere do limite."],
  ["campo em branco", "", "Escreva o que aconteceu."],
  ["só espaços e quebras de linha", " \n\t ", "Escreva o que aconteceu."],
] as const;
for (const [what, text, message] of refused) {
  test(`CA4 • ${what}: nada é salvo, o texto fica e o foco vai ao campo`, async ({
    page,
    context,
  }) => {
    const { attempts } = await open(page, context);
    await field(page).fill(text);
    await save(page).click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(text);
    await expect(field(page)).toHaveAccessibleDescription(new RegExp(`^${message}`));
    await expect(page.getByRole("alert")).toContainText(message);
    expect(attempts).toEqual([]);
    await field(page).fill(gate);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await save(page).click();
    await expect(saved(page)).toBeVisible();
  });
}

test("CA6 • banco fora do ar deixa a anotação guardada aqui, e Enviar agora entrega uma vez", async ({
  page,
  context,
}) => {
  const { farm, attempts } = await open(page, context);
  await field(page).fill(gate);
  await next(page, "**/api/notes", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await save(page).click();
  await expect(saved(page)).toBeFocused();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await expect(arrived(page)).toHaveCount(0);
  expect(await itemsOf(page)).toHaveLength(1);
  expect(farm.notes).toEqual([]);
  await send(page).click();
  await expect(arrived(page)).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(farm.notes).toHaveLength(1);
  await expect.poll(() => itemsOf(page)).toEqual([]);
});

test("CA6 • recibo perdido no caminho: a mesma chave não repete a anotação", async ({
  page,
  context,
}) => {
  const { farm, attempts } = await open(page, context);
  const answer = await hold(farm, page, "**/api/notes");
  await field(page).fill(gate);
  await save(page).click();
  // Tocar de novo durante a espera não faz outro envio.
  await page.getByRole("button", { name: "Enviando…" }).click({ force: true });
  await expect(arrived(page)).toHaveCount(0);
  answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await expect(arrived(page)).toHaveCount(0);
  await send(page).click();
  await expect(arrived(page)).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(farm.notes).toHaveLength(1);
});

test("CA6 • envio parado e recibo inválido não viram confirmação", async ({ page, context }) => {
  const { farm, attempts } = await open(page, context);
  await field(page).fill(gate);
  // O 408 do servidor chega fora do formato combinado.
  await next(page, "**/api/notes", (route) => reply(route, 408, { error: "Request Timeout" }));
  await save(page).click();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await next(page, "**/api/notes", (route) => reply(route, 201, { id: "1", version: 1 }));
  await send(page).click();
  await expect.poll(() => attempts.length).toBe(2);
  await expect(send(page)).toBeVisible();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await expect(arrived(page)).toHaveCount(0);
  expect(await itemsOf(page)).toHaveLength(1);
  await send(page).click();
  await expect(arrived(page)).toBeVisible();
  expect(new Set(attempts.map(({ key }) => key)).size).toBe(1);
  expect(farm.notes).toHaveLength(1);
});

test("CA6 • depois do recibo perdido, outro texto é outra anotação, e a primeira não se repete", async ({
  page,
  context,
}) => {
  const { farm, attempts } = await open(page, context);
  const answer = await hold(farm, page, "**/api/notes");
  await field(page).fill(gate);
  await save(page).click();
  await expect.poll(() => farm.notes.length).toBe(1);
  answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await page.getByRole("button", { name: "Anotar outra" }).click();
  const second = `${gate} Levei o trinco novo.`;
  await field(page).fill(second);
  await save(page).click();
  await expect(arrived(page)).toBeVisible();
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(farm.notes.map(({ text }) => text)).toEqual([gate, second]);
  const [first, ...later] = attempts;
  expect(later).toHaveLength(2);
  expect(later).toContainEqual(first);
  expect(new Set(attempts.map(({ key }) => key)).size).toBe(2);
});

test("M2 • toque duplo em Salvar cria uma anotação e fica na confirmação", async ({
  page,
  context,
}) => {
  const { farm, attempts } = await open(page, context);
  await field(page).fill(gate);
  await save(page).dblclick();
  await expect(saved(page)).toBeFocused();
  // O segundo toque chega quando a confirmação já tomou o lugar do botão.
  await page.getByRole("link", { name: "Ver no Diário" }).hover();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(saved(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/anotar\/livre$/);
  expect(attempts).toHaveLength(1);
  expect(farm.notes).toHaveLength(1);
  await page.getByRole("button", { name: "Anotar outra" }).click();
  await expect(field(page)).toHaveValue("");
});

test("CA12 • marcação no texto aparece literal e não cria elementos", async ({ page, context }) => {
  const text = "D'água <b>R$ 80</b>";
  await open(page, context);
  await field(page).fill(text);
  await save(page).click();
  await page.getByRole("link", { name: "Ver no Diário" }).click();
  await expect(page.getByRole("article").getByText(text)).toBeVisible();
  await page.getByRole("link", { name: "Voltar ao Diário" }).click();
  await expect(page.getByRole("listitem").getByText(text)).toBeVisible();
  await page.getByRole("link", { name: "Anotar", exact: true }).click();
  await expect(page.getByRole("region").getByText(text)).toBeVisible();
  await expect(page.locator("b")).toHaveCount(0);
});

test("M3 • o texto por salvar resiste à troca de tela e avisa antes de fechar a página", async ({
  page,
  context,
}) => {
  await open(page, context);
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.accept();
  });
  await field(page).click();
  await field(page).fill(gate);
  await page.getByRole("link", { name: "Voltar para Anotar" }).click();
  await page.getByRole("link", { name: "Continue o texto que ainda não foi salvo" }).click();
  await expect(field(page)).toHaveValue(gate);
  await page.reload();
  expect(dialogs).toEqual(["beforeunload"]);
  // Só na memória: depois da página fechada, o texto não fica no aparelho.
  await expect(field(page)).toHaveValue("");
  await page.reload();
  await expect(field(page)).toBeVisible();
  expect(dialogs).toHaveLength(1);
});
