import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { type Farm, hold, listed, next, refuse, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { reserve } from "./farm-moves.js";
import { now, offerB, type QuoteInput, reference } from "./farm-quotes.js";
import { button, go, hides, looksLocked, title } from "./screen.js";

// F17-CA11 a CA14: praça e qualidade de um lote já aberto, com a API simulada.
test.describe.configure({ timeout: 60_000 });

const question = "O que falta ou está errado?";
const open = "Há venda em aberto neste lote";
const path = "**/corrections";
const sheet = (id: string) => `#/lotes/${id}`;
const form = (id: string) => `#/lotes/${id}/dados`;
const serra = "00000000-0000-4000-8000-000000000340";

const link = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
const quality = (page: Page) => page.getByLabel("Qualidade", { exact: true });
const market = (page: Page) => page.getByLabel("Praça de venda", { exact: true });
const reason = (page: Page) => page.getByLabel("Motivo da correção", { exact: true });
const details = (page: Page) => page.locator(".lot-details dd");
const numbers = (page: Page) => page.locator(".lot-number");
const priced = (page: Page) => page.locator(".simulation-reference");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });

type Known = { quality?: string; market?: string };
type Start = Known & { hash?: string; quotes?: QuoteInput[] };

/** A gestão às 16h35 de 8 de junho, com 80 sacas livres na serra e o que já se sabe do lote. */
async function start(context: BrowserContext, page: Page, { hash, quotes, ...known }: Start = {}) {
  await context.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], "gestao");
  const { quality, market } = known;
  farm.lots.add(
    {
      label: "Conilon da serra",
      definition: { product: "coffee", unit: "bag60kg", ...(quality && { quality }) },
      opening: { day: "2026-06-01", quantity: "80", unit: "bag60kg" },
      ...(market && { market }),
    },
    serra,
  );
  farm.quotes.keep(...(quotes ?? [reference]));
  await page.goto(`/${hash ?? form(serra)}`);
  return farm;
}
const lotOf = (farm: Farm, id = serra) => {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot) throw new Error("Falta o lote.");
  return lot;
};
const writes = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/corrections"));
const bodies = (farm: Farm) => writes(farm).map(({ body }) => JSON.parse(body ?? ""));
/** O lote inteiro e tudo o que a praça e a qualidade não podem mexer. */
const kept = (farm: Farm, id = serra) => JSON.stringify([lotOf(farm, id), others(farm, id)]);
function others(farm: Farm, id = serra) {
  const { physical, reserved, free, availableToSell, opening } = lotOf(farm, id);
  const { lots, entries, finance, sales } = farm;
  return JSON.stringify([
    { physical, reserved, free, availableToSell, opening },
    lots.history.get(id),
    entries,
    finance,
    sales,
  ]);
}

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });
/** Muda o próximo pedido no caminho, para a recusa vir do servidor e não do campo. */
const alter = (page: Page, change: object) =>
  next(page, path, (route) =>
    route.fallback({ postData: { ...route.request().postDataJSON(), ...change } }),
  );

test("F17-CA11 • completar a qualidade e a praça tira a referência de fora da soma e dá R$ 66.400, sem mexer no saldo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: `${sheet(serra)}/simular` });
  await expect(priced(page)).toContainText("0 de 1 lote calculado");
  await expect(priced(page)).toContainText("Fora da soma");
  await expect(priced(page)).toContainText("No lote: não informada.");
  await expect(priced(page)).not.toContainText("R$ 66.400");
  const before = others(farm);

  await link(page, "Informar a qualidade e a praça no lote").click();
  await expect(title(page, question)).toBeFocused();
  await expect(page.getByRole("main")).toContainText("Conilon da serra");
  await quality(page).fill(" Tipo A ");
  await market(page).fill("Interior do ES");
  // Nada foi trocado: ninguém pergunta o motivo.
  await expect(reason(page)).toHaveCount(0);
  const sending = await hold(farm, page, path);
  await tapTwice(page, "Guardar");
  await expect(button(page, "Guardando…")).toBeVisible();
  // O que já foi enviado não muda no caminho, e o campo mostra que está travado.
  await looksLocked(market(page));
  await market(page).press("x");
  await expect(market(page)).toHaveValue("Interior do ES");
  sending.arrive();

  await expect(page).toHaveURL(new RegExp(`${sheet(serra)}$`));
  await expect(notice(page, "Dados do lote guardados")).toContainText(
    "A qualidade é “Tipo A”. A praça é “Interior do ES”.",
  );
  await expect(details(page)).toHaveText(["Tipo A", "Interior do ES"]);
  await expect(numbers(page)).toHaveText(["80", "0", "80"]);
  await expect(page.locator(".lot-history li")).toHaveCount(1);
  expect(bodies(farm)).toEqual([
    { expectedVersion: 1, quality: "Tipo A", market: "Interior do ES" },
  ]);
  expect(others(farm)).toBe(before);

  await link(page, "Simular venda").click();
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 66.400");
  await expect(priced(page)).not.toContainText("Fora da soma");
});

