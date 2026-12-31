import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { enter, type Farm, hold, next, people, refuse, reply, simulate, type Who } from "./farm.js";
import { boardPrice, byArroba, byHead, byKg, herd } from "./farm-comparisons-cattle.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import { now, type QuoteInput } from "./farm-quotes.js";
import { account, button, go, hides, leave, slow, title, turnAt } from "./screen.js";

// Os mesmos animais vendidos por cabeça, kg vivo ou arroba, com a API simulada: o que a tela mostra, o
// que ela pergunta e o que não muda. As contas do servidor se provam nos testes da API.
test.describe.configure({ timeout: 60_000 });

type Weight = components["schemas"]["Weight"];
const path = "**/api/comparisons";
const weightOf = (kg: string, basis: Weight["basis"]): Weight => ({
  basis,
  kg,
  weighedOn: "2026-06-05",
});
const carcass = weightOf("2808", "carcass");
const prices: QuoteInput[] = [byHead, byKg, byArroba];

type Herd = {
  heads?: string;
  eligible?: number | null;
  weight?: Weight | null;
  /** Quantas cabeças entraram na pesagem. Sem isto, as da abertura. Nulo é não saber. */
  weighed?: number | null;
  category?: string;
  market?: string | null;
};
/** Um lote de gado contado em 1º de junho e pesado no dia 5, com o que o teste muda nele. */
function addHerd(farm: Farm, part: Herd = {}) {
  const { heads = "12", weight = herd.definition.weight, market = herd.market } = part;
  const { eligible = Number(heads), category = herd.definition.category } = part;
  const lot = farm.lots.add({
    label: herd.label,
    definition: { product: "beef", unit: "head", category, eligibleHeads: eligible, weight },
    opening: { ...herd.opening, quantity: heads },
    ...(market && { market }),
  });
  if (part.weighed) lot.weighedHeads = part.weighed;
  if (part.weighed === null) delete lot.weighedHeads;
  return lot;
}
type Lot = ReturnType<typeof addHerd>;
/** Outra pessoa mudou o lote enquanto a gestão comparava. */
function change(lot: Lot, part: { eligible?: number; weight?: Weight }) {
  const { definition } = lot;
  if (definition.product !== "beef") throw new Error("O lote não é de gado.");
  if (part.weight) definition.weight = part.weight;
  if (part.eligible !== undefined) {
    definition.eligibleHeads = part.eligible;
    lot.availableToSell = String(part.eligible);
  }
  lot.version += 1;
}

type Start = Herd & { who?: Who; quotes?: QuoteInput[]; sheet?: boolean };
/** Abre a simulação dos garrotes, ou a ficha deles, às 16h35 de 8 de junho. */
async function visit(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "gestao", quotes = prices, sheet = false, ...part } = start;
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const lot = addHerd(farm, part);
  const ids = farm.quotes.keep(...quotes);
  const place = `#/lotes/${lot.id}/simular`;
  await page.goto(`/${sheet ? `#/lotes/${lot.id}` : place}`);
  return { farm, lot, ids, place };
}

const asked = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/comparisons")
    .map(({ body }) => JSON.parse(body ?? ""));
/** Tudo o que mudaria se simular reservasse, desse baixa ou mexesse na pesagem. */
const kept = ({ lots, quotes, entries }: Farm) =>
  JSON.stringify([lots.items, [...lots.history], quotes.items, entries]);
const saves = (farm: Farm) =>
  farm.calls.filter(({ path }) => /^(PUT|PATCH|DELETE)|lots\/.+\/moves|sales|quotes$/.test(path));

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const heads = (page: Page) => label(page, "Quantas cabeças");
const share = (page: Page) => label(page, "Rendimento de carcaça, em %");
const form = (page: Page) => page.getByRole("heading", { level: 2, name: "O que comparar" });
const heading = (page: Page, herd: string) =>
  page.getByRole("heading", { level: 2, name: `Conta para ${herd}`, exact: true });
const result = (page: Page) => page.locator(".simulation-result");
/** Os valores de uma linha, de A para C, na tabela e no gráfico. */
const cells = (page: Page, row: string) =>
  page.locator(`tr.${row} td > span:last-child > span:first-child`);
