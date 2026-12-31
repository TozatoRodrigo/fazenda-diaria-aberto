import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { openVault, sealWork, type Work } from "../../web/cipher.js";
import { holdDisk, phrases, put, sealFor, vaultOf } from "./device.js";
import { type Farm, noteId, people, simulate, type Who } from "./farm.js";
import { milking, tank1 } from "./farm-entries.js";
import { fillToday, latestText } from "./farm-today.js";
import { forecastAt } from "./farm-weather.js";
import { matrix } from "./matrix.js";
import { button, comeBack, go, ready, slow, title } from "./screen.js";
import { control, moved, watch } from "./still.js";

// MVP-B4 e MVP-B5: nenhum atalho muda de lugar depois de aparecer, em cada tamanho da matriz, com a
// resposta que chega, demora, falha ou se perde. `watch` olha todos os quadros.
test.describe.configure({ timeout: 90_000 });

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const panel = (page: Page) => region(page, "Resumo do dia");
const lineOf = (page: Page, name: string) => region(page, name).getByRole("status");
/** Os sete atalhos das listas, embaixo do resumo. */
const lists = (page: Page) => page.locator(".first > .rows a");
const diary = (page: Page) => region(page, "No Diário").getByRole("link", { name: "Abrir diário" });

const day = "days/status";
const values = "today";
const pending = "entries/search";
const stock = "lots/search";
const notes = "notes/search";
/** O que falta resolver junta lançamentos, coletas e os nomes dos lugares. */
const unresolved = [pending, "collections/search", "options/search"];
const all = [day, values, ...unresolved, stock, notes, "forecast"];
const failures = ["503", "se perde"] as const;

const at = "2026-06-08T19:40:00.000Z";
const work: Work = {
  occurredAt: at,
  day: "2026-06-08",
  operation: milking("987.5", { lotId: tank1.id }),
  place: tank1.label,
};
const note = { text: "Consertar a porteira do pasto 3", occurredAt: at };
/** Põe no disco uma anotação e um lançamento, cifrados como o aplicativo cifra. */
async function keep(page: Page, farm: Farm, who: Who, status: "waiting" | "refused") {
  const vault = await vaultOf(who, people[who], farm.device);
  const opened = await openVault(vault, { phrase: phrases[who] });
  if (!opened) throw new Error("A frase não abre este cofre.");
  await put(page, "items", {
    ...(await sealFor(vault, phrases[who], noteId(1), note)),
    status,
  });
  await put(page, "items", { ...(await sealWork(opened, noteId(2), work)), status });
}

/** A Conta inteira, com a guarda do aparelho aberta. Daqui em diante, vigia as telas. */
async function account(page: Page) {
  await expect(title(page, "Conta")).toBeVisible();
  await expect(button(page, "Trocar a frase do aparelho")).toBeVisible(slow);
  await watch(page);
}

/** Na Conta, com o dia da história no servidor e Hoje ainda por pedir. */
async function start(context: BrowserContext, page: Page, prepare?: (farm: Farm) => Promise<void>) {
  const time = new Date("2026-06-08T16:42:00-03:00");
  await context.clock.setFixedTime(time);
  const farm = await simulate(context, [], "gestao");
  farm.days.now = time.toISOString();
  farm.weather.forecast = forecastAt(time);
  fillToday(farm);
  const net = await control(page, farm);
  await page.goto("/#/conta");
  await account(page);
  await prepare?.(farm);
  return net;
}

/** Tudo o que Hoje pede já está na tela, e o resumo tem os valores. */
async function isWhole(page: Page) {
  await expect(lineOf(page, "Situação do dia")).toHaveText("Consulta das 16h42");
  await expect(lineOf(page, "Resumo do dia")).toHaveText("Valores das 16h42");
  await expect(region(page, "Por resolver").getByRole("link")).toHaveCount(2);
  await expect(lineOf(page, "Venda de café")).toHaveText("Consulta das 16h42");
  await expect(lists(page)).toHaveCount(7);
  await expect(region(page, "No Diário")).toContainText(latestText);
}

