import { expect, type Page, test } from "@playwright/test";
import { holdDisk, phrases, put, sealFor, vaultOf, wipe } from "./device.js";
import { enter, gate, hold, next, note, noteId, people, reply, simulate } from "./farm.js";
import { inspect as check } from "./inspect.js";
import { asksUpdate, button, isLost, lost, ready, saved, write } from "./screen.js";
import { learn } from "./translations.js";

// M1, M4 e M5 com a API simulada: cada situação em cada tamanho.
test.describe.configure({ timeout: 90_000 });

/** Conferir uma frase leva cerca de um segundo de cálculo, e mais com o computador ocupado. */
const slow = { timeout: 20_000 };

/** Largura, altura e letra. A letra dobrada na tela mais estreita é onde o texto menos cabe. */
const sizes = [
  [320, 568, 16],
  [320, 568, 32],
  [390, 844, 16],
  [768, 1024, 16],
  [1024, 768, 16],
  [1280, 900, 16],
  [1440, 900, 16],
] as const;

const week = [
  note(1, "lia", "06-08T16:35", gate),
  note(2, "beto", "06-07T14:10", "Trocamos o trinco da porteira do curral."),
  note(3, "lia", "06-06T09:20", "Terminamos de pintar a porteira da entrada."),
];
/** Texto comprido, com linhas em branco e uma palavra que não cabe em nenhuma largura. */
const long = Array.from(
  { length: 12 },
  (_, index) => `Volta ${index + 1}. ${index === 1 ? "porteira".repeat(20) : gate}`,
).join("\n\n");
const offlineNote = "Consertar a porteira do pasto 3\nOrçamento de R$ 80";
const month = Array.from({ length: 25 }, (_, index) => {
  const day = String(7 - Math.floor(index / 5)).padStart(2, "0");
  return note(index + 1, "lia", `06-${day}T${17 - (index % 5)}:00`, index ? gate : long);
});

async function go(page: Page, hash: string, title: string) {
  await page.evaluate((to) => location.assign(to), hash);
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
}

const enlarge = async (page: Page, letter: number) => {
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: letter, fixed: 13 } });
};
const named = (name: string, letter: number) => (letter > 16 ? `letra-200-${name}` : name);