const bars = (page: Page, row: string) =>
  page.locator(`.simulation-chart li.${row} .simulation-bar > span:nth-child(2)`);
/** Uma linha sem classe, pelo nome dela. */
const line = (page: Page, name: string) =>
  page
    .locator("tbody tr")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("td > span:last-child");
const used = (page: Page) => page.locator(".simulation-result .simulation-herd");
/** O passo entre o peso vivo e as arrobas (F18-PO1). */
const estimated = (page: Page) => used(page).getByText("Carcaça estimada");
const lacks = (page: Page) => page.locator(".simulation-lacks");
const gap = (page: Page) => page.locator(".simulation-gap");
const priced = (page: Page) => page.locator(".simulation-reference");

type Choice = { heads?: string; offers?: string[]; share?: string };
/** Preenche os campos à vista. O que não vem fica como estava. */
async function fill(page: Page, choice: Choice) {
  if (choice.heads !== undefined) await heads(page).fill(choice.heads);
  for (const [index, id] of (choice.offers ?? []).entries())
    await label(page, `Oferta ${"ABC".charAt(index)}`).selectOption(id);
  if (choice.share !== undefined) await share(page).fill(choice.share);
}
async function calculate(page: Page, choice: Choice = {}) {
  await fill(page, choice);
  await button(page, "Calcular").click();
}
async function adjust(page: Page) {
  await button(page, "Ajustar simulação").click();
  await expect(form(page)).toBeFocused();
}
/** As três bases da história, com rendimento de 52%. */
async function compareThree(page: Page, offers: string[]) {
  await calculate(page, { offers, share: "52" });
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180", "R$ 63.048"]);
}

test("F18-CA1 • 12 cabeças dão R$ 63.000 por cabeça e R$ 63.180 por kg vivo, com a base e o dia da pesagem", async ({
  page,
  context,
}) => {
  const { farm, lot, ids } = await visit(page, context, { quotes: [byHead, byKg], sheet: true });
  await page.getByRole("link", { name: "Simular venda" }).click();
  await expect(title(page, "Simular venda")).toBeVisible();
  await expect(page.locator(".simulation-free")).toContainText("12 livres");
  // Antes da conta, a pessoa já vê qual pesagem vai entrar nela.
  await expect(page.locator("form")).toContainText("Pesagem: 450 kg por cabeça, na média");
  await expect(page.locator("form")).toContainText("5 de junho, com 12 cabeças");
  await expect(heads(page)).toHaveValue("12");
  await fill(page, { offers: ids });
  // Nenhum destes preços é por arroba, e o rendimento não faria nada.
  await expect(share(page)).toHaveCount(0);
  await calculate(page);
  await expect(heading(page, "12 cabeças")).toBeFocused();
  await expect(line(page, "Preço")).toHaveText(["R$ 5.250 por cabeça", "R$ 11,70 por kg vivo"]);
  await expect(line(page, "Quantidade")).toHaveText(["12 cabeças", "5.400 kg vivos"]);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "R$ 63.180"]);
  await expect(gap(page).getByRole("heading")).toHaveText("B deixa R$ 180 a mais");
  await expect(used(page)).toContainText("450 kg por cabeça, na média");
  await expect(used(page)).toContainText("5 de junho, com 12 cabeças");
  await expect(used(page)).not.toContainText("Estimado");
  expect(asked(farm)).toEqual([
    {
      subject: {
        product: "beef",
        lotId: lot.id,
        lotVersion: 1,
        heads: 12,
        weight: weightOf("450", "average"),
      },
      offers: [{ offerId: ids[0] }, { offerId: ids[1] }],
      asOf: "2026-06-08",
    },
  ]);
});

test("F18-CA1 • a média de uma amostra diz que é amostra e o dia, sem parecer peso do lote inteiro", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context, {
    quotes: [byHead, byKg],
    weight: weightOf("452.5", "sample_average"),
  });
  await calculate(page, { offers: ids });
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "R$ 63.531"]);
  await expect(used(page)).toContainText("452,5 kg por cabeça, na média de uma amostra");
  await expect(used(page)).toContainText("Média de uma amostra, não do lote inteiro");
  await expect(used(page)).toContainText("com a pesagem de 5 de junho");
  await expect(used(page)).not.toContainText("com 12 cabeças");
});

