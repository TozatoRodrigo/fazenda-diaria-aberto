import { expect, type Page, type Route, test } from "@playwright/test";
import { gate, hold, next, note, noteId, reply, simulate } from "./farm.js";
import { button, go, ready, slow, title } from "./screen.js";

// Diário com a API simulada: partes, volta à lista, falhas e quem pode ler.
test.describe.configure({ timeout: 60_000 });

/** 45 notas, da mais nova para a mais antiga, cinco por dia. */
const many = Array.from({ length: 45 }, (_, index) => {
  const day = String(20 - Math.floor(index / 5)).padStart(2, "0");
  return note(index + 1, "lia", `06-${day}T${18 - (index % 5)}:00`, `Volta ${index + 1} no pasto.`);
});
const items = (page: Page) => page.getByRole("listitem");
const top = (page: Page) => page.evaluate(() => scrollY);

test("M2 • 45 anotações chegam em partes, sem repetir, e o foco segue na primeira nova", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Mostrando 20 de 45 anotações",
  );
  await expect(items(page)).toHaveCount(20);
  const older = await hold(farm, page, "**/api/notes/search");
  await page.getByRole("button", { name: "Mostrar mais" }).click();
  await expect(page.getByRole("button", { name: "Buscando…" })).toBeInViewport();
  older.arrive();
  await expect(items(page)).toHaveCount(40);
  await expect(items(page).nth(20).getByRole("link")).toBeFocused();
  await next(page, "**/api/notes/search", (route) => route.abort());
  await page.getByRole("button", { name: "Mostrar mais" }).click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível mostrar mais");
  await expect(items(page)).toHaveCount(40);
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeFocused();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("45 anotações");
  await expect(items(page).nth(40).getByRole("link")).toBeFocused();
  await expect(page.getByRole("button", { name: "Mostrar mais" })).toHaveCount(0);
  const texts = await items(page).locator(".literal").allTextContents();
  expect(texts).toEqual(many.map(({ text }) => text));
});

test("CA8 • voltar da leitura devolve o item e a posição da lista", async ({ page, context }) => {
  await simulate(context, many, "lia");
  await page.goto("/#/diario");
  const item = page.getByRole("link", { name: "Volta 15 no pasto." });
  const ways = [
    () => page.getByRole("link", { name: "Voltar ao Diário" }).click(),
    () => page.goBack(),
  ];
  for (const back of ways) {
    await item.scrollIntoViewIfNeeded();
    const before = await top(page);
    expect(before).toBeGreaterThan(200);
    await item.click();
    await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
    expect(await top(page)).toBe(0);
    await back();
    await expect(item).toBeFocused();
    expect(await top(page)).toBe(before);
  }
});

