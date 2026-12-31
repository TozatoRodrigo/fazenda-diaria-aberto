import { randomUUID } from "node:crypto";
import { type BrowserContext, expect, type Page } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { itemsOf, phrases, test } from "./device.js";
import { isStored } from "./farm.js";
import {
  all,
  choice,
  closed,
  heading,
  inside,
  type Language,
  openWith,
  signIn,
  visit,
} from "./languages.js";
import { slow } from "./screen.js";
import { accountOf, countOf, inventWord, query } from "./server.js";
import { hear, learn, onlyIn } from "./translations.js";

// O dia de Lia nos três idiomas, com a API e o banco de verdade. Os campos se acham pelo lugar, que é
// o mesmo em todos. A conta volta a ficar sem escolha, como os outros testes a esperam.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

const forget = () => query("UPDATE users SET language = NULL WHERE identifier = 'lia'");
test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
  await forget();
});
test.afterAll(forget);

/** Ontem, no fuso da fazenda. */
const day = dayKey(Date.now() - 24 * 60 * 60_000);

/** Os mesmos valores, como se escrevem em cada idioma. */
const typed = {
  "pt-BR": { liters: "1.234,5", harvest: "987,25", weight: "450,125", spent: "1.250,75" },
  en: { liters: "1,234.5", harvest: "987.25", weight: "450.125", spent: "1,250.75" },
  es: { liters: "1.234,5", harvest: "987,25", weight: "450,125", spent: "1.250,75" },
} as const satisfies Record<Language, object>;

async function inventLot(name: string, activity: string, unit: string, category: string | null) {
  const label = `${name} ${randomUUID().slice(0, 8)}`;
  const [lot] = await query<{ id: string }>(
    "INSERT INTO lots (label, activity, unit, category) VALUES ($1, $2, $3, $4) RETURNING id",
    [label, activity, unit, category],
  );
  if (!lot) throw new Error("O lote não entrou no banco.");
  return { id: lot.id, label };
}
/** Um lote de cada atividade, e as palavras só deste dia. */
const inventDay = async () => ({
  tank: await inventLot("Tanque", "milk", "litre", null),
  coffee: await inventLot("Talhão", "coffee", "kgHarvest", null),
  herd: await inventLot("Garrotes", "beef", "head", "Garrotes"),
  category: `diesel ${inventWord()}`,
  text: `A bezerra da Estrela mamou, {n} litros. ${inventWord()}`,
});
type Day = Awaited<ReturnType<typeof inventDay>>;

/** Os cinco registros do dia: 1 ordenha, 1 colheita, 1 pesagem, 1 gasto e 1 nota. */
const forms = (one: Language, { tank, coffee, herd, category, text }: Day) =>
  [
    ["#/anotar/leite", { quantity: typed[one].liters, day }, { tank: tank.id }],
    ["#/anotar/cafe", { quantity: typed[one].harvest, day }, { lot: coffee.id }],
    ["#/anotar/gado/pesagem", { kg: typed[one].weight, heads: "12", day }, { lotId: herd.id }],
    ["#/anotar/gasto", { category, amount: typed[one].spent, day }, { activity: "milk" }],
    ["#/anotar/livre", { text }, {}],
  ] as const;

/** Preenche e salva cada formulário. `look` passa em cada tela, antes e depois de salvar. */
async function record(
  page: Page,
  one: Language,
  made: Day,
  look: (name: string) => Promise<void> = async () => {},
) {
  for (const [place, fields, choices] of forms(one, made)) {
    await visit(page, place);
    if (place.endsWith("pesagem")) await page.locator("#basis-average").check();
    for (const [id, value] of Object.entries(fields)) await page.locator(`#${id}`).fill(value);
    for (const [id, value] of Object.entries(choices))
      await page.locator(`#${id}`).selectOption(value);
    await look(`${place}, com tudo escrito`);
    await page.locator("main form button[type=submit]").click();
    await expect(page.locator("main .notice.saved")).toBeVisible(slow);
    await look(`${place}, salvo`);
  }
}

/** O que o banco guardou deste dia, sem o nome do lote e o que Lia escreveu, que mudam a cada dia. */
async function keptOf({ tank, coffee, herd, category, text }: Day) {
  const ids = [tank.id, coffee.id, herd.id];
  const rows = await query<{ operation: Record<string, unknown> }>(
    `SELECT day::text, state, reason, version, activity, operation FROM entries
       JOIN users ON users.id = author_id
      WHERE identifier = 'lia' AND (lot_id = ANY($1) OR operation->>'category' = $2) ORDER BY kind`,
    [ids, category],
  );
  const notes = await query<{ text: string }>("SELECT text FROM notes WHERE text = $1", [text]);
  return {
    notes: notes.length,
    entries: rows.map(({ operation, ...row }) => {
      const { lotId, category: _, ...said } = operation;
      return { ...row, ...said, lot: ids.indexOf(String(lotId)) };
    }),
  };
}
const complete = {
  notes: 1,
  entries: [
    { kind: "coffee_harvest", quantity: "987.25", unit: "kgHarvest", lot: 1 },
    { kind: "expense", amountCents: 125_075, activity: "milk", lot: -1 },
    { kind: "milk_production", quantity: "1234.5", unit: "litre", lot: 0 },
    { kind: "weighing", heads: 12, weight: { basis: "average", kg: "450.125" }, lot: 2 },
  ].map((entry) => ({ ...entry, day, state: "pending", reason: null, version: 1 })),
};