test("F18-CA1 e CA8 • a pesagem que a gestão confere traz as cabeças pesadas para a ficha e para a pergunta", async ({
  page,
  context,
}) => {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], "gestao");
  const { steers } = lots;
  const [offer = ""] = farm.quotes.keep(byKg);
  const weight: Weight = { basis: "total_live", kg: "4500", weighedOn: "2026-06-07" };
  for (const [heads, day] of [
    [10, "06-07T15:10"],
    [null, "06-08T15:10"],
  ] as const)
    farm.entries.add(people.lia.person, day, {
      operation: {
        kind: "weighing",
        lotId: steers,
        heads,
        unit: "head",
        weight: heads ? weight : { ...weight, weighedOn: "2026-06-08" },
      },
    });
  const weighed = page.locator(".lot-details div").filter({ hasText: "Cabeças na pesagem" });
  await page.goto(`/#/lotes/${steers}`);
  await expect(weighed).toContainText("12 cabeças");

  const approve = async (order: number) => {
    await go(page, `#/pendencias/${entryId(order)}`, "Conferir");
    await button(page, "Aprovar").click();
  };
  await approve(1);
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Registro conferido" }),
  ).toBeVisible();
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(weighed).toContainText("10 cabeças");
  await go(page, `#/lotes/${steers}/simular`, "Simular venda");
  await calculate(page, { offers: [offer] });
  await expect(result(page)).toBeVisible();
  expect(asked(farm).at(-1)).toMatchObject({ subject: { heads: 8, weight, weighedHeads: 10 } });

  // A mais nova não diz quantas foram pesadas: não é aprovada, e continua valendo a anterior.
  await approve(2);
  await expect(page.getByRole("alert")).toContainText("Falta a quantidade de cabeças");
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(weighed).toContainText("10 cabeças");

  // Um lote pesado antes de alguém contar as cabeças: a ficha diz que não sabe, sem completar.
  const uncounted = addHerd(farm, { weighed: null });
  await go(page, `#/lotes/${uncounted.id}`, "Lote");
  await expect(weighed).toContainText("Não informado");
});

test("F18-CA2 • a terceira oferta por arroba, com 52% e frete, deixa R$ 63.048, e o kg vivo deixa R$ 132 a mais", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareThree(page, ids);
  await expect(line(page, "Quantidade")).toHaveText([
    "12 cabeças",
    "5.400 kg vivos",
    "187,2 arrobas",
  ]);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "R$ 63.180", "R$ 63.648"]);
  await expect(cells(page, "freight")).toHaveText(["R$ 0", "R$ 0", "− R$ 600"]);
  await expect(used(page)).toContainText("Rendimento de carcaça: 52%, só nas contas por arroba.");
  await expect(estimated(page)).toHaveText("Carcaça estimada: 2.808 kg");
  await expect(gap(page).getByRole("heading")).toHaveText([
    "B deixa R$ 132 a mais que C",
    "B deixa R$ 180 a mais que A",
  ]);
  await expect(gap(page)).toContainText("São R$ 11 por cabeça.");
  await expect(gap(page)).toContainText("O pagamento de B viria 28 dias antes.");
  // O gráfico tem as mesmas linhas e os mesmos números da tabela.
  for (const row of ["gross", "freight", "net"])
    await expect(bars(page, row)).toHaveText(await cells(page, row).allTextContents());
  // Cada oferta usa uma base. As três são os mesmos animais e nunca se somam.
  await hides(page, ["189.828", "189.228"]);
  await expect(result(page)).not.toContainText(/total das ofertas|soma/i);
  expect(asked(farm)).toHaveLength(1);
  expect(asked(farm)[0]).not.toHaveProperty("referenceYieldBps");
  expect(asked(farm)[0].offers).toEqual([
    { offerId: ids[0] },
    { offerId: ids[1] },
    { offerId: ids[2], yieldBps: 5200 },
  ]);

  await adjust(page);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await calculate(page, { offers: [ids[0] ?? "", ids[1] ?? "", ids[1] ?? ""] });
  await expect(page.getByText("Esta já é a oferta B. Escolha outra.")).toBeVisible();
  expect(asked(farm)).toHaveLength(1);
});

