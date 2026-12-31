import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { enter, type Farm, hold, listed, next, park, refuse, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { type ManualMove, movedIn, near, reserve, stack, third } from "./farm-moves.js";
import { account, almost, button, go, hides, outlast, title } from "./screen.js";

// Perda, saída, acerto e passagem entre lotes com a API simulada: percurso, recusas e falhas.
test.describe.configure({ timeout: 60_000 });

const today = "2026-06-08";
const action = "Registrar movimento";
const question = "O que mudou no lote?";
const sheet = (id: string) => `#/lotes/${id}`;
const form = (id: string) => `#/lotes/${id}/movimento`;

const link = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const target = (page: Page) => page.getByLabel("Para qual lote", { exact: true });
const sacks = (page: Page) => page.getByLabel("Quantas sacas");
const day = (page: Page) => page.getByLabel("Dia em que aconteceu");
const reason = (page: Page) => page.getByLabel("Motivo", { exact: true });
const numbers = (page: Page) => page.locator(".lot-number");
const history = (page: Page) => page.locator(".lot-history li");
const check = (page: Page) => page.locator(".move-check");
/** Físico, reservado e livre de cada lote, como a tela mostra antes de gravar. */
const before = (page: Page) => check(page).locator("dl");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });

/** A gestão abre o aplicativo às 16h35 de 8 de junho, com A em 100 sacas, B em 10 e C em zero. */
async function start(
  context: BrowserContext,
  page: Page,
  hash = form(lots.bags),
  fill: (farm: Farm) => void = () => {},
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  stack(farm);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}
const lotOf = (farm: Farm, id: string) => {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot) throw new Error("Falta o lote.");
  return lot;
};
const physical = (farm: Farm, ...ids: string[]) => ids.map((id) => lotOf(farm, id).physical);
const writes = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/moves"));
const bodyOf = ({ body }: { body: string | null }): ManualMove => JSON.parse(body ?? "");

type Fill = { kind: string; to?: { id: string }; quantity: string; day?: string; why?: string };
async function fill(page: Page, { kind, to, quantity, ...rest }: Fill) {
  await pick(page, kind);
  if (to) await target(page).selectOption(to.id);
  await sacks(page).fill(quantity);
  await day(page).fill(rest.day ?? today);
  await reason(page).selectOption({ label: rest.why ?? "A contagem não bateu" });
}
const passing = { kind: "Passar para outro lote", to: near, quantity: "15" };
/** O que a pessoa escreveu continua no lugar. */
async function keeps(page: Page, { kind, to, quantity, ...rest }: Fill) {
  await expect(page.getByRole("radio", { name: kind, exact: true })).toBeChecked();
  if (to) await expect(target(page)).toHaveValue(to.id);
  await expect(sacks(page)).toHaveValue(quantity);
  await expect(day(page)).toHaveValue(rest.day ?? today);
  await expect(reason(page)).not.toHaveValue("");
}

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });
/** Muda o próximo pedido no caminho, para a recusa vir do servidor e não do campo. */
const alter = (page: Page, change: object) =>
  next(page, "**/moves", (route) =>
    route.fallback({ postData: { ...route.request().postDataJSON(), ...change } }),
  );

