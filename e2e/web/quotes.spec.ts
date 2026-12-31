import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, park, refuse, reply, simulate, type Who } from "./farm.js";
import {
  expired,
  many,
  now,
  type Offer,
  offerA,
  offerB,
  type QuoteInput,
  reference,
  story,
  unverified,
} from "./farm-quotes.js";
import { button, go, hides, looksFree, looksLocked, title } from "./screen.js";

// Preços e ofertas com a API simulada. As regras do servidor se provam nos testes da API.
test.describe.configure({ timeout: 60_000 });

const search = "**/api/quotes/search";
const sources = [
  "https://cccv.org.br/cotacao/",
  "https://incaper.es.gov.br/mercado-agricola",
  "https://incaper.es.gov.br/sispreco",
];

/** Abre uma tela de Preços às 16h35 de 8 de junho, com estes preços já guardados. */
async function visit(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "gestao", quotes = [], hash = "#/precos" } = start;
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  farm.quotes.keep(...quotes);
  await page.goto(`/${hash}`);
  return farm;
}
type Start = { who?: Who; quotes?: QuoteInput[]; hash?: string };

const pathOf = (kind: "save" | "search") => `POST /api/quotes${kind === "save" ? "" : "/search"}`;
const asked = (farm: Farm, kind: "save" | "search") =>
  farm.calls
    .filter(({ path }) => path === pathOf(kind))
    .map(({ key, body }) => ({ key, body: JSON.parse(body ?? "") }));

const part = (page: Page, name: "Referências" | "Ofertas") => page.getByRole("region", { name });
const items = (where: Page | Locator) => where.locator(".quote");
const item = (page: Page, text: string) => items(page).filter({ hasText: text });
const status = (page: Page) => page.locator(".asked");
/** O aviso de que a consulta não trouxe preço publicado. */
const missing = (page: Page) => part(page, "Referências").locator(".missing");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
/** O valor escrito ao lado de um nome, em Condições. */
const term = (where: Locator, name: string) =>
  where.locator("dl > div").filter({ has: where.page().getByText(name, { exact: true }) });

/** Todo endereço fora do servidor do teste que o navegador procurou. */
function watch(context: BrowserContext, origin = "") {
  const outside: string[] = [];
  context.on("request", (request) => {
    if (/^(http|ws)/.test(request.url()) && !request.url().startsWith(origin))
      outside.push(request.url());
  });
  return outside;
}

/** Os links da página que saem do aplicativo. */
const leaving = (page: Page) =>
  page
    .locator("a[href]")
    .evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).href).filter((to) => !to.includes("/#/")),
    );

/** O obrigatório de uma oferta simples, na ordem da tela. */
async function fillOffer(page: Page, { buyerAlias, price, paymentSchedule }: Offer = offerA) {
  await label(page, "Comprador").fill(buyerAlias);
  await pick(page, "Café");
  await label(page, "Preço por saca de 60 kg").fill(String(price.unitPriceCents / 100));
  await label(page, "Categoria").fill("Conilon beneficiado");
  await label(page, "Vale até").fill("2026-06-10");
  for (const [index, { dueOn, shareBps }] of paymentSchedule.entries()) {
    if (index) await button(page, "Mais uma parcela").click();
    await page.locator(`#due-${index + 1}`).fill(dueOn);
    await page.locator(`#share-${index + 1}`).fill(String(shareBps / 100));
  }
  await label(page, "Praça").fill("Interior do ES");
  await label(page, "Origem").fill("Telefone");
  await label(page, "Condições de qualidade").fill("Lote A, mesma qualidade");
}