test("F18-CA2 • a referência por arroba espera o rendimento e fica separada do líquido das ofertas", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { quotes: [boardPrice, byKg] });
  await expect(priced(page)).toContainText("Falta o rendimento de carcaça.");
  await expect(priced(page)).not.toContainText("Bruto de referência");
  await expect(estimated(page)).toHaveCount(0);
  await adjust(page);
  await calculate(page, { offers: [ids[1] ?? ""], share: "52" });
  // Nenhuma oferta é por arroba, e mesmo assim a referência usa esta carcaça.
  await expect(estimated(page)).toHaveText("Carcaça estimada: 2.808 kg");
  await expect(priced(page)).toContainText("R$ 330 por arroba");
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 61.776");
  await expect(cells(page, "net")).toHaveText(["R$ 63.180"]);
  await expect(gap(page)).toHaveCount(0);
  expect(asked(farm).at(-1)).toMatchObject({
    referenceId: ids[0],
    referenceYieldBps: 5200,
    offers: [{ offerId: ids[1] }],
  });
});

test("F18-CA3 e CA9 • a carcaça de 2.808 kg dá 187,2 arrobas sem perguntar nem mandar rendimento", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { weight: carcass });
  await fill(page, { offers: ids });
  await expect(share(page)).toHaveCount(0);
  await calculate(page);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "Sem conta", "R$ 63.648"]);
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "Sem conta", "R$ 63.048"]);
  await expect(line(page, "Quantidade").last()).toHaveText("187,2 arrobas");
  await expect(used(page)).toContainText("2.808 kg de carcaça no total");
  await expect(used(page)).toContainText("Nenhum rendimento entra na conta.");
  await expect(estimated(page)).toHaveCount(0);
  await expect(lacks(page)).toContainText(
    "O lote só tem carcaça pesada, e falta o peso vivo. Anote outra pesagem e confira em Pendências.",
  );
  await expect(gap(page).getByRole("heading")).toHaveText("C deixa R$ 48 a mais que A");
  expect(asked(farm)[0]).toMatchObject({ subject: { heads: 12, weighedHeads: 12 } });
  expect(JSON.stringify(asked(farm))).not.toMatch(/yield/i);
});

test("F18-CA3 • sem o rendimento, só a conta por arroba fica em aberto e diz o que falta", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await calculate(page, { offers: ids });
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180", "Sem conta"]);
  await expect(page.locator("thead")).toContainText("Em aberto");
  await expect(lacks(page)).toContainText("O líquido da oferta C está em aberto");
  await expect(lacks(page)).toContainText("Falta o rendimento de carcaça.");
  await expect(estimated(page)).toHaveCount(0);
  await expect(lacks(page).getByRole("link", { name: "Anotar pesagem" })).toHaveCount(0);
  await expect(gap(page).getByRole("heading")).toHaveText("B deixa R$ 180 a mais que A");
  expect(JSON.stringify(asked(farm))).not.toMatch(/yield/i);
});

test("F18-CA3 • sem pesagem, só a oferta por cabeça fecha, e as outras levam a anotar a primeira", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { weight: null });
  await expect(page.locator("form")).toContainText(
    "Ainda sem pesagem conferida. Só a oferta por cabeça fecha a conta.",
  );
  await fill(page, { offers: ids });
  await expect(share(page)).toHaveCount(0);
  await calculate(page);
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "Sem conta", "Sem conta"]);
  await expect(
    lacks(page).getByRole("listitem").filter({ hasText: "ainda não tem pesagem conferida" }),
  ).toHaveCount(2);
  await expect(used(page)).toHaveCount(0);
  await expect(gap(page).getByRole("heading")).toHaveText("Diferença em aberto");
  expect(asked(farm)[0].subject).not.toHaveProperty("weight");
  await lacks(page).getByRole("link", { name: "Anotar pesagem" }).first().click();
  await expect(title(page, "Quanto pesou o gado?")).toBeVisible();
});