test("F10-CA1 • 15 sacas passam de A para B uma vez só, com dois toques, e cada histórico aponta a outra ponta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet(lots.bags));
  await listed(page, farm);
  await link(page, action).click();
  await expect(title(page, question)).toBeFocused();
  await expect(before(page)).toHaveCount(1);
  await expect(target(page)).toHaveCount(0);
  await pick(page, "Passar para outro lote");
  // Só os outros lotes contados em sacas. O próprio lote e o café em kg não aparecem.
  await expect(target(page).getByRole("option")).toHaveText([
    "Escolha o lote",
    near.label,
    third.label,
  ]);
  await fill(page, passing);
  await expect(before(page)).toHaveCount(2);
  await expect(before(page).first()).toContainText(/Físico100\ssacas/);
  await expect(before(page).last()).toContainText(/Físico10\ssacas/);

  const sending = await hold(farm, page, "**/moves");
  await tapTwice(page, action);
  await expect(button(page, "Registrando…")).toBeVisible();
  // O que já foi enviado não muda no caminho.
  await sacks(page).press("5");
  await expect(sacks(page)).toHaveValue("15");
  sending.arrive();

  await expect(page).toHaveURL(new RegExp(`${sheet(lots.bags)}$`));
  await expect(notice(page, "Movimento registrado")).toContainText(/tem agora 85\ssacas de 60\skg/);
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  await expect(history(page)).toHaveCount(2);
  const line = history(page).first();
  await expect(line).toContainText(/Passagem entre lotes: menos 15\ssacas de 60\skg/);
  await expect(line).toContainText("Para Lote B.");
  await expect(line).toContainText("Motivo: a contagem não bateu.");
  await link(page, "Ver Lote B").click();
  await expect(numbers(page)).toHaveText(["25", "0", "25"]);
  await expect(line).toContainText(/Passagem entre lotes: mais 15\ssacas de 60\skg/);
  await expect(line).toContainText("De Conilon beneficiado.");
  await expect(notice(page, "Movimento registrado")).toHaveCount(0);

  expect(writes(farm)).toHaveLength(1);
  expect(writes(farm).map(bodyOf)).toEqual([
    {
      kind: "transfer",
      expectedVersion: 1,
      day: today,
      quantity: "15",
      unit: "bag60kg",
      reason: "mismatch",
      toLotId: near.id,
      toVersion: 1,
    },
  ]);
  const [out, into] = [movedIn(farm, lots.bags), movedIn(farm, near.id)];
  expect([out.length, into.length]).toEqual([1, 1]);
  expect(out[0]?.originId).toBe(into[0]?.originId);
  expect(physical(farm, lots.bags, near.id, third.id)).toEqual(["85", "25", "0"]);
  // O nome do lote é dado da fazenda. Não vai para a aba nem para o endereço.
  expect(`${await page.title()} ${page.url()}`).not.toMatch(/Lote B|Conilon/);
});

test("F10-CA1 • qualidade e safra dos dois lotes ficam à vista antes de passar café de outra classificação", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  await expect(check(page).getByRole("heading", { level: 3 })).toHaveText("Os dois lotes agora");
  await expect(check(page).getByRole("heading", { level: 4 })).toHaveText([
    "De onde saiConilon beneficiado",
    "Quem recebeLote B",
  ]);
  await expect(before(page).first()).toContainText("QualidadeTipo A");
  await expect(before(page).first()).toContainText("SafraNão informada");
  await expect(before(page).last()).toContainText("QualidadeTipo B");
  await expect(before(page).last()).toContainText("Safra2026");
  await expect(check(page)).toContainText("vale pela qualidade e pela safra do lote que recebe");
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  // Cada lote continua com a própria classificação.
  expect([lots.bags, near.id].map((id) => lotOf(farm, id).definition)).toMatchObject([
    { quality: "Tipo A" },
    { quality: "Tipo B", crop: "2026" },
  ]);
});

test("F10-CA2 • de 85 sacas, perda 2, saída 3, acerto de mais 1 e de menos 2 deixam 79, com 4 movimentos e nenhum recebimento", async ({
  page,
  context,
}) => {
  const a = "00000000-0000-4000-8000-000000000313";
  const farm = await start(context, page, sheet(a), ({ lots }) =>
    lots.add(
      {
        label: "Lote A",
        definition: { product: "coffee", unit: "bag60kg" },
        opening: { day: "2026-06-01", quantity: "85", unit: "bag60kg" },
      },
      a,
    ),
  );
  await listed(page, farm);
  for (const [kind, quantity, why, left, line] of [
    ["Perda", "2", "Outro motivo", "83", /Perda: menos 2\ssacas/],
    ["Saída", "3", "Outro motivo", "80", /Saída: menos 3\ssacas/],
    ["Acertar para mais", "1", "A contagem não bateu", "81", /Acerto do saldo: mais 1\ssaca de/],
    ["Acertar para menos", "2", "Estava repetido", "79", /Acerto do saldo: menos 2\ssacas/],
  ] as const) {
    await link(page, action).click();
    // O formulário já cumprido volta em branco.
    await expect(sacks(page)).toHaveValue("");
    await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
    await fill(page, { kind, quantity, why });
    await expect(page.getByText("Ela não registra venda nem recebimento.")).toHaveCount(
      kind === "Saída" ? 1 : 0,
    );
    await button(page, action).click();
    await expect(numbers(page)).toHaveText([left, "0", left]);
    await expect(history(page).first()).toContainText(line);
  }
  await expect(history(page)).toHaveCount(5);
  const lines = movedIn(farm, a);
  expect(lines.map(({ kind, direction, quantity }) => `${kind} ${direction} ${quantity}`)).toEqual([
    "adjustment out 2",
    "adjustment in 1",
    "exit out 3",
    "loss out 2",
  ]);
  expect(new Set(lines.map(({ originId }) => originId)).size).toBe(4);
  expect(new Set(writes(farm).map(({ key }) => key)).size).toBe(4);
  // Nada mais foi gravado: nem venda, nem caixa, nem recebimento.
  const kept = farm.calls.filter(({ key }) => key).map(({ path }) => path);
  expect(new Set(kept)).toEqual(new Set([`POST /api/lots/${a}/moves`]));
  expect(kept).toHaveLength(4);
});