test("F17-CA11 • a ficha diz o que falta em cada lote, e só o café tem qualidade", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: sheet(lots.tank1) });
  for (const [id, told] of [
    [lots.tank1, "Informar a praça"],
    [lots.steers, "Informar a praça"],
  ] as const) {
    await go(page, sheet(id), "Lote");
    await link(page, told).click();
    await expect(title(page, question)).toBeVisible();
    await expect(quality(page)).toHaveCount(0);
    await market(page).fill("Interior do ES");
    await button(page, "Guardar").click();
    await expect(notice(page, "Dados do lote guardados")).toContainText(
      "A praça é “Interior do ES”.",
    );
    await expect(details(page).last()).toHaveText("Interior do ES");
    await expect(link(page, "Corrigir a praça")).toBeVisible();
    expect(lotOf(farm, id)).toMatchObject({ market: "Interior do ES", version: 2 });
  }
  await go(page, sheet(serra), "Lote");
  await expect(link(page, "Informar a qualidade e a praça")).toBeVisible();
  await go(page, sheet(lots.bags), "Lote");
  await expect(link(page, "Corrigir a qualidade ou a praça")).toBeVisible();
});

test("F17-CA11 • qualidade em um lote de leite é recusada pelo servidor, com 0 mudanças", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: form(lots.tank1) });
  await market(page).fill("Interior do ES");
  const before = kept(farm, lots.tank1);
  await alter(page, { quality: "Tipo A" });
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("O lote não mudou");
  await expect(refused(page)).toContainText("Nada foi guardado.");
  await expect(refused(page)).not.toContainText("venda");
  await expect(market(page)).toHaveValue("Interior do ES");
  expect(kept(farm, lots.tank1)).toBe(before);
});

test("F17-CA11 • a oferta que não serve por falta da praça leva ao lote, e não a cadastrar outra oferta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    quality: "Tipo A",
    quotes: [offerB],
    hash: `${sheet(serra)}/simular`,
  });
  const [offer] = farm.quotes.items;
  await page.getByLabel("Oferta A", { exact: true }).selectOption(offer?.id ?? "");
  await button(page, "Calcular").click();
  await expect(page.locator(".simulation-lacks")).toContainText("No lote: não informada.");
  await expect(link(page, "Cadastrar oferta atualizada")).toHaveCount(0);
  await link(page, "Informar a praça no lote").first().click();
  await market(page).fill("Interior do ES");
  await button(page, "Guardar").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible();
  await link(page, "Simular venda").click();
  // A oferta escolhida antes continua escolhida, e agora tem conta.
  await expect(page.locator("tr.net td > span:last-child > span:first-child")).toHaveText([
    "R$ 66.000",
  ]);
  await expect(page.locator(".simulation-lacks")).toHaveCount(0);
});

test("F17-CA12 • “Interor do ES” vira “Interior do ES” com motivo; sem ele, ou em branco, nada é enviado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    quality: "Tipo A",
    market: "Interor do ES",
    hash: sheet(serra),
  });
  const before = kept(farm);
  await link(page, "Corrigir a qualidade ou a praça").click();
  await expect(quality(page)).toHaveValue("Tipo A");
  await expect(market(page)).toHaveValue("Interor do ES");
  await expect(reason(page)).toHaveCount(0);
  await button(page, "Guardar").click();
  await expect(quality(page)).toBeFocused();
  await expect(quality(page)).toHaveAccessibleDescription(/Nada mudou ainda/);

  await market(page).fill("");
  await reason(page).selectOption({ label: "O texto estava errado" });
  await button(page, "Guardar").click();
  await expect(market(page)).toBeFocused();
  await expect(market(page)).toHaveAccessibleDescription(/não volta a ficar em branco/);

  await reason(page).selectOption({ label: "Escolha o motivo" });
  await market(page).fill("Interior do ES");
  await expect(reason(page)).toHaveAccessibleDescription(/A praça era “Interor do ES”/);
  await button(page, "Guardar").click();
  await expect(reason(page)).toBeFocused();
  await expect(reason(page)).toHaveAccessibleDescription(/Escolha o motivo da correção/);
  expect(writes(farm)).toEqual([]);
  expect(kept(farm)).toBe(before);

  await reason(page).selectOption({ label: "O texto estava errado" });
  await button(page, "Guardar").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible();
  await expect(details(page)).toHaveText(["Tipo A", "Interior do ES"]);
  expect(bodies(farm)).toEqual([
    { expectedVersion: 1, market: "Interior do ES", reason: "wrong_text" },
  ]);
});