test("F18-CA3 • 6 de 12 cabeças usam a média do lote, com o aviso de estimativa e o dia", async ({
  page,
  context,
}) => {
  const weight = weightOf("5400", "total_live");
  const { farm, lot, ids } = await visit(page, context, { weight });
  await calculate(page, { heads: "6", offers: ids, share: "52" });
  await expect(heading(page, "6 cabeças")).toBeVisible();
  await expect(line(page, "Quantidade")).toHaveText([
    "6 cabeças",
    "2.700 kg vivos",
    "93,6 arrobas",
  ]);
  await expect(cells(page, "gross")).toHaveText(["R$ 31.500", "R$ 31.590", "R$ 31.824"]);
  await expect(used(page)).toContainText("5.400 kg de peso vivo no total");
  await expect(used(page)).toContainText("5 de junho, com 12 cabeças");
  await expect(used(page)).toContainText("Estimado pela média do lote");
  await expect(used(page)).toContainText("com a pesagem de 5 de junho");
  // A carcaça é das 6 da conta, não das 12 da pesagem.
  await expect(estimated(page)).toHaveText("Carcaça estimada: 1.404 kg");
  // O peso vai como foi medido. Quem divide é o servidor.
  expect(asked(farm)[0].subject).toEqual({
    product: "beef",
    lotId: lot.id,
    lotVersion: 1,
    heads: 6,
    weight,
    weighedHeads: 12,
  });
});

test("F18-CA3 • a carcaça de 12 não serve para 6, e o peso sem número de cabeças não vira conta", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { weight: carcass });
  await calculate(page, { heads: "6", offers: ids });
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "Sem conta", "Sem conta"]);
  await expect(lacks(page)).toContainText(
    "O peso é de 12 cabeças, e a conta é para 6 cabeças. Carcaça só vale para os animais pesados.",
  );
  await expect(used(page)).toHaveCount(0);

  const other = addHerd(farm, { weight: weightOf("5400", "total_live"), weighed: null });
  await go(page, `#/lotes/${other.id}/simular`, "Simular venda");
  await calculate(page, { offers: ids, share: "52" });
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "Sem conta", "Sem conta"]);
  await expect(lacks(page)).toContainText("Não se sabe quantas cabeças entraram na pesagem.");
  expect(asked(farm).at(-1).subject).not.toHaveProperty("weight");
});

test("F18-CA4 • 13 cabeças mostram as 12 que há e pedem para rever, sem apagar a escolha", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  const before = kept(farm);
  await calculate(page, { heads: "13", offers: ids, share: "52" });
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Não há tantas cabeças para vender");
  await expect(notice).toContainText("Agora este lote tem 12 cabeças para vender.");
  await expect(notice).toContainText("A conta era para 13 cabeças e não foi feita.");
  await expect(result(page)).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(heads(page)).toHaveValue("13");
  await expect(share(page)).toHaveValue("52");
  await expect(label(page, "Oferta C")).toHaveValue(ids[2] ?? "");
  await calculate(page, { heads: "12" });
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180", "R$ 63.048"]);
  expect(kept(farm)).toBe(before);
});

test("F18-CA4 • 1,5 cabeça, zero, 101% e 0% param no campo, sem pedir conta", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await fill(page, { offers: ids, share: "52" });
  for (const typed of ["1,5", "0", ""]) {
    await calculate(page, { heads: typed });
    await expect(heads(page)).toBeFocused();
    await expect(heads(page)).toHaveAccessibleDescription(
      /Escreva um número inteiro de cabeças, maior que zero, como 12\./,
    );
  }
  await fill(page, { heads: "12" });
  for (const typed of ["101", "0", "52%%", "-5"]) {
    await calculate(page, { share: typed });
    await expect(share(page)).toBeFocused();
    await expect(share(page)).toHaveAttribute("aria-invalid", "true");
    await expect(share(page)).toHaveAccessibleDescription(
      /Escreva uma porcentagem maior que 0 e até 100, como 52 ou 52,5\./,
    );
    await expect(share(page)).toHaveValue(typed);
  }
  expect(asked(farm)).toEqual([]);
  await calculate(page, { share: "52,5" });
  await expect(result(page)).toBeVisible();
  expect(asked(farm)[0].offers[2]).toEqual({ offerId: ids[2], yieldBps: 5250 });
});