test("F16-CA1 • sem preços, a gestão vê as 3 fontes do ES e pode informar referência ou oferta", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = watch(context, baseURL);
  const farm = await visit(page, context);
  await expect(page.getByText("Ainda não há preços guardados")).toBeVisible();
  await expect(missing(page)).toHaveText("Sem referência");
  await expect(status(page)).toHaveText("Nenhum preço, de 9 de maio a 8 de julho.");
  await expect(page.getByText("copie à mão")).toBeVisible();
  expect(await leaving(page)).toEqual(sources);
  for (const to of sources) {
    const link = page.locator(`a[href="${to}"]`);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noreferrer");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  }
  await expect(page.getByRole("link", { name: "Nova oferta" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nova referência" })).toBeVisible();
  expect(asked(farm, "search").map(({ body }) => body)).toEqual([
    { from: "2026-05-09", to: "2026-07-08", limit: 20 },
  ]);
  expect(outside).toEqual([]);
});

test("F16-CA2 e CA7 • só com o teclado, a gestão guarda a referência do dia, sem comprador e sem venda", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { quotes: [offerB] });
  await expect(items(page)).toHaveCount(1);
  await expect(missing(page)).toHaveText(
    "Sem referênciaCopie um preço em Nova referência. As ofertas continuam abaixo.",
  );
  await page.getByRole("link", { name: "Nova referência" }).focus();
  await page.keyboard.press("Enter");
  await expect(title(page, "Nova referência")).toBeFocused();
  await expect(label(page, "Comprador")).toHaveCount(0);

  const { keyboard } = page;
  /** Anda até o próximo campo, na ordem do teclado, e escreve nele. */
  async function type(field: Locator, text: string) {
    await keyboard.press("Tab");
    await expect(field).toBeFocused();
    await keyboard.type(text);
  }
  /** Cada data tem partes para o teclado. Passa por todas. */
  async function leaveDay(day: Locator) {
    do await keyboard.press("Tab");
    while (await day.evaluate((field) => document.activeElement === field));
  }
  await keyboard.press("Tab");
  await keyboard.press("Space");
  await expect(page.getByRole("radio", { name: "Café" })).toBeChecked();
  await type(label(page, "Preço por saca de 60 kg"), "830");
  await type(label(page, "Categoria"), "Conilon beneficiado");
  await keyboard.press("Tab");
  await expect(label(page, "Dia do preço")).toBeFocused();
  await leaveDay(label(page, "Dia do preço"));
  await expect(page.getByRole("radio", { name: "Vale até um dia" })).toBeFocused();
  // Dia e mês iguais, porque a ordem deles no campo muda com a língua do navegador.
  await type(label(page, "Vale até"), "07072026");
  await expect(label(page, "Vale até")).toHaveValue("2026-07-07");
  await leaveDay(label(page, "Vale até"));
  await expect(label(page, "Praça")).toBeFocused();
  await keyboard.type("Interior do ES");
  await type(label(page, "Origem"), "Referência fictícia ES");
  await type(label(page, "Condições de qualidade"), "Lote A, mesma qualidade");
  await type(label(page, "Qualidade do lote, se souber"), "Tipo A");
  await keyboard.press("Enter");

  await expect(title(page, "Preços e ofertas")).toBeVisible();
  const kept = items(part(page, "Referências"));
  await expect(kept).toHaveCount(1);
  await expect(missing(page)).toHaveCount(0);
  await expect(kept).toBeFocused();
  await expect(kept).toBeInViewport();
  // Fica fora do conteúdo da tela, para continuar na página quando ela troca.
  await expect(page.getByRole("status").filter({ hasText: "guardada" })).toHaveText(
    "Referência guardada. Conilon beneficiado, R$ 830 por saca de 60 kg.",
  );
  await expect(kept).toContainText("R$ 830 por saca de 60 kg");
  await expect(kept).toContainText("Valendo");
  await expect(kept).toContainText("Preço de 8 de junho. Vale até 7 de julho.");
  await expect(kept).toContainText("Consulta em 8 de junho, 16h35.");
  await expect(kept).not.toContainText("Comprador");
  await expect(items(part(page, "Ofertas"))).toHaveCount(1);
  expect(asked(farm, "save").map(({ body }) => body)).toEqual([
    { ...reference, validThrough: "2026-07-07" },
  ]);
  expect(farm.calls.filter(({ path }) => /sales|comparisons/.test(path))).toEqual([]);
});

test("F16-CA3 • a busca por café, dia e comprador A traz só a oferta dele, e a nova preserva a anterior", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, {
    quotes: [reference, offerB, expired, unverified],
    hash: "#/precos/oferta",
  });
  await fillOffer(page);
  await label(page, "Qualidade do lote, se souber").fill("Tipo A");
  for (const name of ["Frete", "Comissão", "Bônus", "Descontos"])
    await expect(label(page, name)).toHaveValue("unknown");
  await label(page, "Frete").selectOption("Por fora");
  await label(page, "Valor do frete").fill("1.600");
  await label(page, "Comissão").selectOption("Por fora");
  await label(page, "Comissão, em %").fill("1");
  await label(page, "Bônus").selectOption("Não tem");
  await button(page, "Guardar oferta").click();
  await expect(page.locator(".fresh")).toContainText("Guardada agora");
  const unknown = { label: "Descontos", charge: { status: "unknown" } };
  expect(asked(farm, "save").map(({ body }) => body)).toEqual([
    { ...offerA, discounts: [unknown] },
  ]);

  await button(page, "Filtros").click();
  await label(page, "De").fill("2026-06-01");
  await label(page, "Até").fill("2026-06-08");
  await pick(page, "Café");
  await label(page, "Comprador").fill("a");
  await button(page, "Buscar").click();
  await expect(status(page)).toHaveText(
    "1 preço, de 1º de junho a 8 de junho. Só café. Só do comprador a.",
  );
  await expect(items(page)).toHaveCount(1);
  await expect(missing(page)).toHaveText(
    "Sem referênciaCom um comprador na consulta, aparecem só as ofertas.",
  );
  expect(asked(farm, "search").at(-1)?.body).toEqual({
    from: "2026-06-01",
    to: "2026-06-08",
    limit: 20,
    product: "coffee",
    buyerAlias: "a",
  });
  const first = item(page, "R$ 840");
  await first.locator("summary").click();
  await expect(term(first, "Pagamento")).toHaveText(
    "Pagamento60% em 8 de julho 40% em 7 de agosto",
  );
  await expect(term(first, "Frete")).toHaveText("FretePor fora, R$ 1.600");
  await expect(term(first, "Comissão")).toHaveText("ComissãoPor fora, 1% da venda");
  await expect(term(first, "Bônus")).toHaveText("BônusNão tem");
  await expect(term(first, "Descontos")).toHaveText("DescontosNão informado");

  // A consulta continua como estava, e a proposta nova entra ao lado da outra.
  await page.getByRole("link", { name: "Nova oferta" }).click();
  await expect(label(page, "Comprador")).toHaveValue("");
  await fillOffer(page, { ...offerB, buyerAlias: "A" });
  await button(page, "Guardar oferta").click();
  await expect(items(page)).toHaveCount(2);
  await expect(item(page, "R$ 825")).toBeFocused();
  await expect(item(page, "R$ 840")).toHaveCount(1);
  await expect(status(page)).toHaveText(
    "2 preços, de 1º de junho a 8 de junho. Só café. Só do comprador a.",
  );
  expect(farm.quotes.items).toHaveLength(6);
});