test("CA3 • dia e hora são os da fazenda, com a chegada no dia seguinte", async ({
  page,
  context,
}) => {
  await page.clock.install({ time: new Date("2026-06-09T08:00:00-03:00") });
  await simulate(context, [note(1, "lia", "06-08T23:55", gate)], "gestao");
  await page.goto(`/#/diario/${noteId(1)}`);
  await expect(page.getByRole("article").getByText("Lia · 8 de junho")).toBeVisible();
  await expect(page.getByRole("definition")).toHaveText(["8 de junho, 23h55", "9 de junho, 00h02"]);
  // F03-25. No celular as duas datas ficam uma embaixo da outra, e a seta sobraria solta ao lado.
  const arrow = page.locator("dl > .icon");
  for (const [width, height, shown] of [
    [320, 640, false],
    [390, 844, false],
    [768, 1024, true],
    [1280, 900, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(arrow).toBeVisible({ visible: shown });
    if (!shown) continue;
    const [from, to] = await page
      .locator("dl > div")
      .evaluateAll((sides) => sides.map((side) => side.getBoundingClientRect().top));
    expect(from).toBe(to);
  }
  await expect(page.getByText("Só Lia e a gestão podem ler esta anotação.")).toBeVisible();
});

test("CA7 • o endereço da anotação de Lia não mostra nada a Beto", async ({ page, context }) => {
  await simulate(context, [note(1, "lia", "06-08T16:35", gate)], "beto");
  await page.goto(`/#/diario/${noteId(1)}`);
  await expect(page.getByRole("alert")).toContainText("Esta anotação não está disponível");
  await page.getByRole("link", { name: "Voltar ao Diário" }).click();
  await expect(page.getByText("Sua primeira anotação vai aparecer aqui")).toBeVisible();
  await expect(page.getByText(gate)).toHaveCount(0);
});

test("M2 • resposta inválida não troca a última lista válida", async ({ page, context }) => {
  const farm = await simulate(context, [note(1, "lia", "06-08T16:35", gate)], "lia");
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(1);
  farm.notes.push(note(2, "lia", "06-08T17:10", "Terminamos de pintar a porteira."));
  await next(page, "**/api/notes/search", (route) =>
    reply(route, 200, { items: [{ id: noteId(3) }], nextCursor: null, total: 1 }),
  );
  await page.getByRole("button", { name: "Atualizar" }).click();
  await expect(page.getByRole("alert")).toContainText(/Dados anteriores\s·\s\d\dh\d\d/);
  await expect(items(page)).toHaveCount(1);
  await expect(page.getByText(gate)).toBeVisible();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(items(page)).toHaveCount(2);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("M3 • permissão perdida tira as anotações da tela", async ({ page, context }) => {
  await simulate(context, [note(1, "lia", "06-08T16:35", gate)], "gestao");
  await page.goto("/#/diario");
  await expect(page.getByText(gate)).toBeVisible();
  await next(page, "**/api/notes/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
  await page.getByRole("button", { name: "Atualizar" }).click();
  await expect(page.getByRole("alert")).toContainText("Sem permissão");
  await expect(page.getByText(gate)).toHaveCount(0);
});

test("M2 • leitura que falha é explicada e pode ser repetida", async ({ page, context }) => {
  await simulate(context, [note(1, "lia", "06-08T16:35", gate)], "lia");
  await next(page, "**/api/notes/0*", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await page.goto(`/#/diario/${noteId(1)}`);
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir a anotação");
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("article").getByText(gate)).toBeVisible();
});

test("F01-Q4 • sem sinal e com a sessão aberta, o Diário diz que precisa de sinal e leva a Meus registros", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, many, "lia");
  await page.goto("/#/anotar");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await go(page, "#/diario", "Diário");
  const notice = page.getByRole("main").getByRole("alert");
  const words = "O Diário precisa de sinalO que você guardou aqui está em Meus registros.";
  await expect(notice).toHaveText(words);
  await expect(page.getByText("Não foi possível abrir o Diário")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ver Meus registros" })).toHaveAttribute(
    "href",
    "#/registros",
  );
  await button(page, "Tentar de novo").click();
  await expect(title(page, "Diário")).toBeFocused();
  await expect(notice).toHaveText(words);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(items(page)).toHaveCount(20);
  await expect(notice).toHaveCount(0);
});

test("F01-Q4 • com sinal, o Diário que não abre não culpa o sinal", async ({ page, context }) => {
  await simulate(context, many, "lia");
  const failures: ((route: Route) => Promise<void>)[] = [
    (route) => reply(route, 503, { code: "UNAVAILABLE" }),
    (route) => route.abort(),
  ];
  await page.goto("/#/diario");
  for (const fail of failures) {
    // Com a lista na tela não há pedido no caminho: a falha só pode cair na abertura que se confere.
    await expect(items(page)).toHaveCount(20);
    await next(page, "**/api/notes/search", fail);
    await page.reload();
    await expect(page.getByText("Não foi possível abrir o Diário")).toBeVisible();
    await expect(page.getByText("O Diário precisa de sinal")).toHaveCount(0);
    await button(page, "Tentar de novo").click();
    await expect(items(page)).toHaveCount(20);
  }
});

test("M4 • buscar de novo não desloca o botão nem a lista", async ({ page, context }) => {
  const farm = await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(20);
  const refresh = page.getByRole("button", { name: "Atualizar" });
  const places = async () => [
    (await refresh.boundingBox())?.y,
    (await items(page).first().boundingBox())?.y,
  ];
  const before = await places();
  const fresh = await hold(farm, page, "**/api/notes/search");
  await refresh.click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Buscando…");
  expect(await places()).toEqual(before);
  fresh.arrive();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Mostrando 20 de 45 anotações",
  );
  expect(await places()).toEqual(before);
});

test("M4 • em tela larga, a lista e a anotação ficam lado a lado", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(page.getByText("Escolha uma anotação para ler inteira.")).toBeVisible();
  const item = page.getByRole("link", { name: "Volta 3 no pasto." });
  await item.click();
  await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
  await expect(item).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("article").getByText("Volta 3 no pasto.")).toBeInViewport();
  await page.goBack();
  await expect(item).toBeFocused();
});

test("M4 • em tela larga, notas que chegam depois não tiram o foco da leitura aberta", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const farm = await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(20);
  const older = await hold(farm, page, "**/api/notes/search");
  await page.getByRole("button", { name: "Mostrar mais" }).click();
  await page.getByRole("link", { name: "Volta 19 no pasto." }).click();
  const title = page.getByRole("heading", { name: "Anotação livre" });
  await expect(title).toBeFocused();
  older.arrive();
  await expect(items(page)).toHaveCount(40);
  await expect(title).toBeFocused();
});