test("F18-CA4 • dois toques fazem uma pergunta, a resposta perdida guarda os campos, e nada é reservado nem baixado", async ({
  page,
  context,
}) => {
  const { farm, lot, ids } = await visit(page, context);
  const before = kept(farm);
  await compareThree(page, ids);
  await adjust(page);
  await fill(page, { heads: "6" });
  const { length } = asked(farm);
  const lost = await hold(farm, page, path);
  await button(page, "Calcular").dblclick();
  await expect(button(page, "Calculando…")).toBeVisible();
  // A conta de 12 não fica na tela enquanto a de 6 está a caminho.
  await expect(result(page)).toHaveCount(0);
  lost.lose();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(heads(page)).toHaveValue("6");
  await expect(share(page)).toHaveValue("52");
  await expect(label(page, "Oferta C")).toHaveValue(ids[2] ?? "");
  expect(asked(farm)).toHaveLength(length + 1);

  await farm.signal(false);
  await button(page, "Tentar de novo").click();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  expect(asked(farm)).toHaveLength(length + 1);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "R$ 31.590", "R$ 31.224"]);
  expect(asked(farm)).toHaveLength(length + 2);
  expect(kept(farm)).toBe(before);
  expect(lot).toMatchObject({ physical: "12", reserved: "0", version: 1 });
  expect(saves(farm)).toEqual([]);
});

test("F18-CA4 • o lote que não abriu oferece nova leitura e volta com a mesma escolha", async ({
  page,
  context,
}) => {
  const { lot, ids, place } = await visit(page, context);
  await fill(page, { heads: "6", offers: ids, share: "52" });
  await go(page, `#/lotes/${lot.id}`, "Lote");
  await next(page, `**/api/lots/${lot.id}`, (route) => {
    const { status, body } = refuse(503, "UNAVAILABLE");
    return reply(route, status, body);
  });
  await go(page, place, "Simular venda");
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir o lote");
  await expect(result(page)).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(heading(page, "6 cabeças")).toBeVisible();
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "R$ 31.590", "R$ 31.224"]);
});

test("F18-CA5 • 1 cabeça com carcaça de 251 kg dá 16,733 arrobas e R$ 5.689,33, ao centavo", async ({
  page,
  context,
}) => {
  const plain: QuoteInput = { ...byArroba, freight: { status: "none" } };
  const { ids } = await visit(page, context, {
    heads: "1",
    weight: weightOf("251", "carcass"),
    quotes: [plain],
  });
  await calculate(page, { offers: ids });
  await expect(heading(page, "1 cabeça")).toBeVisible();
  await expect(line(page, "Quantidade")).toHaveText(["16,733 arrobas"]);
  await expect(cells(page, "gross")).toHaveText(["R$ 5.689,33"]);
  await expect(cells(page, "net")).toHaveText(["R$ 5.689,33"]);
  await expect(used(page)).toContainText("5 de junho, com 1 cabeça");
});

test("F18-CA6 e CA8 • a equipe não acha o caminho, o preço nem o líquido, e nada disso é pedido", async ({
  page,
  context,
}) => {
  const { farm, lot, place } = await visit(page, context, { who: "beto" });
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  const secrets = ["R$", herd.label, "Simular venda", "Frigorífico do norte", "Líquido"];
  await hides(page, secrets);
  await go(page, `#/lotes/${lot.id}`, "Esta tela é da gestão");
  await hides(page, secrets);
  await go(page, "#/anotar/gado/pesagem", "Quanto pesou o gado?");
  await hides(page, ["R$", "Simular venda", "Rendimento"]);
  await go(page, place, "Esta tela é da gestão");
  expect(farm.calls.filter(({ path }) => /lots|quotes|comparisons/.test(path))).toEqual([]);
});