test("F16-CA3 e CA5 • período ao contrário não sai da tela, e falha ou recusa guarda filtros e lista", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { quotes: [offerA, offerB, expired] });
  await expect(items(page)).toHaveCount(3);
  await button(page, "Filtros").click();
  await label(page, "De").fill("2026-06-08");
  await label(page, "Até").fill("2026-06-01");
  await label(page, "Comprador").fill("Antônio");
  await button(page, "Buscar").click();
  await expect(label(page, "Até")).toBeFocused();
  await expect(label(page, "Até")).toHaveAccessibleDescription(
    "O último dia não pode ser antes de 8 de junho.",
  );
  expect(asked(farm, "search")).toHaveLength(1);

  await label(page, "De").fill("2026-06-01");
  await label(page, "Até").fill("2026-06-08");
  const answers = [
    [400, "INVALID_INPUT", "O sistema não aceitou esta consulta"],
    [503, "UNAVAILABLE", "Preços da consulta anterior, às 16h35"],
  ] as const;
  for (const [code, reason, told] of answers) {
    await next(page, search, (route) => {
      const { status, body } = refuse(code, reason);
      return reply(route, status, body);
    });
    await button(page, "Buscar").click();
    await expect(page.getByText(told)).toBeVisible();
    await expect(items(page)).toHaveCount(3);
    await expect(label(page, "De")).toHaveValue("2026-06-01");
    await expect(label(page, "Até")).toHaveValue("2026-06-08");
    await expect(label(page, "Comprador")).toHaveValue("Antônio");
  }
  await button(page, "Tentar de novo").click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("Comprador Antônio");
});

