import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { type Farm, gate, hold, next, note, noteId, reply, simulate, type Who } from "./farm.js";
import { matrix } from "./matrix.js";
import { button, ready, slow, write } from "./screen.js";

// Histórico, corrigir, retirar e o aviso de retirada em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const blue = "Consertar a porteira azul do pasto 3.\nO trinco também não fecha direito.";
const green = "Consertar a porteira verde do pasto 3.\nO trinco também não fecha direito.";
const mine = noteId(1);
const says = (page: Page, text: string) => page.getByText(text, { exact: true });
const alert = (page: Page) => page.getByRole("alert");
const versions = (page: Page) => page.locator(".note-versions > li");
const box = (page: Page) => page.getByLabel("Texto", { exact: true });
const reason = (page: Page) => page.getByLabel("Motivo", { exact: true });

async function start(
  context: BrowserContext,
  page: Page,
  { who = "gestao", before }: { who?: Who; before?: (farm: Farm) => void } = {},
) {
  await context.clock.install({ time: new Date("2026-06-08T17:10:00-03:00") });
  const notes = [
    note(1, "lia", "06-08T16:35", blue),
    note(2, "beto", "06-07T14:10", "Trocamos o trinco do curral."),
  ];
  const farm = await simulate(context, notes, who);
  before?.(farm);
  await page.goto(`/#/diario/${mine}`);
  await expect(page.locator(".whole")).toBeVisible();
  return farm;
}

/**
 * Toca com o dedo ou chega com Tab e confirma com Enter. Dois botões tocados em menos de meio
 * segundo contam para o navegador como um toque duplo, que a tela ignora de propósito.
 */