test("F10-CA3 • com 20 sacas reservadas, tirar 81 volta ao campo com o que está livre, e 80 passam", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, form(lots.bags), (farm) =>
    reserve(farm, lots.bags, "20"),
  );
  await expect(before(page)).toContainText(/Reservado20\ssacas/);
  for (const kind of ["Perda", "Saída", "Acertar para menos", "Passar para outro lote"]) {
    const typed = { kind, quantity: "81", ...(kind === passing.kind && { to: near }) };
    await fill(page, typed);
    await button(page, action).click();
    await expect(sacks(page)).toBeFocused();
    await expect(sacks(page)).toHaveAccessibleDescription(
      /É mais do que está livre\. Livre: 80\ssacas de 60\skg\. Reservado: 20\ssacas de 60\skg\./,
    );
    // Um aviso só, no campo.
    await expect(page.getByRole("alert")).toHaveCount(1);
    await keeps(page, typed);
  }
  expect(writes(farm)).toHaveLength(4);
  expect([movedIn(farm, lots.bags), movedIn(farm, near.id)]).toEqual([[], []]);
  await sacks(page).fill("80");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["20", "20", "0"]);
  expect(physical(farm, near.id)).toEqual(["90"]);
});

test("F10-CA3 • sem tipo, destino, quantidade, dia ou motivo, nada é enviado e o erro fica no campo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await button(page, action).click();
  await expect(page.getByRole("radio", { name: "Perda" })).toBeFocused();
  await expect(page.getByRole("alert")).toHaveText([
    "Escolha o que aconteceu.",
    "Escreva a quantidade.",
    "Escolha o dia do movimento.",
    "Escolha o motivo.",
  ]);
  await pick(page, "Passar para outro lote");
  // A unidade escrita junto não vira número.
  await sacks(page).fill("15 kg");
  await day(page).fill("2026-06-09");
  await button(page, action).click();
  await expect(target(page)).toBeFocused();
  await expect(target(page)).toHaveAccessibleDescription(/Escolha o lote que recebe\./);
  await expect(sacks(page)).toHaveAccessibleDescription(/contado em sacas/);
  await expect(day(page)).toHaveAccessibleDescription(/ainda não chegou/);
  await expect(reason(page)).toHaveAccessibleDescription(/Escolha o motivo\./);
  await sacks(page).fill("0");
  await button(page, action).click();
  await expect(sacks(page)).toHaveAccessibleDescription(/maior que zero/);
  expect(writes(farm)).toEqual([]);
});

test("F10-CA3 e CA4 • o próprio lote, outra unidade, destino que não existe e falta de motivo são recusados com a causa, sem movimento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  for (const [change, says] of [
    [{ toLotId: lots.bags }, "Confira se quem recebe é outro lote"],
    [{ unit: "kgHarvest" }, "Os lotes não são contados na mesma unidade."],
    [{ toLotId: lots.drying }, "Os lotes não são contados na mesma unidade."],
    [{ toLotId: near.id.replace("0311", "0999") }, "não pode receber esta passagem"],
    [{ reason: null }, "O sistema não aceitou estes dados. Confira os campos."],
  ] as const) {
    await alter(page, change);
    await button(page, action).click();
    await expect(refused(page), says).toContainText(says);
    await expect(refused(page)).toContainText("O movimento não foi registrado");
    await expect(button(page, "Reler os dois lotes")).toBeVisible();
    await keeps(page, passing);
  }
  expect(writes(farm)).toHaveLength(5);
  for (const id of [lots.bags, lots.drying, near.id]) expect(movedIn(farm, id)).toEqual([]);
  // Sem mexer em nada, o pedido certo ainda vale.
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
});