test("F16-CA4 • 99%, preço negativo e validade anterior não saem da tela, e dois toques com resposta perdida dão 1 oferta", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/precos/oferta" });
  const sixty = { dueOn: "2026-07-08", shareBps: 6000 };
  await fillOffer(page, {
    ...offerA,
    paymentSchedule: [sixty, { dueOn: "2026-08-07", shareBps: 3900 }],
  });
  // O litro não existe para o café, nem como escolha.
  await expect(page.getByRole("group", { name: "Preço por" })).toHaveCount(0);
  await expect(page.locator(".shares")).toContainText("Total: 99% Falta 1%.");
  const save = button(page, "Guardar oferta");
  const share = page.locator("#share-2");
  await save.click();
  await expect(share).toBeFocused();
  await expect(share).toHaveAccessibleDescription("As parcelas somam 99%. Falta 1%.");

  await label(page, "Preço por saca de 60 kg").fill("-840");
  await label(page, "Vale até").fill("2026-06-07");
  await save.click();
  await expect(label(page, "Preço por saca de 60 kg")).toBeFocused();
  await expect(
    page.getByText("Confira 3 campos: Preço, Vale até e Parte da 2ª parcela."),
  ).toBeVisible();
  expect(asked(farm, "save")).toEqual([]);

  await label(page, "Preço por saca de 60 kg").fill("840");
  await label(page, "Vale até").fill("2026-06-10");
  await share.fill("40");
  await expect(page.locator(".shares")).toContainText("Total: 100% Fechou 100%.");
  const answer = await hold(farm, page, "**/api/quotes");
  await save.dblclick();
  await expect(button(page, "Guardando…")).toBeVisible();
  // O que está a caminho não muda. Se mudasse, a diferença sumiria sem aviso quando desse certo.
  await looksLocked(share);
  await looksLocked(label(page, "Frete"));
  await share.press("End");
  await share.pressSequentially("5");
  await expect(share).toHaveValue("40");
  // O botão que mexe nos campos também espera. O teclado chega a ele e nada muda.
  await button(page, "Mais uma parcela").press("Enter");
  await expect(page.locator(".couple")).toHaveCount(2);
  answer.lose();
  await expect(page.getByText("Ainda não há confirmação")).toBeVisible();
  await looksFree(share);
  await looksFree(label(page, "Frete"));
  await expect(share).toHaveValue("40");
  // Ir à lista e voltar não troca a chave do envio.
  await go(page, "#/precos", "Preços e ofertas");
  await expect(items(page)).toHaveCount(1);
  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(share).toHaveValue("40");
  await save.dblclick();
  await expect(items(page)).toHaveCount(1);
  await expect(page.locator(".saved")).toContainText("Oferta guardada");
  const [first, second, ...others] = asked(farm, "save");
  expect(others).toEqual([]);
  expect(first?.key).toBeTruthy();
  expect(second).toEqual(first);
  expect(farm.quotes.items).toHaveLength(1);
});

test("F16-CA4 • parcela antes do dia da oferta para no campo dela, e no mesmo dia é guardada", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/precos/oferta" });
  await fillOffer(page);
  const second = page.locator("#due-2");
  await second.fill("2026-06-07");
  await button(page, "Guardar oferta").click();
  await expect(second).toBeFocused();
  await expect(second).toHaveAccessibleDescription(
    "O pagamento não pode ser antes do dia da oferta, 8 de junho.",
  );
  await expect(page.locator("#due-1")).not.toHaveAttribute("aria-invalid", "true");
  await expect(second).toHaveValue("2026-06-07");
  await expect(page.locator("#share-2")).toHaveValue("40");
  await expect(label(page, "Comprador")).toHaveValue("A");
  expect(asked(farm, "save")).toEqual([]);

  await second.fill("2026-06-08");
  await expect(second).toHaveAccessibleDescription("");
  await button(page, "Guardar oferta").click();
  await expect(items(page)).toHaveCount(1);
  expect(farm.quotes.items[0]?.data).toMatchObject({
    paymentSchedule: [{ dueOn: "2026-07-08" }, { dueOn: "2026-06-08" }],
  });
});