/** Lia escolhe o idioma na entrada e prepara o aparelho. */
async function begin(page: Page, one: Language) {
  await page.goto("/");
  await choice(page, one).click();
  const { password } = await accountOf("lia");
  await signIn(page, "lia", password);
  await expect(page.locator("#phrase")).toBeVisible(slow);
  await page.locator("#phrase").fill(phrases.lia);
  await page.locator("button[type=submit]").click();
  await inside(page, "lia", one);
  await expect.poll(() => isStored(page), slow).toBe(true);
}

test("F29-CA2 • o mesmo dia, com 1 ordenha, 1 colheita, 1 pesagem, 1 gasto e 1 nota, chega igual ao banco nos três idiomas", async ({
  browser,
}) => {
  const days = [];
  for (const one of all) {
    await forget();
    const context = await browser.newContext();
    const page = await context.newPage();
    const made = await inventDay();
    await begin(page, one);
    await record(page, one, made);
    await expect.poll(async () => (await keptOf(made)).entries.length, slow).toBe(4);
    await expect.poll(async () => (await keptOf(made)).notes, slow).toBe(1);
    const kept = await keptOf(made);
    expect(kept, one).toMatchObject(complete);
    days.push(kept);
    await context.close();
  }
  expect(days[1]).toEqual(days[0]);
  expect(days[2]).toEqual(days[0]);
});

test("F29-CA3 • em espanhol e sem sinal, Lia anota, fecha e reabre o navegador e reconecta: cada item chega 1 vez, e nada do caminho sai em outro idioma", async ({
  launch,
}) => {
  const made = await inventDay();
  const first = async (context: BrowserContext) => {
    await hear(context);
    learn(context, made);
    return context.pages()[0] ?? (await context.newPage());
  };
  let context = await launch();
  let page = await first(context);
  await begin(page, "es");
  // A lista de lotes chega ao aparelho antes de o sinal cair.
  await visit(page, "#/anotar/cafe");
  await expect(page.locator(`#lot option[value="${made.coffee.id}"]`)).toHaveCount(1, slow);
  const before = await countOf("lia");

  await context.setOffline(true);
  await record(page, "es", made, (name) => onlyIn(page, "es", name));
  await visit(page, "#/registros");
  await expect(heading(page)).toHaveText("Mis registros");
  await expect(page.locator("main")).toContainText("Falta enviar 1 nota y 4 anotaciones");
  await onlyIn(page, "es", "Mis registros, sin señal");
  expect(await itemsOf(page)).toHaveLength(5);
  expect(await countOf("lia")).toEqual(before);

  context = await launch();
  await context.setOffline(true);
  page = await first(context);
  await page.goto("/");
  await closed(page, "es");
  await onlyIn(page, "es", "a tela fechada");
  await openWith(page, "lia");
  await inside(page, "lia", "es");
  await onlyIn(page, "es", "Anotar, reaberto sem sinal");
  await visit(page, "#/registros");
  await expect(page.locator("main")).toContainText("Falta enviar 1 nota y 4 anotaciones");
  await onlyIn(page, "es", "Mis registros, reaberto sem sinal");

  // O sinal volta. Fechar o navegador encerrou o acesso, então a fila espera a senha outra vez.
  await context.setOffline(false);
  await expect(page.locator("main")).toContainText("Entre de nuevo para enviar", slow);
  await onlyIn(page, "es", "Mis registros, com o acesso encerrado");
  expect(await itemsOf(page)).toHaveLength(5);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("#identifier")).toBeVisible(slow);
  await onlyIn(page, "es", "a entrada na volta do sinal");
  await signIn(page, "lia", (await accountOf("lia")).password);
  await expect.poll(() => itemsOf(page), { timeout: 40_000 }).toEqual([]);
  await expect(heading(page)).toHaveText("Mis registros");
  await onlyIn(page, "es", "Mis registros, com tudo enviado");
  const kept = await keptOf(made);
  expect(kept).toMatchObject(complete);
  expect(kept.entries).toHaveLength(4);
  expect(await countOf("lia")).toEqual({
    notes: before.notes + 1,
    receipts: before.receipts + 5,
  });

  // Mais uma volta não repete nada.
  await page.reload();
  await expect(heading(page)).toHaveText("Mis registros", slow);
  await page.waitForTimeout(2_000);
  expect(await keptOf(made)).toEqual(kept);
});