test("F10-CA3 • lote sem saldo pede a contagem, e o destino sem saldo também, sem perder o que foi escrito", async ({
  page,
  context,
}) => {
  const uncounted = "00000000-0000-4000-8000-000000000314";
  const farm = await start(context, page, sheet(lots.tank1), ({ lots }) =>
    lots.add({ label: "Lote D", definition: { product: "coffee", unit: "bag60kg" } }, uncounted),
  );
  await expect(link(page, "Informar saldo")).toBeVisible();
  await expect(link(page, action)).toHaveCount(0);
  // Quem chega pelo endereço também não movimenta o que ninguém contou.
  await go(page, form(lots.tank1), question);
  await expect(page.getByText("Este lote ainda não tem saldo")).toBeVisible();
  await expect(button(page, action)).toHaveCount(0);
  await link(page, "Informar saldo").click();
  await expect(title(page, "Quanto há no lote?")).toBeVisible();

  await go(page, form(lots.bags), question);
  await fill(page, { ...passing, to: { id: uncounted } });
  await expect(page.getByText("O lote que recebe ainda não tem saldo")).toBeVisible();
  await expect(before(page).last()).toContainText("FísicoNão se sabe");
  await button(page, action).click();
  await expect(target(page)).toBeFocused();
  await expect(target(page)).toHaveAccessibleDescription(/Informe o saldo dele/);
  expect(writes(farm)).toEqual([]);
  await link(page, "Informar saldo de Lote D").click();
  await page.getByLabel("Quantas sacas de 60 kg há no lote").fill("0");
  await page.getByLabel("Dia da contagem").fill("2026-06-01");
  await button(page, "Informar saldo").click();
  await expect(notice(page, "Saldo informado")).toBeVisible();
  await go(page, form(lots.bags), question);
  await keeps(page, { ...passing, to: { id: uncounted } });
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  expect(physical(farm, uncounted)).toEqual(["15"]);
});

test("F10-CA4 • o destino mudou em outra aba: nenhuma ponta muda, a tela relê os dois e guarda a intenção", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  const other = await context.newPage();
  await other.goto(`/${form(near.id)}`);
  await fill(other, { kind: "Acertar para mais", quantity: "2" });
  await button(other, action).click();
  await expect(numbers(other)).toHaveText(["12", "0", "12"]);

  await button(page, action).click();
  await expect(refused(page)).toContainText("Um dos lotes mudou depois que você abriu esta tela.");
  await expect(refused(page)).toContainText("Nada foi gravado em nenhum dos dois.");
  await keeps(page, passing);
  expect(physical(farm, lots.bags, near.id)).toEqual(["100", "12"]);

  // A releitura que falha também não perde nada.
  await next(page, "**/api/lots/search", (route) => route.abort());
  await button(page, "Reler os dois lotes").click();
  await expect(page.getByText("Não foi possível abrir o lote")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Os saldos foram lidos de novo.")).toBeVisible();
  await expect(refused(page)).toHaveCount(0);
  await expect(before(page).first()).toContainText(/Físico100\ssacas/);
  await expect(before(page).last()).toContainText(/Físico12\ssacas/);
  await keeps(page, passing);
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  expect(physical(farm, lots.bags, near.id)).toEqual(["85", "27"]);
  expect(movedIn(farm, lots.bags)).toHaveLength(1);
});

test("F10-CA4 • com o sistema fora do ar ou sem sinal, nenhuma ponta muda, nada fica na fila do aparelho e a mesma chave registra uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  await next(page, "**/moves", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, action).click();
  await expect(refused(page)).toContainText("O movimento não foi registrado");
  await expect(refused(page)).toContainText("O sistema está fora do ar.");
  await expect(button(page, "Reler os dois lotes")).toBeVisible();
  await expect(refused(page)).toBeInViewport();
  await farm.signal(false);
  await button(page, action).click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await keeps(page, passing);
  // Este registro só existe com o servidor. Ele não espera na fila.
  expect(await itemsOf(page)).toEqual([]);
  expect(writes(farm)).toEqual([]);
  expect(physical(farm, lots.bags, near.id)).toEqual(["100", "10"]);
  await farm.signal(true);
  await tapTwice(page, "Tentar de novo");
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  expect(writes(farm)).toHaveLength(1);
  expect(physical(farm, lots.bags, near.id)).toEqual(["85", "25"]);
});