test("F17-CA12 • sem o motivo no pedido, o servidor recusa com 0 mudanças e a tela diz o que falta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A", market: "Interor do ES" });
  const before = kept(farm);
  await market(page).fill("Interior do ES");
  await reason(page).selectOption({ label: "Outro motivo" });
  await alter(page, { reason: undefined });
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("O lote não mudou");
  await expect(refused(page)).toContainText("Falta o motivo da correção. Nada foi guardado.");
  await expect(market(page)).toHaveValue("Interior do ES");
  expect(kept(farm)).toBe(before);
});

test("F17-CA12 • com venda em aberto a correção é recusada e a tela diz por quê; o que falta ainda entra, e a entrega libera", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { market: "Interor do ES", hash: sheet(lots.bags) });
  reserve(farm, serra, "20");
  await go(page, form(serra), question);
  const waiting = page.locator(".notice").filter({ hasText: "Reservado" });
  await expect(waiting).toContainText(open);
  await expect(waiting).toContainText(/Reservado: 20\ssacas de 60\skg/);
  await expect(waiting).toContainText(
    "A praça só muda depois da entrega ou do encerramento da venda.",
  );
  await expect(link(page, "Ver as vendas")).toHaveAttribute("href", "#/vendas");

  const before = kept(farm);
  await market(page).fill("Interior do ES");
  await reason(page).selectOption({ label: "O texto estava errado" });
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText(open);
  await expect(refused(page)).toContainText("Nada foi guardado.");
  await expect(market(page)).toHaveValue("Interior do ES");
  expect(kept(farm)).toBe(before);

  // Completar a qualidade não espera a venda.
  await market(page).fill("Interor do ES");
  await quality(page).fill("Tipo A");
  await button(page, "Guardar").click();
  await expect(details(page)).toHaveText(["Tipo A", "Interor do ES"]);
  await expect(numbers(page)).toHaveText(["80", "20", "60"]);

  reserve(farm, serra, "0");
  await go(page, form(serra), question);
  await expect(page.getByText(open)).toHaveCount(0);
  await market(page).fill("Interior do ES");
  await reason(page).selectOption({ label: "O texto estava errado" });
  await button(page, "Guardar").click();
  await expect(details(page)).toHaveText(["Tipo A", "Interior do ES"]);
});

test("F17-CA13 • duas abas na mesma versão dão uma mudança e um conflito; relido, o texto da segunda ainda está lá", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A" });
  await expect(market(page)).toHaveValue("");
  const other = await context.newPage();
  await other.goto(`/${form(serra)}`);
  await market(other).fill("Vitória");

  await market(page).fill("Colatina");
  await button(page, "Guardar").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible();
  await button(other, "Guardar").click();
  await expect(refused(other)).toContainText("O lote não mudou");
  await expect(refused(other)).toContainText(
    "Alguém mexeu neste lote depois que você abriu esta tela.",
  );
  expect(lotOf(farm)).toMatchObject({ market: "Colatina", version: 2 });

  await button(other, "Reler o lote").click();
  await expect(notice(other, "O lote foi lido de novo.")).toBeVisible();
  await expect(market(other)).toHaveValue("Vitória");
  // Agora há um valor no lugar do vazio, e trocá-lo pede motivo.
  await expect(reason(other)).toHaveAccessibleDescription(/A praça era “Colatina”/);
  await reason(other).selectOption({ label: "Faltava informação" });
  await button(other, "Guardar").click();
  await expect(notice(other, "Dados do lote guardados")).toContainText("A praça é “Vitória”.");
  expect(bodies(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([1, 1, 2]);
  expect(lotOf(farm)).toMatchObject({ market: "Vitória", version: 3 });
});

test("F17-CA13 • a conta aberta na versão de antes recebe conflito e pede Rever simulação", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    quality: "Tipo A",
    market: "Interior do ES",
    hash: `${sheet(serra)}/simular`,
  });
  await expect(priced(page)).toContainText("R$ 66.400");
  const other = await context.newPage();
  await other.goto(`/${form(serra)}`);
  await market(other).fill("Colatina");
  await reason(other).selectOption({ label: "O texto estava errado" });
  await button(other, "Guardar").click();
  await expect(notice(other, "Dados do lote guardados")).toBeVisible();

  await button(page, "Ajustar simulação").click();
  await button(page, "Calcular").click();
  await expect(page.getByRole("alert")).toContainText("Um lote mudou");
  await expect(page.getByText("R$ 66.400")).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("No lote: Colatina. No preço: Interior do ES.");
  // A praça está preenchida: o caminho é conferir, e não informar.
  await expect(link(page, "Conferir a praça do lote")).toHaveAttribute("href", form(serra));
  expect(lotOf(farm).reserved).toBe("0");
});