test("F16-CA4 • mudar os dados depois de um envio que já tinha chegado não grava por cima", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/precos/oferta" });
  await fillOffer(page);
  const answer = await hold(farm, page, "**/api/quotes");
  await button(page, "Guardar oferta").click();
  answer.lose();
  await expect(page.getByText("Ainda não há confirmação")).toBeVisible();
  await label(page, "Preço por saca de 60 kg").fill("850");
  await button(page, "Guardar oferta").click();
  await expect(page.getByText("A oferta já tinha chegado")).toBeVisible();
  await button(page, "Ver na lista").click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("R$ 840");
  // O que a pessoa mudou continua escrito, e agora vira outra oferta.
  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(label(page, "Preço por saca de 60 kg")).toHaveValue("850");
  await button(page, "Guardar oferta").click();
  await expect(items(page)).toHaveCount(2);
});

test("F16-CA4 • oferta e referência começadas esperam quem foi a outra tela, e guardada a oferta volta em branco", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/precos/oferta" });
  await fillOffer(page);
  await go(page, "#/precos/referencia", "Nova referência");
  await label(page, "Origem").fill("Cooperativa");
  await go(page, "#/lotes", "Lotes");
  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(label(page, "Comprador")).toHaveValue("A");
  await expect(page.locator("#share-2")).toHaveValue("40");

  // A resposta se perde e a pessoa sai de Preços. Ao voltar, a mesma chave não grava duas vezes.
  const answer = await hold(farm, page, "**/api/quotes");
  await button(page, "Guardar oferta").click();
  answer.lose();
  await expect(page.getByText("Ainda não há confirmação")).toBeVisible();
  await go(page, "#/lotes", "Lotes");
  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(page.getByText("Ainda não há confirmação")).toBeVisible();
  await button(page, "Guardar oferta").click();
  await expect(items(page)).toHaveCount(1);
  const [first, second, ...others] = asked(farm, "save");
  expect(others).toEqual([]);
  expect(second).toEqual(first);
  expect(farm.quotes.items).toHaveLength(1);

  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(label(page, "Comprador")).toHaveValue("");
  await go(page, "#/precos/referencia", "Nova referência");
  await expect(label(page, "Origem")).toHaveValue("Cooperativa");
});

test("F16-CA4 • recusa por regra diz o mesmo com 400 ou 422 e guarda o que foi escrito", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/precos/oferta" });
  await fillOffer(page);
  const answers = [
    [400, "INVALID_INPUT"],
    [422, "INCOMPLETE_DATA"],
    [422, "INCOMPATIBLE_UNIT"],
    [422, "FUTURE_DAY"],
  ] as const;
  for (const [code, reason] of answers) {
    await next(page, "**/api/quotes", (route) => {
      const { status, body } = refuse(code, reason);
      return reply(route, status, body);
    });
    await button(page, "Guardar oferta").click();
    await expect(page.getByRole("alert")).toHaveText(
      "A oferta não foi guardadaO sistema não aceitou estes dados. O que você preencheu continua aqui. Confira datas, parcelas e unidade.",
    );
    await expect(label(page, "Comprador")).toHaveValue("A");
    await expect(page.locator("#share-2")).toHaveValue("40");
  }
  expect(farm.quotes.items).toEqual([]);
});

test("F16-CA5 • anterior, futuro, vencido e sem validade nunca se passam pelo preço de hoje", async ({
  page,
  context,
}) => {
  await visit(page, context, { quotes: story });
  await expect(status(page)).toHaveText("8 preços, de 9 de maio a 8 de julho.");
  const offers = part(page, "Ofertas");
  await expect(offers.locator("h3, .quote .subject > .strong")).toHaveText([
    "Comprador B",
    "Comprador A",
    "Comprador B",
    "Não valem hoje",
    "Comprador C",
    "Comprador Laticínio da serra",
    "Comprador Antônio",
  ]);
  await expect(item(page, "Comprador C")).toContainText("Ainda não vale");
  await expect(item(page, "Comprador Antônio")).toContainText("Vencida");
  await expect(item(page, "Comprador Antônio")).toContainText(
    "Preço anterior, de 3 de junho. Valeu até 5 de junho.",
  );
  const loose = item(page, "Laticínio");
  await expect(loose).toContainText("Sem validade conferida");
  await expect(loose).toContainText("Não serve como preço de hoje.");
  await loose.locator("summary").click();
  await expect(term(loose, "Frete")).toHaveText("FreteJá incluído no preço");
  await expect(term(loose, "Comissão")).toHaveText("ComissãoNão tem");
  await expect(term(loose, "Bônus")).toHaveText("BônusNão informado");
  await expect(term(loose, "Descontos")).toHaveText("DescontosAnálise do leite: Por fora, R$ 45");
  // Ainda vale, mas o mesmo comprador já fez outra depois. A de outro dia sem outra depois não muda.
  const old = item(page, "R$ 820");
  await expect(old).toContainText("Valendo");
  await expect(old.locator("strong", { hasText: "Preço anterior" })).toBeVisible();
  await expect(old).toContainText("Preço anterior, de 6 de junho. Vale até 10 de junho.");
  await expect(item(page, "Boi gordo")).toContainText("Preço de 5 de junho. Vale até 12 de junho.");
  await expect(item(page, "R$ 825")).toContainText("Preço de 8 de junho.");
  await expect(part(page, "Referências").locator("h3")).toHaveCount(0);
});