test("F18-CA6 • o acesso que virou da equipe no meio da conta não deixa número na tela", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context);
  await compareThree(page, ids);
  await adjust(page);
  await next(page, path, (route) => {
    const { status, body } = refuse(403, "FORBIDDEN");
    return reply(route, status, body);
  });
  await calculate(page, { heads: "6" });
  await expect(page.getByText("Este acesso não tem permissão para comparar preços.")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  for (const text of ["R$ 63.180", "R$ 63.048", "R$ 132"])
    await expect(page.getByText(text)).toHaveCount(0);
});

test("F18-CA8 • a gestão compara as três e sai, e quem entra depois não encontra a conta nem a escolha", async ({
  page,
  context,
}) => {
  const { farm, ids, place } = await visit(page, context);
  const before = kept(farm);
  await compareThree(page, ids);
  expect(kept(farm)).toBe(before);
  // Há uma escolha que só existe nesta aba: sair pede confirmação.
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "beto");
  await expect(account(page, "beto")).toBeVisible(slow);
  await go(page, place, "Esta tela é da gestão");
  await hides(page, ["R$", "63.048", "Frigorífico do norte"]);
  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible(slow);
  await go(page, place, "Simular venda");
  await expect(heads(page)).toHaveValue("12");
  await expect(label(page, "Oferta A")).toHaveValue("");
  await expect(share(page)).toHaveCount(0);
  expect(kept(farm)).toBe(before);
  expect(saves(farm)).toEqual([]);
});

test("F18-CA7 • só com o teclado, a gestão escolhe 6 cabeças e a oferta por arroba, escreve 52 e calcula", async ({
  page,
  context,
}) => {
  await visit(page, context, { quotes: [byArroba] });
  await heads(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("6");
  await label(page, "Oferta A").focus();
  await page.keyboard.press("ArrowDown");
  await expect(label(page, "Oferta A")).not.toHaveValue("");
  // O rendimento apareceu depois da oferta C, na ordem de quem usa Tab.
  for (const name of ["Oferta B", "Oferta C", "Rendimento de carcaça, em %"]) {
    await page.keyboard.press("Tab");
    await expect(label(page, name)).toBeFocused();
  }
  await page.keyboard.type("52");
  await page.keyboard.press("Enter");
  await expect(heading(page, "6 cabeças")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Conta pronta" })).toHaveText(
    "Conta pronta para 6 cabeças.",
  );
  await expect(cells(page, "net")).toHaveText(["R$ 31.224"]);
  await button(page, "Ajustar simulação").focus();
  await page.keyboard.press("Enter");
  await expect(form(page)).toBeFocused();
  await expect(share(page)).toHaveValue("52");
});

test("F18-CA7 • girar guarda a posição na conta das três ofertas e o cursor no rendimento", async ({
  page,
  context,
}) => {
  const turns = [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ];
  const { ids } = await visit(page, context);
  await compareThree(page, ids);
  await turnAt(page, page.locator("tr.net th"));
  await adjust(page);
  await fill(page, { share: "52,5" });
  await share(page).evaluate((input: HTMLInputElement) => {
    input.focus();
    input.setSelectionRange(1, 3);
  });
  for (const size of turns) {
    await page.setViewportSize(size);
    await expect(share(page)).toBeFocused();
    await expect(share(page)).toBeInViewport({ ratio: 1 });
    await expect(share(page)).toHaveValue("52,5");
    expect(
      await share(page).evaluate((input: HTMLInputElement) => [
        input.selectionStart,
        input.selectionEnd,
      ]),
    ).toEqual([1, 3]);
  }
});

test("F18-CA9 • se as cabeças aptas mudam enquanto a pessoa compara, a conta antiga cai e nada é reservado", async ({
  page,
  context,
}) => {
  const { farm, lot, ids } = await visit(page, context);
  await compareThree(page, ids);
  await adjust(page);
  change(lot, { eligible: 6 });
  const before = kept(farm);
  const refused = page.waitForResponse(path);
  await calculate(page);
  expect((await refused).status()).toBe(409);
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("O lote mudou");
  await expect(notice).toContainText("Agora este lote tem 6 cabeças para vender.");
  await expect(notice).toContainText("A conta era para 12 cabeças e não foi feita.");
  await expect(page.getByText("R$ 63.180")).toHaveCount(0);
  await button(page, "Rever simulação").click();
  // A pessoa não tinha escolhido a quantidade: a proposta acompanha as aptas.
  await expect(heads(page)).toHaveValue("6");
  await calculate(page);
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "R$ 31.590", "R$ 31.224"]);
  expect(asked(farm).at(-1).subject).toMatchObject({ heads: 6, lotVersion: 2 });
  expect(kept(farm)).toBe(before);
  expect(lot.reserved).toBe("0");
  expect(saves(farm)).toEqual([]);
});