test("F17-CA13 • com a resposta perdida, repetir o envio, mesmo com o lote relido, guarda uma vez só", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A", market: "Interor do ES" });
  await market(page).fill("Interior do ES");
  await reason(page).selectOption({ label: "O texto estava errado" });
  const lost = await hold(farm, page, path);
  await button(page, "Guardar").click();
  await expect(button(page, "Guardando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Reler o lote").click();
  await expect(notice(page, "O lote foi lido de novo.")).toBeVisible();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible();
  const [first, second, ...more] = writes(farm);
  expect(more).toEqual([]);
  expect(second).toEqual(first);
  expect(lotOf(farm)).toMatchObject({ market: "Interior do ES", version: 2 });
});

test("F17-CA13 • outro texto depois da resposta perdida não entra por cima do primeiro envio", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A" });
  await market(page).fill("Colatina");
  const lost = await hold(farm, page, path);
  await button(page, "Guardar").click();
  await expect(button(page, "Guardando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await market(page).fill("Vitória");
  await button(page, "Tentar de novo").click();
  await expect(refused(page)).toContainText("O primeiro envio tinha chegado");
  await expect(refused(page)).toContainText("O que está na tela agora não foi.");
  await expect(button(page, "Reler o lote")).toHaveCount(0);
  expect(lotOf(farm)).toMatchObject({ market: "Colatina", version: 2 });
  await link(page, "Ver o lote").click();
  await expect(details(page)).toHaveText(["Tipo A", "Colatina"]);
});

test("F17-CA14 • sem sinal ou com o sistema fora do ar nada fica na fila, e a mesma chave guarda uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A" });
  await market(page).fill("Interior do ES");
  await next(page, path, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("O lote não mudou");
  await expect(refused(page)).toContainText("O sistema está fora do ar.");
  await farm.signal(false);
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(market(page)).toHaveValue("Interior do ES");
  expect(await itemsOf(page)).toEqual([]);
  expect(writes(farm)).toEqual([]);
  expect(lotOf(farm)).not.toHaveProperty("market");
  await farm.signal(true);
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Dados do lote guardados")).toBeVisible();
  expect(writes(farm)).toHaveLength(1);
  expect(lotOf(farm)).toMatchObject({ market: "Interior do ES", version: 2 });
});

test("F17-CA14 • o campo não abre esta tela, nada é pedido por ele, e o servidor responde 403 com 0 mudanças", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/");
  await expect(link(page, /, conta$/)).toBeVisible();
  await listed(page, farm);
  const asked = farm.calls.length;
  for (const hash of [form(lots.bags), form(lots.tank1)]) {
    await go(page, hash, "Esta tela é da gestão");
    await hides(page, ["Conilon beneficiado", "Interior do ES", "Tipo A", "Praça de venda"]);
  }
  expect(farm.calls.slice(asked).filter(({ path }) => !path.endsWith("/session"))).toEqual([]);

  const before = kept(farm, lots.bags);
  const status = await page.evaluate(async (path) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const headers = {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrf,
      "Idempotency-Key": crypto.randomUUID(),
    };
    const body = JSON.stringify({ expectedVersion: 1, market: "Colatina", reason: "other" });
    return (await fetch(path, { method: "POST", headers, body })).status;
  }, `/api/lots/${lots.bags}/corrections`);
  expect(status).toBe(403);
  expect(kept(farm, lots.bags)).toBe(before);
});

test("F17-CA14 • quem perdeu o papel no meio vê que não pode guardar, sem convite para reler", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A" });
  await market(page).fill("Interior do ES");
  const { status, body } = refuse(403, "FORBIDDEN");
  await next(page, path, (route) => reply(route, status, body));
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("O lote não mudou");
  await expect(refused(page)).toContainText("Este acesso não tem permissão para guardar isto.");
  await expect(button(page, "Reler o lote")).toHaveCount(0);
  expect(lotOf(farm)).not.toHaveProperty("market");
});

test("F17-CA11 • abrindo, com falha e com lote que não existe, a tela diz o que houve; quem sai e volta acha o que escreveu", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { quality: "Tipo A", hash: "#/hoje" });
  const reading = await hold(farm, page, `**/api/lots/${serra}`);
  await go(page, form(serra), question);
  await expect(notice(page, "Abrindo o lote…")).toBeVisible();
  await expect(button(page, "Guardar")).toHaveCount(0);
  reading.lose();
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir o lote");
  await button(page, "Tentar de novo").click();
  await market(page).fill("Colatina");
  await go(page, "#/hoje", "Hoje");
  await go(page, form(serra), question);
  await expect(market(page)).toHaveValue("Colatina");
  await page.reload();
  await expect(market(page)).toHaveValue("");
  await go(page, form(serra.replace("0340", "0999")), question);
  await expect(page.getByRole("alert")).toContainText("Este lote não está disponível");
  expect(writes(farm)).toEqual([]);
});