test("F16-CA5 • de duas ofertas do mesmo comprador no mesmo dia, só a guardada antes é a anterior", async ({
  page,
  context,
}) => {
  const morning = { ...offerB, price: { ...offerB.price, unitPriceCents: 82_000 } };
  const farm = await visit(page, context, { quotes: [morning, offerA] });
  await expect(items(page)).toHaveCount(2);
  // Enquanto é a única dele, a oferta da manhã não é anterior a nenhuma.
  await expect(item(page, "R$ 820")).toContainText("Preço de 8 de junho.");
  await expect(page.getByText("Preço anterior")).toHaveCount(0);

  farm.quotes.keep(offerB);
  await page.reload();
  await expect(items(page)).toHaveCount(3);
  await expect(item(page, "R$ 820")).toContainText(
    "Preço anterior, de 8 de junho. Vale até 10 de junho.",
  );
  await expect(item(page, "R$ 820")).toContainText("Valendo");
  await expect(item(page, "R$ 825")).toContainText("Preço de 8 de junho.");
  await expect(item(page, "R$ 840")).toContainText("Preço de 8 de junho.");
});

test("F16-CA5 • a segunda parte entra embaixo, e a falha dela guarda a primeira", async ({
  page,
  context,
}) => {
  await visit(page, context, { quotes: many });
  await expect(items(page)).toHaveCount(20);
  await expect(status(page)).toHaveText("Mostrando 20 preços, de 9 de maio a 8 de julho. Há mais.");
  await expect(missing(page)).toContainText("Nenhuma entre os preços que estão na tela.");
  await next(page, search, (route) => route.abort());
  await button(page, "Mostrar mais").click();
  await expect(page.getByText("Não foi possível mostrar mais")).toBeVisible();
  await expect(items(page)).toHaveCount(20);
  await button(page, "Tentar de novo").click();
  await expect(items(page)).toHaveCount(23);
  await expect(items(page).nth(20)).toBeFocused();
  await expect(status(page)).toHaveText("23 preços, de 9 de maio a 8 de julho.");
});

test("F16-CA6 e CA8 • a equipe vê só o aviso, sem fontes, preços ou pedidos", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = watch(context, baseURL);
  const farm = await visit(page, context, { who: "beto", quotes: story });
  for (const hash of ["#/precos", "#/precos/referencia", "#/precos/oferta"]) {
    await go(page, hash, "Esta tela é da gestão");
    expect(await leaving(page)).toEqual([]);
    // Nem a seta do celular leva a outra tela da gestão.
    await expect(
      page.locator('a[href^="#/lotes"], a[href^="#/precos"], a[href="#/hoje"]'),
    ).toHaveCount(0);
    await hides(page, ["R$", "Antônio", "Laticínio", "Referência fictícia", "CCCV", "Sispreço"]);
  }
  expect(farm.calls.filter(({ path }) => path.includes("quotes"))).toEqual([]);
  expect(outside).toEqual([]);
});

test("F16-CA6 • filtro e apelido não vão para endereço, título, histórico ou guarda do navegador", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = watch(context, baseURL);
  await visit(page, context, { quotes: story });
  await expect(items(page)).toHaveCount(story.length);
  const entries = await page.evaluate(() => history.length);
  await button(page, "Filtros").click();
  await pick(page, "Café");
  await label(page, "Comprador").fill("Antônio");
  await button(page, "Buscar").click();
  await expect(items(page)).toHaveCount(1);
  const left = await page.evaluate(async () => {
    const names = [
      ...(await caches.keys()),
      ...(await indexedDB.databases()).map(({ name }) => name),
    ];
    return {
      entries: history.length,
      text: JSON.stringify([
        location.href,
        document.title,
        history.state,
        { ...localStorage },
        { ...sessionStorage },
        document.cookie,
        names,
      ]),
    };
  });
  expect(left.entries).toBe(entries);
  expect(left.text).not.toMatch(/ant[oôö]nio|coffee|caf[eé]|2026-0/i);
  expect(await leaving(page)).toEqual(sources);
  expect(outside).toEqual([]);
});