test("F10-CA5 • a equipe não abre o movimento nem o histórico, e nada é pedido ao servidor", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia");
  stack(farm);
  await page.goto("/");
  await expect(link(page, /, conta$/)).toBeVisible();
  await listed(page, farm);
  const asked = farm.calls.length;
  for (const hash of [sheet(lots.bags), form(lots.bags), form(near.id)]) {
    await go(page, hash, "Esta tela é da gestão");
    await expect(page.locator('a[href^="#/lotes"]')).toHaveCount(0);
    await hides(page, ["Conilon", "Lote B", action, "sacas", "Reservado"]);
  }
  expect(farm.calls.slice(asked).filter(({ path }) => !path.endsWith("/session"))).toEqual([]);
});

test("F10-CA7 • a resposta se perde, o destino muda para C e recebe conflito; o envio original volta e tudo aconteceu uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  const lost = await hold(farm, page, "**/moves");
  await button(page, action).click();
  await expect(button(page, "Registrando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await target(page).selectOption(third.id);
  await button(page, "Tentar de novo").click();
  await expect(refused(page)).toContainText("O primeiro envio tinha chegado");
  await expect(refused(page)).toContainText("O que está na tela agora não foi.");
  await expect(link(page, "Ver o lote")).toBeVisible();
  await expect(target(page)).toHaveValue(third.id);
  expect(physical(farm, lots.bags, near.id, third.id)).toEqual(["85", "25", "0"]);

  await target(page).selectOption(near.id);
  await button(page, action).click();
  await expect(notice(page, "Movimento registrado")).toBeVisible();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  const [first, second, again, ...others] = writes(farm);
  expect(others).toEqual([]);
  if (!first || !second) throw new Error("Faltam os envios.");
  expect(second.key).toBe(first.key);
  expect(bodyOf(second)).toEqual({ ...bodyOf(first), toLotId: third.id });
  expect(again).toEqual(first);
  expect(physical(farm, lots.bags, near.id, third.id)).toEqual(["85", "25", "0"]);
  expect(movedIn(farm, third.id)).toEqual([]);
});

test("F10-CA7 • reler os lotes depois da resposta perdida não transforma o reenvio em outro movimento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, passing);
  const lost = await hold(farm, page, "**/moves");
  await button(page, action).click();
  await expect(button(page, "Registrando…")).toBeVisible();
  lost.lose();
  await button(page, "Reler os dois lotes").click();
  await expect(before(page).first()).toContainText(/Físico85\ssacas/);
  await expect(before(page).last()).toContainText(/Físico25\ssacas/);
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  // Quem vai a outra tela e volta ainda encontra o aviso.
  await go(page, "#/hoje", "Hoje");
  await go(page, form(lots.bags), question);
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  const [first, second, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect(second).toEqual(first);
  expect(physical(farm, lots.bags, near.id)).toEqual(["85", "25"]);
});

test("F10-CA8 • a saída de 50 vale, e a outra aba que passaria 40 com a versão antiga é recusada e relê 50, 20 e 30", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, form(lots.bags), (farm) =>
    reserve(farm, lots.bags, "20"),
  );
  const other = await context.newPage();
  await other.goto(`/${form(lots.bags)}`);
  const forty = { ...passing, quantity: "40" };
  await fill(other, forty);
  await fill(page, { kind: "Saída", quantity: "50" });
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["50", "20", "30"]);

  await button(other, action).click();
  await expect(refused(other)).toContainText("Um dos lotes mudou");
  await button(other, "Reler os dois lotes").click();
  await expect(before(other).first()).toContainText(
    /Físico50\ssacas de 60\skgReservado20\ssacas de 60\skgLivre30\ssacas/,
  );
  await keeps(other, forty);
  await button(other, action).click();
  await expect(sacks(other)).toHaveAccessibleDescription(/Livre: 30\ssacas de 60\skg/);
  expect(movedIn(farm, near.id)).toEqual([]);
  expect(lotOf(farm, lots.bags)).toMatchObject({ physical: "50", reserved: "20", free: "30" });
  const [first, second] = writes(farm);
  expect(second?.key).not.toBe(first?.key);
});