test("F18-CA9 • o rendimento já escrito não volta a ser aplicado quando chega a carcaça pesada", async ({
  page,
  context,
}) => {
  const { farm, lot, ids } = await visit(page, context);
  await compareThree(page, ids);
  await adjust(page);
  change(lot, { weight: carcass });
  await calculate(page);
  await expect(page.getByRole("alert")).toContainText("O lote mudou");
  await button(page, "Rever simulação").click();
  await expect(share(page)).toHaveCount(0);
  await calculate(page);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "Sem conta", "R$ 63.648"]);
  await expect(estimated(page)).toHaveCount(0);
  expect(JSON.stringify(asked(farm).at(-1))).not.toMatch(/yield/i);
});

test("F18-CA9 • preço de outra categoria ou de outra praça não tem conta, e a tela mostra os dois lados", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context, {
    market: null,
    quotes: [byHead, { ...byKg, category: "Vacas" }],
  });
  await calculate(page, { offers: ids });
  await expect(cells(page, "net")).toHaveText(["Sem conta", "Sem conta"]);
  await expect(lacks(page)).toContainText(
    "A praça não é a mesma. No lote: não informada. No preço: Interior do ES.",
  );
  await expect(lacks(page)).toContainText(
    "A categoria não é a mesma. No lote: Garrotes. No preço: Vacas.",
  );
});

test("F18-CA4 e CA9 • sem saber as aptas a conta fica em aberto, e com nenhuma apta não há conta", async ({
  page,
  context,
}) => {
  const { farm, lot, ids } = await visit(page, context, { eligible: null });
  await expect(page.locator("form")).toContainText(
    "Falta informar quantas cabeças podem ser vendidas.",
  );
  await expect(heads(page)).toHaveValue("");
  await calculate(page, { heads: "12", offers: ids.slice(0, 2) });
  await expect(cells(page, "net")).toHaveText(["Sem conta", "Sem conta"]);
  await lacks(page).getByRole("link", { name: "Informar cabeças para vender" }).first().click();
  await expect(title(page, "Quantas podem ser vendidas?")).toBeVisible();

  change(lot, { eligible: 0 });
  const { length } = asked(farm);
  await go(page, `#/lotes/${lot.id}/simular`, "Simular venda");
  await expect(page.getByText("Nenhuma cabeça para vender agora")).toBeVisible();
  await expect(form(page)).toHaveCount(0);
  expect(asked(farm)).toHaveLength(length);
});

test("F18-CA9 • o lote de gado abre com a praça de venda, que decide quais preços servem", async ({
  page,
  context,
}) => {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], "gestao");
  await page.goto("/#/lotes/novo");
  await page.getByRole("radio", { name: "Gado", exact: true }).check();
  await page.getByLabel("Nome do lote").fill("Garrotes do retiro");
  await page.getByLabel("Categoria").fill("Garrotes");
  await page.getByLabel("Praça de venda").fill("Interior do ES");
  await page.getByLabel("Cabeças que podem ser vendidas").fill("12");
  await page.getByRole("radio", { name: "Informar agora", exact: true }).check();
  await page.getByLabel("Quantas cabeças há no lote").fill("12");
  await page.getByLabel("Dia da contagem").fill("2026-06-01");
  await button(page, "Abrir lote").click();
  await expect(title(page, "Lote")).toBeVisible();
  await expect(page.locator(".lot-details")).toContainText("Interior do ES");
  await expect(page.locator(".lot-details")).toContainText("Ainda sem pesagem");
  await expect(page.locator(".lot-details")).not.toContainText("Cabeças na pesagem");
  expect(farm.lots.items[0]).toMatchObject({ market: "Interior do ES", availableToSell: "12" });
});