for (const [width, height, letter] of sizes) {
  const larger = letter > 16;
  const inspect = (page: Page, name: string) => check(page, named(name, letter));

  test.describe(`${width} × ${height}${larger ? ", letra a 200%" : ""}`, () => {
    // No toque, a tela chama o aparelho de celular ou tablet, como na mão da pessoa.
    test.use({ viewport: { width, height }, hasTouch: width < 1280 });
    if (larger) test.beforeEach(({ page }) => enlarge(page, letter));

    test("M1, M4 e M5 • entrada", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [], null, { prepared: [] });
      const checking = await hold(farm, page, "**/api/session");
      await page.goto("/");
      await expect(page.getByText("Conferindo o acesso…")).toBeVisible();
      await inspect(page, "conferindo");
      checking.lose();
      await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
      await inspect(page, "sem-conexao");
      await page.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
      await inspect(page, "entrar");
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page.getByText("Escreva sua identificação.")).toBeVisible();
      await inspect(page, "entrar-em-branco");
      await page.getByLabel("Identificação").fill("lia");
      await page.getByLabel("Senha", { exact: true }).fill("errada");
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page.getByText("Não foi possível entrar.")).toBeVisible();
      await inspect(page, "entrar-recusado");
      const entering = await hold(farm, page, "**/api/session");
      await enter(page, "lia");
      await expect(page.getByRole("button", { name: "Entrando…" })).toBeVisible();
      await inspect(page, "entrando");
      entering.arrive();
      await expect(
        page.getByRole("heading", { name: "Crie a frase deste aparelho" }),
      ).toBeVisible();
      await inspect(page, "frase");
    });

    test("M1, M4 e M5 • frase do aparelho", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: [] });
      const phrase = page.getByLabel("Frase do aparelho", { exact: true });
      const field = page.getByLabel("Sua anotação");
      await page.goto("/");
      await page.getByRole("link", { name: "Anotação livre" }).click();
      await field.fill(gate);
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
      await inspect(page, "livre-sem-preparo");
      await page.getByRole("button", { name: "Preparar este aparelho" }).click();
      await expect(page.getByText("Para criar a frase deste aparelho")).toBeVisible();
      await inspect(page, "entrar-para-a-frase");
      farm.password = "trinco novo 7";
      await enter(page, "lia", farm.password);
      for (const [typed, message, name] of [
        ["segredo", "Use pelo menos 10 caracteres.", "frase-curta"],
        ["abcdefghij", "Essa frase é fácil de adivinhar.", "frase-facil"],
        ["Trinco Novó 7 ", "A frase precisa ser diferente da sua senha.", "frase-igual"],
      ] as const) {
        await phrase.fill(typed);
        await page.getByRole("button", { name: "Guardar e continuar" }).click();
        await expect(page.getByText(message)).toBeVisible(slow);
        await inspect(page, name);
      }
      await phrase.fill(phrases.lia);
      const preparing = await holdDisk(page, "vaults");
      await page.getByRole("button", { name: "Guardar e continuar" }).click();
      await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
      await inspect(page, "frase-guardando");
      await preparing.release();
      await expect(field).toHaveValue(gate, slow);
      await expect(page.getByText("Pronto para anotar sem sinal")).toBeVisible(slow);
    });

    test("M1, M4 e M5 • escrita", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      const field = page.getByLabel("Sua anotação");
      await page.goto("/");
      await expect(page.getByText("0 anotações")).toBeVisible();
      await inspect(page, "anotar-vazio");
      await page.getByRole("link", { name: "Anotação livre" }).click();
      await expect(page.getByText("Pronto para anotar sem sinal")).toBeVisible(slow);
      await inspect(page, "livre");
      await page.getByRole("button", { name: "Salvar" }).click();
      await inspect(page, "livre-em-branco");
      await field.fill(gate);
      const saving = await holdDisk(page, "items");
      const sending = await hold(farm, page, "**/api/notes");
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByRole("button", { name: "Salvando…" })).toBeVisible();
      // O aviso da saída espera vazio na mesma tela. Só um aviso fala.
      await expect(page.getByRole("main").getByRole("status").filter({ hasText: /\S/ })).toHaveText(
        "Salvando a anotação…",
      );
      await expect(field).toHaveAttribute("readonly");
      await inspect(page, "livre-salvando");
      await saving.release();
      await expect(page.getByRole("heading", { name: "Anotação salva" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Enviando…" })).toBeVisible();
      await inspect(page, "livre-enviando");
      sending.lose();
      await expect(page.getByText("Envio sem confirmação")).toBeVisible();
      await expect(page.getByRole("button", { name: "Enviar agora" })).toBeVisible();
      await inspect(page, "livre-sem-confirmacao");
      await page.getByRole("button", { name: "Enviar agora" }).click();
      await expect(page.getByText("Recebida no Diário")).toBeVisible();
      await inspect(page, "livre-salva");
      await go(page, "#/conta", "Conta");
      await inspect(page, "conta");
      await go(page, "#/hoje", "Esta tela é da gestão");
      await inspect(page, "hoje-sem-permissao");
    });

    test("M1, M4 e M5 • Diário e Hoje", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T17:00:00-03:00") });
      const farm = await simulate(context, [], "gestao");
      const latest = await hold(farm, page, "**/api/notes/search");
      await page.goto("/");
      await expect(page.getByText("Buscando…")).toBeVisible();
      // O resumo do dia vem em outra resposta. Sem ele, a tela mudaria no meio da conferência.
      await expect(page.getByLabel("Contar custos desde")).toBeVisible(slow);
      await inspect(page, "hoje-buscando");
      latest.arrive();
      await expect(page.getByText("Ainda não chegou nenhuma anotação.")).toBeVisible();
      await inspect(page, "hoje-vazio");
      const list = await hold(farm, page, "**/api/notes/search");
      await go(page, "#/diario", "Diário");
      await expect(page.getByText("Buscando as anotações…")).toBeVisible();
      await inspect(page, "diario-buscando");
      list.arrive();
      await expect(page.getByRole("link", { name: "Escrever anotação" })).toBeVisible();
      await inspect(page, "diario-vazio");
      farm.notes.push(...week);
      await go(page, "#/hoje", "Hoje");
      await expect(page.getByText(gate)).toBeVisible();
      await inspect(page, "hoje");
      await next(page, "**/api/notes/search", (route) => reply(route, 200, { items: "?" }));
      await go(page, "#/diario", "Diário");
      await expect(page.getByText("Não foi possível abrir o Diário")).toBeVisible();
      await inspect(page, "diario-falhou");
      await page.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(page.getByText("3 anotações")).toBeVisible();
      await inspect(page, "diario");
      const whole = await hold(farm, page, `**/api/notes/${noteId(1)}`);
      await page.getByRole("link", { name: gate }).click();
      await expect(page.getByText("Abrindo a anotação…")).toBeVisible();
      await inspect(page, "nota-abrindo");
      whole.arrive();
      await expect(page.getByText("Recebida no Diário")).toBeVisible();
      await inspect(page, "nota");
      await page.evaluate((to) => location.assign(to), `#/diario/${noteId(99)}`);
      await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
      await inspect(page, "nota-indisponivel");
      await go(page, "#/diario", "Diário");
      const newer = await hold(farm, page, "**/api/notes/search");
      await page.getByRole("button", { name: "Atualizar" }).click();
      await expect(page.getByText("Buscando…")).toBeVisible();
      await inspect(page, "diario-atualizando");
      newer.lose();
      await expect(page.getByText("Dados anteriores")).toBeVisible();
      await inspect(page, "diario-antigo");
      await next(page, "**/api/notes/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
      await go(page, "#/conta", "Conta");
      await go(page, "#/diario", "Diário");
      await expect(page.getByText("Sem permissão")).toBeVisible();
      await inspect(page, "diario-sem-permissao");
    });

    test("M1, M4 e M5 • avisos, listas em partes e textos compridos", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [...month], "lia");
      await page.goto("/#/anotar/livre");
      const field = page.getByLabel("Sua anotação");
      await field.fill(long.padEnd(8001, " e o trinco"));
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByText("Passou 1 caractere do limite.")).toBeVisible();
      await inspect(page, "livre-comprida");
      await field.fill(gate);
      (await hold(farm, page, "**/api/notes")).lose();
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByRole("button", { name: "Enviar agora" })).toBeVisible();
      await page.getByRole("button", { name: "Anotar outra" }).click();
      await field.fill(`${gate} Levei o trinco novo.`);
      await next(page, "**/api/notes/search", (route) =>
        reply(route, 503, { code: "UNAVAILABLE" }),
      );
      await go(page, "#/anotar", "O que vai anotar?");
      await expect(page.getByText("Não foi possível abrir o Diário")).toBeVisible();
      await inspect(page, "anotar-falhou");
      await go(page, "#/conta", "Conta");
      await page.getByRole("button", { name: "Sair" }).click();
      await expect(page.getByText("Há um texto que ainda não foi salvo")).toBeVisible();
      await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible();
      await inspect(page, "conta-com-texto");
      const leaving = await hold(farm, page, "**/api/session/logout");
      await page.getByRole("button", { name: "Sair e apagar o texto" }).click();
      await expect(page.getByRole("button", { name: "Saindo…" })).toBeVisible();
      await inspect(page, "conta-saindo");
      leaving.lose();
      await expect(page.getByText("A saída não foi confirmada")).toBeVisible();
      await inspect(page, "conta-falhou");
      await page.clock.fastForward("15:00");
      await expect(page.getByText("volta quando a mesma pessoa entrar")).toBeVisible();
      await inspect(page, "entrar-bloqueado");
      await enter(page, "lia");
      await go(page, "#/diario", "Diário");
      await expect(page.getByText("Mostrando 20 de 26 anotações")).toBeVisible();
      await inspect(page, "diario-em-partes");
      const older = await hold(farm, page, "**/api/notes/search");
      await page.getByRole("button", { name: "Mostrar mais" }).click();
      await expect(page.getByRole("button", { name: "Buscando…" })).toBeVisible();
      await inspect(page, "diario-buscando-mais");
      older.lose();
      await expect(page.getByText("Não foi possível mostrar mais")).toBeVisible();
      await inspect(page, "diario-em-partes-falhou");
      await next(page, `**/api/notes/${noteId(1)}`, (route) => route.abort());
      await page.getByRole("link", { name: "Volta 1." }).click();
      await expect(page.getByText("Não foi possível abrir a anotação")).toBeVisible();
      await inspect(page, "nota-falhou");
      await page.getByRole("article").getByRole("button", { name: "Tentar de novo" }).click();
      await expect(page.getByText("Recebida no Diário")).toBeVisible();
      await inspect(page, "nota-comprida");
    });

    test("M1, M4 e M5 • sem sinal, escrever e guardar", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T23:50:00-03:00") });
      const farm = await simulate(context, [...week], "lia", { prepared: ["lia"] });
      const sendNow = page.getByRole("button", { name: "Enviar agora" });
      await page.goto("/");
      await expect(page.getByText("Pronto para anotar sem sinal")).toBeVisible(slow);
      await expect(page.getByText("2 anotações")).toBeVisible();
      await farm.signal(false);
      await expect(page.getByText("Sem sinal", { exact: true })).toBeVisible();
      await inspect(page, "sem-sinal-anotar");
      await page.getByRole("link", { name: "Anotação livre" }).click();
      await page.getByLabel("Sua anotação").fill(offlineNote);
      await inspect(page, "sem-sinal-livre");
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
      await expect(sendNow).toBeVisible();
      await inspect(page, "sem-sinal-salva");
      await sendNow.click();
      await expect(page.getByText("O sistema não respondeu")).toBeVisible();
      await inspect(page, "sem-sinal-enviar-agora");
      await page.getByRole("link", { name: "Ver em Meus registros" }).click();
      await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible();
      await inspect(page, "sem-sinal-registros");
      await go(page, "#/anotar", "O que vai anotar?");
      await inspect(page, "sem-sinal-pendencia");
      await go(page, "#/conta", "Conta");
      await page.getByRole("button", { name: "Sair" }).click();
      await expect(page.getByText("Ela fica guardada neste aparelho")).toBeVisible();
      await inspect(page, "sem-sinal-conta");
    });

    test("M1, M4 e M5 • o navegador apagou o que estava guardado", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      const save = async (text: string, until: string) => {
        await page.getByLabel("Sua anotação").fill(text);
        await page.getByRole("button", { name: "Salvar" }).click();
        await expect(page.getByText(until)).toBeVisible();
      };
      const again = () => page.getByRole("button", { name: "Anotar outra" }).click();
      await page.goto("/#/anotar/livre");
      await expect(page.getByText("Pronto para anotar sem sinal")).toBeVisible(slow);
      await save("Trocamos o trinco da porteira do curral.", "Recebida no Diário");
      await again();
      await farm.signal(false);
      await save(long, "Falta enviar à gestão");
      await again();
      await save(offlineNote, "Falta enviar à gestão");
      await wipe(page);
      await isLost(page);
      await inspect(page, "sumiu-salva");
      // Quem usa só o teclado ouve o aviso e segue para os dois botões.
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Ver diário" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Anotar outra" })).toBeFocused();
      await go(page, "#/registros", "Meus registros");
      await expect(lost(page)).toHaveCount(2);
      await expect(page.getByRole("button", { name: "Preparar este aparelho" })).toBeVisible();
      await inspect(page, "sumiu-registros");
      await go(page, "#/conta", "Conta");
      await page.getByRole("button", { name: "Sair" }).click();
      await expect(page.getByRole("link", { name: "Ver Meus registros" })).toBeVisible();
      await inspect(page, "sumiu-conta");
    });

    test("M1, M4 e M5 • abrir sem sinal", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T23:50:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      const open = page.getByRole("button", { name: "Abrir", exact: true });
      const phrase = page.getByLabel("Frase do aparelho", { exact: true });
      const here = await vaultOf("lia", people.lia, farm.device);
      const kept = { text: offlineNote, occurredAt: "2026-06-09T02:50:00.000Z" };
      learn(context, kept.text);
      await page.goto("/#/registros");
      await expect(page.getByText("Nada esperando envio")).toBeVisible(slow);
      await farm.signal(false);
      await put(page, "items", await sealFor(here, phrases.lia, noteId(1), kept));
      await page.reload();
      await expect(page.getByRole("heading", { name: "Abrir sem sinal" })).toBeVisible();
      await inspect(page, "abrir");
      await open.click();
      await expect(page.getByText("Escreva a frase do aparelho.")).toBeVisible();
      await inspect(page, "abrir-em-branco");
      await page.getByLabel("Seu nome no aplicativo").fill("Lia");
      await phrase.fill("abacate viola neblina sina");
      await open.click();
      await expect(page.getByText("Confira o nome e a frase.")).toBeVisible(slow);
      await inspect(page, "abrir-recusado");
      for (let error = 2; error <= 5; error += 1) {
        await open.click();
        await expect(page.getByRole("button", { name: "Abrindo…" })).toBeVisible();
        await expect(open).toBeVisible(slow);
      }
      await expect(page.getByText("Espere 1 minuto")).toBeVisible();
      await inspect(page, "abrir-espera");
      await page.clock.fastForward("01:01");
      await phrase.fill(phrases.lia);
      // Só a imagem. A falta de espaço de verdade está em offline-limits.spec.ts.
      const original = await page.evaluateHandle(() => {
        const { put } = IDBObjectStore.prototype;
        IDBObjectStore.prototype.put = () => {
          throw new DOMException("", "QuotaExceededError");
        };
        return put;
      });
      await open.click();
      await expect(page.getByText("Falta espaço neste aparelho.")).toBeVisible();
      await inspect(page, "abrir-sem-espaco");
      await original.evaluate((put) => {
        IDBObjectStore.prototype.put = put;
      });
      await open.click();
      await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible(slow);
      await go(page, "#/diario", "O Diário precisa de sinal");
      await inspect(page, "sem-sinal-diario");
      farm.who = null;
      await farm.signal(true);
      await go(page, "#/registros", "Meus registros");
      await page.getByRole("button", { name: "Enviar agora" }).click();
      await expect(page.getByText("Entre de novo para enviar")).toBeVisible();
      await inspect(page, "registros-entre-de-novo");
    });

    test("M1, M4 e M5 • guarda de um aplicativo mais novo", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      await page.goto("/");
      await expect(ready(page)).toBeVisible(slow);
      const vault = await vaultOf("lia", people.lia, farm.device);
      await put(page, "vaults", { ...vault, format: 2 });
      await page.goto("/#/registros");
      await page.reload();
      await asksUpdate(page);
      await inspect(page, "registros-atualizar");
      await go(page, "#/anotar/livre", "O que aconteceu?");
      await expect(
        page.getByText("Atualize o aplicativo para anotar neste aparelho"),
      ).toBeVisible();
      await inspect(page, "livre-atualizar");
      await page.getByLabel("Sua anotação").fill(offlineNote);
      await button(page, "Salvar").click();
      await expect(page.getByRole("alert")).toContainText("A anotação não foi guardada.");
      await inspect(page, "livre-atualizar-salvar");
    });

    test("MVP-B1 • Meus registros diz que está abrindo o que o aparelho guardou, e só depois o que achou", async ({
      page,
      context,
    }) => {
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      const status = page.locator(".records > header").getByRole("status");
      const opening = "Abrindo o que está guardado neste aparelho…";
      const nothing = page.getByText("Nada esperando envio");
      // Outra aba ocupa o disco, e a leitura desta espera como em um aparelho lento.
      const other = await context.newPage();
      await other.goto("/");
      await expect(ready(other)).toBeVisible(slow);

      let disk = await holdDisk(other, "items");
      await page.goto("/#/registros");
      await expect(status).toHaveText(opening);
      await expect(nothing).toHaveCount(0);
      await inspect(page, "registros-abrindo");
      await disk.release();
      await expect(nothing).toBeVisible(slow);
      await expect(status).not.toHaveText(opening);

      const here = await vaultOf("lia", people.lia, farm.device);
      const kept = { text: offlineNote, occurredAt: "2026-06-08T11:20:00.000Z" };
      const item = await sealFor(here, phrases.lia, noteId(1), kept);
      await put(other, "items", { ...item, status: "refused" });
      disk = await holdDisk(other, "items");
      await page.reload();
      await expect(status).toHaveText(opening);
      await expect(nothing).toHaveCount(0);
      await disk.release();
      await expect(page.getByRole("listitem")).toHaveCount(1, slow);
      await expect(status).not.toHaveText(opening);
    });

    test("M1, M4 e M5 • Meus registros em cada situação", async ({ page, context }) => {
      await page.clock.install({ time: new Date("2026-06-08T17:00:00-03:00") });
      const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
      await page.goto("/#/registros");
      await expect(page.getByText("Nada esperando envio")).toBeVisible(slow);
      await inspect(page, "registros-vazio");

      const here = await vaultOf("lia", people.lia, farm.device);
      const before = await vaultOf("lia", people.lia, noteId(8));
      const kept = (vault: typeof here, order: number, text: string) => {
        const occurredAt = `2026-06-08T1${order}:20:00.000Z`;
        learn(context, text);
        return sealFor(vault, phrases.lia, noteId(order), { text, occurredAt });
      };
      await put(page, "vaults", before);
      await put(page, "items", await kept(here, 1, offlineNote));
      await put(page, "items", { ...(await kept(here, 2, long)), status: "refused" });
      await put(page, "items", { ...(await kept(here, 3, gate)), format: 3 });
      await put(page, "items", { ...(await kept(here, 4, gate)), sealed: new ArrayBuffer(64) });
      await put(page, "items", await kept(before, 5, "Trocamos o trinco da porteira do curral."));
      await next(page, "**/api/notes", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
      await page.reload();
      await expect(page.getByText("Envio sem confirmação")).toBeVisible();
      await expect(page.getByRole("listitem")).toHaveCount(4);
      await expect(page.getByRole("button", { name: "Enviar agora" })).toBeVisible();
      await inspect(page, "registros-situacoes");
      // Aberto o cofre, o envio começa sozinho. A resposta é segurada antes, para ele não passar.
      const sending = await hold(farm, page, "**/api/session");
      await page.getByLabel("Frase do aparelho", { exact: true }).fill(phrases.lia);
      await page.getByRole("button", { name: "Abrir", exact: true }).click();
      await expect(page.getByText("Guardada em um acesso anterior")).toBeVisible(slow);
      await expect(page.getByRole("button", { name: "Enviando…" })).toBeVisible();
      await inspect(page, "registros-enviando");
      sending.arrive();
      await expect(page.getByText("Recebida no Diário")).toHaveCount(1);
      // A que não foi aceita só vai quando a pessoa pede.
      await page.getByRole("button", { name: "Enviar agora" }).click();
      await expect(page.getByText("Recebida no Diário")).toHaveCount(2);
      // Um deles só um aplicativo mais novo lê: não se sabe se é anotação ou lançamento.
      await expect(page.getByText("5 registros")).toBeVisible();
      await inspect(page, "registros-recebidas");

      // O segredo do servidor mudou: a sessão não abre mais o cofre, a frase abre.
      farm.secret = "outro";
      await page.reload();
      await expect(page.getByText("Abra o que está guardado aqui")).toBeVisible();
      await inspect(page, "registros-fechados");

      farm.secret = "segredo";
      await page.goto("/#/anotar/livre");
      await page.reload();
      await expect(page.getByText("Pronto para anotar sem sinal")).toBeVisible(slow);
      await page.getByLabel("Sua anotação").fill(offlineNote);
      // Só a imagem. A falta de espaço de verdade está em offline.spec.ts.
      await page.evaluate(() => {
        IDBObjectStore.prototype.add = () => {
          throw new DOMException("", "QuotaExceededError");
        };
      });
      await page.getByRole("button", { name: "Salvar" }).click();
      await expect(page.getByText("Falta espaço neste aparelho.")).toBeVisible();
      await inspect(page, "livre-sem-espaco");
    });
  });
}