test("F10-CA1 e CA2 • dia antes da contagem de um dos lotes volta ao campo e diz de qual lote é", async ({
  page,
  context,
}) => {
  const later = { id: "00000000-0000-4000-8000-000000000314" };
  const farm = await start(context, page, form(lots.bags), ({ lots }) =>
    lots.add(
      {
        label: "Lote D",
        definition: { product: "coffee", unit: "bag60kg" },
        opening: { day: "2026-06-05", quantity: "0", unit: "bag60kg" },
      },
      later.id,
    ),
  );
  await fill(page, { kind: "Perda", quantity: "2", day: "2026-05-31" });
  await button(page, action).click();
  await expect(day(page)).toBeFocused();
  await expect(day(page)).toHaveAccessibleDescription(
    /O saldo deste lote foi contado em 1º de junho e já inclui o que veio antes/,
  );
  await fill(page, { ...passing, to: later, day: "2026-06-03" });
  await expect(day(page)).toHaveAccessibleDescription(
    "O lote que recebe foi contado em 5 de junho. O que veio antes já está no saldo.",
  );
  await button(page, action).click();
  await expect(day(page)).toHaveAccessibleDescription(
    /O saldo do lote que recebe foi contado em 5 de junho/,
  );
  await expect(page.getByRole("alert")).toHaveCount(1);
  expect(physical(farm, lots.bags, later.id)).toEqual(["100", "0"]);
  // O próprio dia da contagem vale.
  await day(page).fill("2026-06-05");
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
});

test("F10-CA2 • com o relógio adiantado, o dia que ainda não chegou na fazenda volta ao campo", async ({
  page,
  context,
}) => {
  // O aparelho já está no dia 9. Na fazenda ainda é dia 8.
  await context.clock.install({ time: new Date("2026-06-09T01:00:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  await page.goto(`/${form(lots.bags)}`);
  const loss = { kind: "Perda", quantity: "2", day: "2026-06-09" };
  await fill(page, loss);
  await button(page, action).click();
  await expect(day(page)).toBeFocused();
  await expect(day(page)).toHaveAccessibleDescription(/ainda não chegou na fazenda/);
  await keeps(page, loss);
  expect(writes(farm)).toHaveLength(1);
  expect(movedIn(farm, lots.bags)).toEqual([]);
});

test("F10-CA1 e CA2 • no gado, quem sai baixa as cabeças para vender ao que ficou, e quem chega só entra em venda depois", async ({
  page,
  context,
}) => {
  const heifers = "00000000-0000-4000-8000-000000000315";
  const farm = await start(context, page, form(lots.steers), ({ lots }) =>
    lots.add(
      {
        label: "Novilhas",
        definition: {
          product: "beef",
          unit: "head",
          category: "Novilhas",
          eligibleHeads: null,
          weight: null,
        },
        opening: { day: "2026-06-01", quantity: "5", unit: "head" },
      },
      heifers,
    ),
  );
  const heads = page.getByLabel("Quantas cabeças");
  await pick(page, "Passar para outro lote");
  await target(page).selectOption(heifers);
  await expect(before(page).first()).toContainText(/Aptas para venda8\scabeças/);
  await expect(before(page).last()).toContainText("Aptas para vendaNão informado");
  await expect(check(page)).toContainText("só entram em venda quando você indicar");
  await expect(check(page)).toContainText("esse número baixa junto");
  await heads.fill("1,5");
  await day(page).fill(today);
  await reason(page).selectOption({ label: "Outro motivo" });
  await button(page, action).click();
  await expect(heads).toHaveAccessibleDescription(/número inteiro de cabeças/);
  await heads.fill("6");
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["6", "0", "6"]);
  await expect(page.locator(".lot-stock")).toContainText(/Podem ser vendidas: 6\scabeças/);
  await expect(history(page).first()).toContainText(
    /Cabeças para vender: antes 8\scabeças, agora 6\scabeças\./,
  );
  await link(page, "Ver Novilhas").click();
  await expect(numbers(page)).toHaveText(["11", "0", "11"]);
  await expect(page.locator(".lot-stock")).toContainText(
    "Falta saber quantas cabeças podem ser vendidas",
  );
  expect(lotOf(farm, heifers).definition).toMatchObject({ eligibleHeads: null });
});

test("F10-CA1 • abrindo, com falha, sem permissão e com lote que não existe, a tela diz o que houve", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje");
  const path = `**/api/lots/${lots.bags}`;
  const reading = await hold(farm, page, path);
  await go(page, form(lots.bags), question);
  await expect(notice(page, "Abrindo o lote…")).toBeVisible();
  await expect(button(page, action)).toHaveCount(0);
  reading.lose();
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir o lote");
  await next(page, "**/api/lots/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
  await button(page, "Tentar de novo").click();
  await expect(page.getByRole("alert")).toContainText("não tem permissão");
  await go(page, form(lots.bags.replace("0303", "0999")), question);
  await expect(page.getByRole("alert")).toContainText("Este lote não está disponível");
  // Sozinho na unidade dele, o lote não tem para onde passar.
  await go(page, form(lots.drying), question);
  await pick(page, "Passar para outro lote");
  await expect(target(page)).toHaveAccessibleDescription(/Não há outro lote contado em kg/);
  await expect(page.getByLabel("Quantos kg")).toBeVisible();
});

test("F10-CA1 • quem sai no meio do envio acha o movimento no lote, e voltar ou recarregar não registra outro", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet(lots.bags));
  await link(page, action).click();
  await fill(page, passing);
  const sending = await park(farm, page, "**/moves");
  await button(page, action).click();
  await expect(button(page, "Registrando…")).toBeVisible();
  await go(page, sheet(lots.bags), "Lote");
  await expect(numbers(page)).toHaveText(["100", "0", "100"]);
  sending.arrive();
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  await expect(notice(page, "Movimento registrado")).toBeVisible();
  await go(page, form(lots.bags), question);
  await expect(sacks(page)).toHaveValue("");

  await fill(page, { kind: "Perda", quantity: "5" });
  await button(page, action).click();
  await expect(numbers(page)).toHaveText(["80", "0", "80"]);
  // Voltar do aparelho não reabre o formulário já cumprido.
  await page.goBack();
  await expect(sacks(page)).toHaveCount(0);
  await go(page, form(lots.bags), question);
  await sacks(page).fill("7");
  await page.reload();
  await expect(sacks(page)).toHaveValue("");
  expect(writes(farm)).toHaveLength(2);
});