async function use(page: Page, touch: boolean, name: string) {
  const control = button(page, name);
  if (touch) {
    await page.waitForTimeout(600);
    return control.tap();
  }
  for (let tabs = 0; tabs < 60; tabs += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
  await page.keyboard.press("Enter");
}

matrix("F03", (check, { width, letter }) => {
  test("F03-CA6 • histórico: buscando, sem correção, corrigido, em partes e que não abriu", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page);
    await check(page, "detalhe-gestao");
    const slowly = await hold(farm, page, "**/history");
    await use(page, hasTouch, "Ver histórico");
    await expect(says(page, "Buscando o histórico…")).toBeVisible();
    await check(page, "historico-buscando");
    slowly.arrive();
    await expect(says(page, "Não houve correção. Este é o texto original.")).toBeVisible();
    await check(page, "historico-sem-correcao");
    await use(page, hasTouch, "Fechar histórico");
    await expect(versions(page)).toHaveCount(0);

    await next(page, "**/history", (route) => route.abort());
    await use(page, hasTouch, "Ver histórico");
    await expect(alert(page)).toContainText("Não foi possível abrir o histórico");
    await check(page, "historico-falha");
    await next(page, "**/history", (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await use(page, hasTouch, "Tentar de novo");
    await expect(alert(page)).toContainText("Sem permissão");
    await check(page, "historico-sem-permissao");

    farm.revisions.correct(mine, green);
    await use(page, hasTouch, "Tentar de novo");
    await expect(versions(page)).toHaveCount(2);
    await expect(page.locator(".whole")).toContainText("porteira verde");
    await check(page, "historico-corrigido");

    for (let turn = 3; turn <= 22; turn += 1)
      farm.revisions.correct(mine, `Volta ${turn} na porteira do pasto 3.`, "missing_data");
    await use(page, hasTouch, "Fechar histórico");
    await use(page, hasTouch, "Ver histórico");
    await expect(versions(page)).toHaveCount(20);
    await next(page, "**/history", (route) => route.abort());
    await use(page, hasTouch, "Mostrar mais");
    await expect(alert(page)).toContainText("Não foi possível mostrar mais");
    await check(page, "historico-em-partes");
    await use(page, hasTouch, "Tentar de novo");
    await expect(versions(page)).toHaveCount(22);
    await expect(versions(page).nth(20)).toBeFocused();
  });

  test("F03-CA6 • a autora vê que houve correção e lê o histórico, sem outras ações", async ({
    page,
    context,
    hasTouch,
  }) => {
    await start(context, page, {
      who: "lia",
      before: (farm) => farm.revisions.correct(mine, green),
    });
    await expect(page.getByText("A gestão corrigiu esta anotação.")).toBeVisible();
    await expect(button(page, "Corrigir anotação")).toHaveCount(0);
    await expect(button(page, "Retirar por privacidade")).toHaveCount(0);
    await use(page, hasTouch, "Ver histórico");
    await expect(versions(page)).toHaveCount(2);
    await check(page, "detalhe-autora");
  });

  test("F03-CA6 • corrigir por toque ou teclado, dos erros nos campos até a correção salva", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page);
    await use(page, hasTouch, "Corrigir anotação");
    await expect(page.getByRole("heading", { name: "Corrigir a anotação" })).toBeFocused();
    await check(page, "corrigir");
    await box(page).fill("");
    await use(page, hasTouch, "Salvar correção");
    await expect(box(page)).toBeFocused();
    await expect(says(page, "Escolha o motivo da correção.")).toBeVisible();
    await check(page, "corrigir-erros");

    if (hasTouch) {
      await box(page).fill(green);
      await reason(page).selectOption({ label: "Texto incorreto" });
    } else {
      // Só com o teclado, na ordem em que se lê.
      const [line = "", rest = ""] = green.split("\n");
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
      await page.keyboard.type(rest);
      await page.keyboard.press("Tab");
      await expect(reason(page)).toBeFocused();
      await page.keyboard.type("Tex");
    }
    await expect(box(page)).toHaveValue(green);
    await expect(reason(page)).toHaveValue("wrong_text");
    await next(page, "**/corrections", (route) => route.abort());
    await use(page, hasTouch, "Salvar correção");
    await expect(alert(page)).toContainText("A correção não foi salva");
    await check(page, "corrigir-falha");

    farm.revisions.correct(mine, "Consertar a porteira branca do pasto 3.", "other");
    await use(page, hasTouch, "Tentar de novo");
    await expect(says(page, "Esta anotação mudou")).toBeVisible();
    await expect(box(page)).toHaveValue(green);
    await check(page, "corrigir-conflito");
    await use(page, hasTouch, "Ler a versão atual");
    await expect(says(page, "Como está agora")).toBeFocused();
    await expect(box(page)).toHaveValue(green);
    await check(page, "corrigir-relida");

    const slowly = await hold(farm, page, "**/corrections");
    await use(page, hasTouch, "Salvar correção");
    await expect(button(page, "Salvando…")).toBeVisible();
    await check(page, "corrigir-salvando");
    slowly.arrive();
    await expect(says(page, "Correção salva")).toBeFocused();
    await expect(page.locator(".whole")).toContainText("porteira verde");
    await check(page, "corrigida");
    expect(farm.revisions.versions(mine), `${width} px, letra ${letter}`).toHaveLength(3);
  });

  test("F03-CA6 • retirar por toque ou teclado, da pergunta até a anotação não disponível", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page);
    await use(page, hasTouch, "Retirar por privacidade");
    await expect(page.getByRole("heading", { name: "Retirar esta anotação?" })).toBeFocused();
    await check(page, "retirar");
    await use(page, hasTouch, "Cancelar");
    await expect(button(page, "Retirar por privacidade")).toBeFocused();
    await use(page, hasTouch, "Retirar por privacidade");
    await next(page, "**/restrict", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
    await use(page, hasTouch, "Retirar anotação");
    await expect(alert(page)).toContainText("A anotação não foi retirada");
    await check(page, "retirar-falha");

    farm.revisions.correct(mine, green);
    await use(page, hasTouch, "Retirar anotação");
    await expect(says(page, "Esta anotação mudou")).toBeVisible();
    await check(page, "retirar-conflito");
    await use(page, hasTouch, "Ler a versão atual");
    await expect(says(page, "Como está agora")).toBeFocused();
    await check(page, "retirar-relida");

    const slowly = await hold(farm, page, "**/restrict");
    await use(page, hasTouch, "Retirar anotação");
    await expect(button(page, "Retirando…")).toBeVisible();
    await check(page, "retirando");
    slowly.arrive();
    await expect(says(page, "Anotação retirada")).toBeFocused();
    await check(page, "retirada");
    await page.reload();
    await expect(says(page, "Esta anotação não está disponível")).toBeVisible();
    await check(page, "nao-disponivel");
    expect(farm.notes, `${width} px, letra ${letter}`).toHaveLength(1);
  });

  test("F03-CA6 e CA8 • aviso de que a gestão retirou uma anotação ainda guardada no aparelho", async ({
    page,
    context,
    hasTouch,
  }) => {
    await simulate(context, [], "lia", { prepared: ["lia"] });
    await page.goto("/");
    await expect(ready(page)).toBeVisible(slow);
    await context.route("**/api/notes", (route) => reply(route, 410, { code: "RECORD_WITHDRAWN" }));
    await write(page, gate);
    const notice = says(page, "A gestão retirou uma anotação.");
    await expect(notice).toBeVisible(slow);
    await expect(page.getByText(gate)).toHaveCount(0);
    await check(page, "aviso-retirada");
    await use(page, hasTouch, "Entendi");
    await expect(notice).toHaveCount(0);
  });
});