matrix("MVP", () => {
  test("MVP-B5 • o resumo demora e depois chega, falha ou se perde: as listas esperam por ele, e nenhum atalho muda de lugar", async ({
    page,
    context,
  }) => {
    const net = await start(context, page);
    for (const ending of [...failures, "chega"] as const) {
      net.hold(...all);
      await page.reload();
      await account(page);
      await go(page, "#/hoje", "Hoje");

      // Tudo chega antes do resumo. O que fica embaixo dele ainda não aparece, e a tela diz por quê.
      for (const path of [notes, "forecast", day]) net.settle(path);
      await expect(lineOf(page, "Situação do dia")).toHaveText("Consulta das 16h42");
      await expect(lineOf(page, "Resumo do dia")).toHaveText("Consultando os valores…");
      await expect(panel(page)).toContainText("As listas aparecem aqui em seguida.");
      await expect(lists(page)).toHaveCount(0);
      await expect(diary(page)).toHaveCount(0);
      expect(await moved(page), `esperando, ${ending}`).toEqual({});

      net.settle(values, ending);
      if (ending === "chega") {
        // Os valores já se veem. As listas esperam também o que falta resolver, que cresce acima delas.
        await expect(lineOf(page, "Resumo do dia")).toHaveText("Valores das 16h42");
        await expect(lists(page)).toHaveCount(0);
        for (const path of unresolved) net.settle(path);
        await expect(region(page, "Por resolver").getByRole("link")).toHaveCount(2);
      } else await expect(panel(page)).toContainText("Não foi possível consultar os valores");
      await expect(lists(page)).toHaveCount(7);
      await expect(diary(page)).toHaveCount(0);
      for (const path of [stock, ...unresolved]) net.settle(path);
      await expect(diary(page)).toBeVisible();
      expect(await moved(page), `resumo: ${ending}`).toEqual({});

      if (ending !== "chega") {
        await button(page, "Tentar de novo").click();
        await isWhole(page);
        expect(await moved(page), `tentar de novo, ${ending}`).toEqual({});
      }
      await go(page, "#/conta", "Conta");
    }
  });

  test("MVP-B4 • a releitura que falha é dita na linha da consulta, com a hora dos dados que ficaram, e nada sai do lugar", async ({
    page,
    context,
  }) => {
    const net = await start(context, page);
    await go(page, "#/hoje", "Hoje");
    await isWhole(page);
    await moved(page);
    for (const ending of failures) {
      const why = ending === "503" ? "Sistema fora do ar." : "Sem resposta.";
      const former = "Dados anteriores · 16h42.";
      const cases: [string[], Record<string, string>][] = [
        [[day], { "Situação do dia": `${former} ${why}` }],
        [[values], { "Resumo do dia": `${former} ${why} Toque em Atualizar.` }],
        [[pending], { "Resumo do dia": "Valores das 16h42. Pendências anteriores · 16h42." }],
        [[stock], { "Venda de café": `${former} ${why} Toque em Atualizar.` }],
        [
          all,
          {
            "Situação do dia": `${former} ${why}`,
            "Resumo do dia": `${former} ${why} Toque em Atualizar.`,
          },
        ],
      ];
      for (const [paths, told] of cases) {
        net.always(ending, ...paths);
        // Quem volta ao aplicativo relê sem tocar em nada.
        await (ending === "503" ? button(page, "Atualizar").click() : comeBack(page));
        for (const [name, text] of Object.entries(told))
          await expect(lineOf(page, name)).toHaveText(text);
        // O que se sabia continua na tela, sem aviso novo no meio.
        await expect(page.locator(".first, .today-sale").getByRole("alert")).toHaveCount(0);
        await expect(lists(page)).toHaveCount(7);
        expect(await moved(page), `${paths}: ${ending}`).toEqual({});
        net.always("chega", ...paths);
        await button(page, "Atualizar").click();
        await isWhole(page);
        expect(await moved(page), `${paths}: refeita depois de ${ending}`).toEqual({});
      }
    }
  });

  test("MVP-B5 • a anotação que faltava enviar sai do aparelho, e a linha da fila não muda o lugar dos atalhos de Hoje", async ({
    page,
    context,
  }) => {
    const net = await start(context, page, async (farm) => {
      const vault = await vaultOf("gestao", people.gestao, farm.device);
      const sealed = await sealFor(vault, phrases.gestao, noteId(1), note);
      await put(page, "items", { ...sealed, status: "waiting" });
    });
    net.hold("notes");
    await page.reload();
    await account(page);
    await go(page, "#/hoje", "Hoje");
    await expect(page.getByRole("link", { name: /^Falta enviar/ })).toBeVisible(slow);
    await isWhole(page);
    expect(await moved(page), "com a fila").toEqual({});
    net.settle("notes");
    await expect(ready(page)).toBeVisible();
    await expect(region(page, "No Diário")).toContainText(note.text);
    expect(await moved(page), "sem a fila").toEqual({});
  });

  test("MVP-B5 • “Ver diário” e os outros atalhos de Meus registros ficam no lugar enquanto a guarda abre, a lista chega ou falha e a fila tenta enviar", async ({
    page,
    context,
  }) => {
    await context.clock.setFixedTime(new Date("2026-06-08T16:42:00-03:00"));
    const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
    const net = await control(page, farm);
    // Outra aba ocupa o disco, e a leitura desta espera como em um aparelho lento.
    const other = await context.newPage();
    await other.goto("/");
    await expect(ready(other)).toBeVisible(slow);
    const diary = page.getByRole("main").getByRole("link", { name: "Ver diário" });
    const arrivals = region(page, "Lançamentos recebidos");
    const header = page.locator(".records > header").getByRole("status");
    const top = () => diary.evaluate((link) => link.getBoundingClientRect().top + scrollY);
    /** Abre a tela com o disco e a lista no caminho, e devolve a altura do atalho antes deles. */
    const open = async () => {
      const disk = await holdDisk(other, "items");
      net.hold(pending, notes);
      await page.goto("/#/conta");
      await page.reload();
      await go(page, "#/registros", "Meus registros");
      await expect(header).toHaveText("Abrindo o que está guardado neste aparelho…");
      await watch(page);
      await expect(diary).toBeVisible();
      const before = await top();
      await disk.release();
      await expect(arrivals).toContainText("Buscando os lançamentos recebidos…", slow);
      expect(await top()).toBe(before);
      return before;
    };

    // Nada no aparelho.
    for (const ending of [...failures, "chega"] as const) {
      const before = await open();
      net.settle(pending, ending);
      if (ending === "chega") {
        await expect(page.getByText("Nada esperando envio")).toBeVisible();
        net.settle(notes);
        await expect(page.getByText("Sua primeira anotação vai aparecer aqui")).toBeVisible();
      } else await expect(button(page, "Buscar de novo")).toBeVisible();
      expect(await top()).toBe(before);
      expect(await moved(page), `vazia, ${ending}`).toEqual({});
      net.settle(notes);
    }

    // Dois recusados no aparelho e dois que já chegaram.
    await keep(other, farm, "lia", "refused");
    for (const minute of [10, 20])
      farm.entries.add(people.lia.person, `06-08T15:${minute}`, { operation: milking("120") });
    const before = await open();
    await expect(header).toHaveText("Falta enviar 1 anotação e 1 lançamento");
    net.settle(pending);
    await expect(arrivals.getByRole("link", { name: "Ver registro" })).toHaveCount(2);
    expect(await top()).toBe(before);
    expect(await moved(page), "com a lista").toEqual({});
    for (const ending of failures) {
      net.always(ending, pending);
      await button(page, "Atualizar").click();
      await expect(arrivals.getByRole("status")).toHaveText(
        `Dados anteriores · 16h42. ${ending === "503" ? "Sistema fora do ar." : "Sem resposta."}`,
      );
      net.always("chega", pending);
      await button(page, "Atualizar").click();
      await expect(arrivals.getByRole("status")).toHaveText("2 lançamentos");
      expect(await moved(page), `relida, ${ending}`).toEqual({});
    }

    // O envio que a pessoa pede e não chega. O de quem espera sai sozinho, e “Ver diário” não desce.
    net.hold("notes", "entries");
    await button(page, "Enviar agora").click();
    await expect(button(page, "Enviando…")).toBeVisible();
    await expect(header).toHaveText("Enviando…");
    expect(await moved(page), "enviando").toEqual({});
    net.settle("notes");
    net.settle("entries");
    await expect(page.getByText("Recebida no Diário")).toBeVisible();
    await expect(button(page, "Enviando…")).toHaveCount(0);
    expect(await top()).toBe(before);
  });
});