test("F10-CA4 • gravado sem conseguir mostrar, a tela diz que registrou; recusado depois da saída, o formulário volta com o motivo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, { kind: "Perda", quantity: "2" });
  await next(page, `**/api/lots/${lots.bags}`, (route) => route.abort());
  await button(page, action).click();
  await expect(
    page.getByText("O movimento foi registrado. Falta só mostrar como ficou."),
  ).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(numbers(page)).toHaveText(["98", "0", "98"]);

  await go(page, form(lots.bags), question);
  await fill(page, passing);
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await next(page, "**/moves", async (route) => {
    await answered;
    const { status, body } = refuse(422, "INSUFFICIENT_STOCK");
    await reply(route, status, body);
  });
  await button(page, action).click();
  await expect(button(page, "Registrando…")).toBeVisible();
  await go(page, "#/lotes", "Lotes");
  const response = page.waitForResponse("**/moves");
  answer();
  await (await response).finished();
  await go(page, form(lots.bags), question);
  await keeps(page, passing);
  // A frase com o número: só com o começo dela, o código da função na tela também passaria.
  await expect(refused(page)).toContainText(/É mais do que está livre\. Livre: 98\ssacas/);
  expect(movedIn(farm, lots.bags)).toHaveLength(1);
});

test("F10-CA5 • o acesso vence sem sinal: o movimento escrito some e só volta para a mesma pessoa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await fill(page, { ...passing, quantity: "4321" });
  // Sem sinal, só continua aberta a tela de quem já tem o aplicativo guardado neste aparelho.
  await listed(page, farm);
  await context.clock.fastForward(almost);
  await farm.signal(false);
  await outlast(page);
  await expect(title(page, "Os lotes precisam de sinal")).toBeVisible();
  await hides(page, ["4321", "Lote B", "Conilon"]);
  farm.who = null;
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await button(page, "Entrar").click();
  await expect(page.getByLabel("Identificação")).toBeVisible();
  await hides(page, ["4321", "Lote B", "Conilon"]);
  await enter(page, "gestao");
  await keeps(page, { ...passing, quantity: "4321" });

  // Quem sai da conta é avisado, e o que foi escrito não passa para a pessoa seguinte.
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um formulário que ainda não foi salvo");
  await link(page, "Voltar ao formulário").click();
  await keeps(page, { ...passing, quantity: "4321" });
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, form(lots.bags), question);
  await expect(sacks(page)).toHaveValue("");
  expect(writes(farm)).toEqual([]);
});