const starts = [
  ["lia", "equipe em Anotar", "#/anotar", "O que vai anotar?"],
  ["gestao", "gestão em Hoje", "#/hoje", "Hoje"],
] as const;
for (const [who, where, hash, name] of starts)
  for (const [count, warning] of [
    [1, "1 anotação não está mais guardada aqui"],
    [2, "2 anotações não estão mais guardadas aqui"],
  ] as const)
    test(`F01-B7 • ${where}: “${warning}”, sem tirar o lugar de outro aviso`, async ({
      page,
      context,
    }) => {
      await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
      const farm = await simulate(context, [...week], who, { prepared: [who] });
      const line = page.getByRole("link", { name: warning, exact: true });
      const late = page.getByRole("link", { name: "Falta enviar 1 anotação", exact: true });
      // Tudo o que não é caminho para outra tela nem o dia da gestão. Um aviso a mais ainda reprova.
      const notices = page.locator(
        '.first > :not(.choice, .rows, .day-glance, .today, [href="#/tempo"])',
      );
      const inspect = async (situation: string) => {
        for (const [width, height, letter] of [
          [320, 568, 16],
          [320, 568, 32],
          [390, 844, 32],
          [1280, 900, 16],
          [390, 844, 16],
        ] as const) {
          await page.setViewportSize({ width, height });
          await enlarge(page, letter);
          await check(page, named(`${hash.slice(2)}-sumiu-${count}-${situation}`, letter));
        }
      };
      await page.goto(`/${hash}`);
      await expect(ready(page)).toBeVisible(slow);
      await expect(notices).toHaveText([/^Pronto para anotar/]);
      await farm.signal(false);
      for (let order = 1; order <= count; order += 1) {
        await write(page, `${gate} Volta ${order}.`);
        await expect(saved(page)).toBeVisible();
      }
      await wipe(page);
      await isLost(page);
      await go(page, hash, name);
      await expect(line).toBeVisible();

      // Preparar de novo não traz de volta o que o navegador apagou.
      await farm.signal(true);
      await go(page, "#/registros", "Meus registros");
      await button(page, "Preparar este aparelho").click();
      await enter(page, who);
      await page.getByLabel("Frase do aparelho", { exact: true }).fill(phrases[who]);
      await button(page, "Guardar e continuar").click();
      await expect(lost(page)).toHaveCount(count, slow);
      await go(page, hash, name);
      await expect(notices).toHaveText([warning, /^Pronto para anotar/]);
      await inspect("pronto");

      await farm.signal(false);
      await write(page, "Trocamos o trinco da porteira do curral.");
      await expect(saved(page)).toBeVisible();
      await go(page, hash, name);
      await expect(notices).toHaveText([warning, "Falta enviar 1 anotação"]);
      await expect(late).toBeVisible();
      await inspect("falta-enviar");

      await line.press("Enter");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Meus registros");
      await expect(lost(page)).toHaveCount(count);

      // Quem sai apaga o que só esta aba tinha, e o Início para de avisar.
      await farm.signal(true);
      await expect(page.getByText("Recebida no Diário")).toBeVisible();
      await go(page, "#/conta", "Conta");
      await button(page, "Sair").click();
      await button(page, "Sair e apagar o texto").click();
      await enter(page, who);
      await go(page, hash, name);
      await expect(notices).toHaveText([/^Pronto para anotar/]);
    });