test("F16-CA9 • o que parece endereço ou código continua texto, sem link e sem consulta", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = watch(context, baseURL);
  const lures = {
    source: "https://exemplo.invalid/preco?a=1",
    market: "www.exemplo.invalid",
    category: "[café](https://exemplo.invalid)",
    conditions: "<img src=https://exemplo.invalid/foto.png onerror=alert(1)>",
    quality: "javascript:alert(1)",
  };
  await visit(page, context, {
    quotes: [
      { ...reference, ...lures },
      { ...offerA, ...lures, buyerAlias: '<a href="//exemplo.invalid">A</a>' },
    ],
  });
  await expect(items(page)).toHaveCount(2);
  for (const summary of await page.locator("summary").all()) await summary.click();
  for (const text of Object.values(lures))
    await expect(items(page).first().getByText(text).first()).toBeVisible();
  await expect(items(page).last()).toContainText('Comprador <a href="//exemplo.invalid">A</a>');
  expect(await leaving(page)).toEqual(sources);
  await expect(items(page).locator("a, img")).toHaveCount(0);
  expect(outside).toEqual([]);
});

test("F16-CA7 • girar guarda o texto, o cursor e o foco no formulário e a posição na lista", async ({
  page,
  context,
}) => {
  const turns = [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ];
  await visit(page, context, { quotes: many, hash: "#/precos/oferta" });
  await fillOffer(page);
  const origin = label(page, "Origem");
  await origin.evaluate((input: HTMLInputElement) => {
    input.focus();
    input.setSelectionRange(3, 6);
  });
  for (const size of turns) {
    await page.setViewportSize(size);
    await expect(origin).toBeFocused();
    await expect(origin).toBeInViewport({ ratio: 1 });
    await expect(origin).toHaveValue("Telefone");
    expect(
      await origin.evaluate((input: HTMLInputElement) => [
        input.selectionStart,
        input.selectionEnd,
      ]),
    ).toEqual([3, 6]);
  }
  await expect(page.locator("#share-2")).toHaveValue("40");

  await go(page, "#/precos", "Preços e ofertas");
  const middle = item(page, "Cafeeira 12").locator("summary");
  await middle.click();
  await expect(middle).toBeFocused();
  for (const size of turns) {
    await page.setViewportSize(size);
    await expect(middle).toBeInViewport({ ratio: 1 });
    await expect(item(page, "Cafeeira 12").locator("details")).toHaveAttribute("open", "");
  }

  // Ao lado ou atrás do botão, o filtro em uso não some.
  await page.setViewportSize({ width: 1024, height: 768 });
  await label(page, "Comprador").fill("Cafeeira 3");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(label(page, "Comprador")).toBeFocused();
  await expect(label(page, "Comprador")).toHaveValue("Cafeeira 3");
});

test("F16-CA7 • enquanto a saída espera, os campos travam com “Saindo…” à vista, e soltam se ela falha", async ({
  page,
  context,
}) => {
  const farm = await visit(page, context, { hash: "#/conta" });
  // O servidor não chega a encerrar o acesso.
  const answer = await park(farm, page, "**/api/session/logout");
  await button(page, "Sair").click();
  await go(page, "#/precos/oferta", "Nova oferta");
  await expect(label(page, "Comprador")).not.toBeEditable();
  await expect(page.getByRole("radio", { name: "Café" })).toBeDisabled();
  await expect(label(page, "Frete")).toBeDisabled();
  const notice = page.getByRole("main").getByText("Saindo…", { exact: true });
  await expect(notice).toBeVisible();
  answer.lose();
  await expect(notice).toHaveCount(0);
  await expect(label(page, "Comprador")).toBeEditable();
  await expect(page.getByRole("radio", { name: "Café" })).toBeEnabled();
  await fillOffer(page);
  await expect(label(page, "Comprador")).toHaveValue("A");
});
