import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, type Page, test } from "@playwright/test";
import { phrases } from "./device.js";
import { enter, gate, note, people, simulate } from "./farm.js";
import { inspect } from "./inspect.js";
import { button, field, phrase, ready, received, saved, slow, title, touch } from "./screen.js";

// O mesmo percurso por teclado, por toque e com zoom, com a API simulada.
test.describe.configure({ timeout: 60_000 });

/** No botão do calendário quem tem o foco é uma parte do campo de data, que o navegador não mostra. */
const focused = (page: Page) => page.locator(':focus, [type="date"]:focus-within');

/** Anda uma parada, confere o contorno e se nada cobre o controle, e devolve papel e nome. */
async function step(page: Page, key = "Tab") {
  await page.keyboard.press(key);
  const seen = await focused(page).evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const middle = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    const { outlineStyle, outlineWidth } = getComputedStyle(element);
    return {
      outline: `${outlineStyle} ${outlineWidth}`,
      inside: top >= 0 && bottom <= innerHeight,
      clear: element.contains(middle),
    };
  });
  const [control = ""] = (await focused(page).ariaSnapshot()).match(/\w+ "[^"]+"/) ?? [];
  expect(seen, control).toEqual({ outline: "solid 3px", inside: true, clear: true });
  return control;
}

/** Quanto da tela muda de cor, com 3:1 ou mais, só por causa do contorno do controle em foco. */
async function ringOf(page: Page, ruler: Page) {
  const box = await focused(page).boundingBox();
  const size = page.viewportSize();
  if (!box || !size) throw new Error("Falta o controle em foco.");
  const x = Math.max(0, box.x - 8);
  const y = Math.max(0, box.y - 8);
  const width = Math.min(size.width, box.x + box.width + 8) - x;
  const height = Math.min(size.height, box.y + box.height + 8) - y;
  const shot = async () =>
    (await page.screenshot({ clip: { x, y, width, height }, caret: "hide" })).toString("base64");
  const ringed = await shot();
  await focused(page).evaluate((element: HTMLElement) =>
    element.style.setProperty("outline", "none", "important"),
  );
  const plain = await shot();
  await focused(page).evaluate((element: HTMLElement) => element.style.removeProperty("outline"));
  // A política da página recusa `data:`. A conta roda em uma página vazia, fora do aplicativo.
  const changed = await ruler.evaluate(
    async (images) => {
      const [first = [], second = []] = await Promise.all(
        images.map(async (image) => {
          const blob = await (await fetch(`data:image/png;base64,${image}`)).blob();
          const bitmap = await createImageBitmap(blob);
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
          canvas?.drawImage(bitmap, 0, 0);
          const pixels = canvas?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [];
          const light: number[] = [];
          for (let start = 0; start < pixels.length; start += 4) {
            const [red = 0, green = 0, blue = 0] = [0, 1, 2].map((part) => {
              const value = (pixels[start + part] ?? 0) / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            light.push(0.2126 * red + 0.7152 * green + 0.0722 * blue);
          }
          return light;
        }),
      );
      return first.filter((one, index) => {
        const other = second[index] ?? 0;
        return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05) >= 3;
      }).length;
    },
    [ringed, plain],
  );
  return Math.round((changed / (2 * (box.width + box.height))) * 100) / 100;
}

async function steps(page: Page, count: number, key = "Tab") {
  const controls: string[] = [];
  while (controls.length < count) controls.push(await step(page, key));
  return controls;
}

/** A escolha do idioma vem antes dos campos na entrada e na tela fechada, e no começo de Conta. */
const tongues = ['button "Português"', 'button "English"', 'button "Español"'];

/** Anda até o controle, com todas as conferências de cada parada. */
async function reach(page: Page, control: string) {
  const passed: string[] = [];
  while (passed.at(-1) !== control) {
    expect(passed.length, `${control} depois de ${passed.join(", ")}`).toBeLessThan(12);
    passed.push(await step(page));
  }
}

test.describe("1280 px, menu", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("F00-Q1 • o foco no botão Anotar do menu se vê também na página atual", async ({
    page,
    context,
    browser,
  }) => {
    await simulate(context, [], "lia");
    const ruler = await (await browser.newContext()).newPage();
    const add = page.getByRole("navigation").getByRole("link", { name: "Anotar" });
    const rings: number[] = [];
    for (const [hash, current] of [
      ["#/conta", null],
      ["#/anotar", "page"],
      ["#/anotar/livre", "page"],
    ] as const) {
      await page.goto(`/${hash}`);
      if (current) await expect(add).toHaveAttribute("aria-current", current);
      await page.evaluate(() => document.fonts.ready);
      const reached = () => add.evaluate((element) => element === document.activeElement);
      while (!(await reached())) await page.keyboard.press("Tab");
      rings.push(await ringOf(page, ruler));
    }
    await ruler.context().close();
    // Sem a marca da página atual o contorno já rendia 3,09. Com ela não pode render menos.
    for (const ring of rings) expect(ring, rings.join(" · ")).toBeGreaterThanOrEqual(3.09);
    // A marca da página atual se vê sem o foco.
    await page.getByLabel("Sua anotação").focus();
    await expect(add).not.toHaveCSS("box-shadow", "none");
  });

  const manager = ["Hoje", "Registros", "Diário", "Lotes", "Preços"];
  for (const [who, width, menu] of [
    ["lia", 1280, ["Meus registros", "Diário"]],
    ["gestao", 1280, manager],
    // Vendas só entra no menu quando sobra largura.
    ["gestao", 1600, [...manager, "Vendas"]],
  ] as const)
    test(`F01-Q3 • em ${width} px, o contorno do foco aparece inteiro em cada caminho do menu de ${people[who].person.alias}`, async ({
      page,
      context,
      browser,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await simulate(context, [], who);
      const ruler = await (await browser.newContext()).newPage();
      const links = page.getByRole("navigation").locator("a:not(.add):visible");
      await page.goto("/#/conta");
      await expect(links.first()).toBeVisible();
      const names = await links.allInnerTexts();
      expect(names).toEqual(menu);
      const rings: string[] = [];
      /** Chega ao caminho pelo teclado e confere se o contorno aparece dos quatro lados. */
      const look = async (order: number, current: boolean) => {
        const reached = () =>
          links.nth(order).evaluate((element) => element === document.activeElement);
        while (!(await reached())) await page.keyboard.press("Tab");
        const ring = await ringOf(page, ruler);
        rings.push(`${names[order]}${current ? ", na própria tela" : ""}: ${ring}`);
        // Com 3 px de traço por dentro do link, inteiro passa de 2. Sem um dos lados compridos, não.
        expect(ring, rings.join(" · ")).toBeGreaterThanOrEqual(2);
      };
      await page.evaluate(() => document.fonts.ready);
      for (const order of names.keys()) await look(order, false);
      for (const order of names.keys()) {
        await links.nth(order).click();
        await expect(links.nth(order)).toHaveAttribute("aria-current", "page");
        await expect(page.locator("h1")).toBeFocused();
        await look(order, true);
      }
      await ruler.context().close();
    });
});

for (const [width, height] of [
  [390, 844],
  [1280, 900],
] as const) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });
    const wide = width > 1000;

    test("CA8 e M5 • o percurso inteiro só com o teclado, na ordem da leitura", async ({
      page,
      context,
    }) => {
      const farm = await simulate(context, [
        note(1, "lia", "06-07T09:20", "Terminamos de pintar a porteira da entrada."),
        note(2, "lia", "06-06T14:10", "Trocamos o trinco da porteira do curral."),
      ]);
      await page.goto("/");
      await expect(title(page, "Entrar")).toBeVisible();
      expect(await steps(page, 8)).toEqual([
        ...tongues,
        'textbox "Identificação"',
        'textbox "Senha"',
        'button "Mostrar senha"',
        'textbox "Código da gestão"',
        'button "Entrar"',
      ]);
      expect(await steps(page, 4, "Shift+Tab")).toEqual([
        'textbox "Código da gestão"',
        'button "Mostrar senha"',
        'textbox "Senha"',
        'textbox "Identificação"',
      ]);
      await page.keyboard.type("lia");
      await step(page);
      await page.keyboard.type("segredo");
      await step(page);
      await page.keyboard.press("Space");
      await expect(page.getByRole("button", { name: "Ocultar senha" })).toBeFocused();
      await expect(page.getByLabel("Senha", { exact: true })).toHaveAttribute("type", "text");
      await steps(page, 2);
      await page.keyboard.press("Enter");

      await expect(title(page, "O que vai anotar?")).toBeFocused();
      await expect(page.getByText("2 anotações")).toBeVisible();
      const me = 'link "Lia, conta"';
      const menu = ['link "Meus registros"', 'link "Diário"', 'link "Anotar"'];
      const main = [
        'link "Anotação livre Escreva com suas palavras"',
        'link "Leite Ordenha, coleta, consumo ou descarte"',
        'link "Café Colheita ou beneficiamento"',
        'link "Gado Entrada, saída ou pesagem"',
        'link "Gasto Compra, serviço ou conta"',
        'link "Dia sem movimento Atividade que parou no dia"',
        'link "Ver o tempo"',
        'link "Abrir diário"',
      ];
      const tabs = ['link "Anotar"', 'link "Meus registros"', 'link "Diário"'];
      expect(await steps(page, 1, "Shift+Tab")).toEqual([me]);
      if (wide) {
        expect(await steps(page, 3, "Shift+Tab")).toEqual(menu.toReversed());
        await steps(page, 3);
      }
      const path = wide ? main : [...main, ...tabs];
      expect(await steps(page, path.length)).toEqual(path);
      await steps(page, path.length - 1, "Shift+Tab");
      await page.keyboard.press("Enter");

      await expect(title(page, "O que aconteceu?")).toBeFocused();
      expect(await step(page)).toBe('textbox "Sua anotação"');
      await page.keyboard.type(gate);
      expect(await step(page)).toBe('button "Salvar"');
      await page.keyboard.press("Space");

      await expect(title(page, "Anotação salva")).toBeFocused();
      await expect(page.getByText("Recebida no Diário")).toBeVisible();
      expect(await steps(page, 2)).toEqual(['link "Ver no Diário"', 'button "Anotar outra"']);
      await step(page, "Shift+Tab");
      await page.keyboard.press("Enter");

      await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
      await expect(page.getByRole("article").getByText(gate)).toBeVisible();
      if (wide) {
        // Lista e leitura lado a lado: a parada anterior é o último item da lista.
        expect(await steps(page, 3, "Shift+Tab")).toEqual([
          expect.stringContaining("Trocamos o trinco"),
          expect.stringContaining("Terminamos de pintar"),
          expect.stringContaining(gate),
        ]);
      } else {
        expect(await steps(page, 2, "Shift+Tab")).toEqual([me, 'link "Voltar ao Diário"']);
        await page.keyboard.press("Enter");
        await expect(page.getByRole("link", { name: gate })).toBeFocused();
      }
      expect(await step(page)).toContain("Terminamos de pintar");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
      await expect(page.getByRole("article").getByText("Terminamos de pintar")).toBeVisible();

      while ((await step(page, "Shift+Tab")) !== me);
      await page.keyboard.press("Enter");
      await expect(title(page, "Conta")).toBeFocused();
      expect(await steps(page, 6)).toEqual([
        ...tongues,
        'checkbox "Desativar animações"',
        'button "Trocar a frase do aparelho"',
        'button "Sair"',
      ]);
      await page.keyboard.press("Enter");
      await expect(title(page, "Entrar")).toBeFocused();
      expect(farm.notes).toHaveLength(3);
    });

    test("CA7 e M5 • criar a frase, salvar sem sinal, reabrir e enviar só com o teclado", async ({
      page,
      context,
    }) => {
      const farm = await simulate(context, [], null, { prepared: [] });
      await page.goto("/");
      await expect(title(page, "Entrar")).toBeVisible();
      await steps(page, 4);
      await page.keyboard.type("lia");
      await step(page);
      await page.keyboard.type("segredo");
      await page.keyboard.press("Enter");

      await expect(title(page, "Crie a frase deste aparelho")).toBeFocused();
      expect(await steps(page, 6)).toEqual([
        'button "Usar esta"',
        'button "Sortear outra"',
        'textbox "Frase do aparelho"',
        'button "Ocultar frase"',
        'button "Guardar e continuar"',
        'button "Agora não"',
      ]);
      await steps(page, 3, "Shift+Tab");
      await page.keyboard.type("curta");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("alert")).toHaveText("Use pelo menos 10 caracteres.");
      await expect(phrase(page)).toBeFocused();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(phrases.lia);
      await page.keyboard.press("Enter");
      await expect(title(page, "O que vai anotar?")).toBeFocused(slow);
      await expect(ready(page)).toBeVisible(slow);

      await farm.signal(false);
      await reach(page, 'link "Anotação livre Escreva com suas palavras"');
      await page.keyboard.press("Enter");
      await expect(title(page, "O que aconteceu?")).toBeFocused();
      await step(page);
      await page.keyboard.type(gate);
      await step(page);
      await page.keyboard.press("Enter");
      await expect(title(page, "Anotação salva")).toBeFocused();
      await expect(button(page, "Enviar agora")).toBeVisible();
      expect(await steps(page, 3)).toEqual([
        'link "Ver em Meus registros"',
        'button "Enviar agora"',
        'button "Anotar outra"',
      ]);
      await steps(page, 2, "Shift+Tab");
      await page.keyboard.press("Enter");
      await expect(title(page, "Meus registros")).toBeFocused();
      expect(await steps(page, 2)).toEqual(['link "Ver diário"', 'button "Enviar agora"']);
      await page.keyboard.press("Enter");
      await expect(page.getByText("O sistema não respondeu")).toBeVisible();
      await expect(button(page, "Enviar agora")).toBeFocused();

      await page.reload();
      await expect(title(page, "Abrir sem sinal")).toBeVisible();
      expect(await steps(page, 8)).toEqual([
        ...tongues,
        'textbox "Seu nome no aplicativo"',
        'textbox "Frase do aparelho"',
        'button "Mostrar frase"',
        'button "Abrir"',
        'button "Tentar com sinal"',
      ]);
      await steps(page, 4, "Shift+Tab");
      await page.keyboard.type("Lia");
      await step(page);
      await page.keyboard.type(phrases.lia);
      await page.keyboard.press("Enter");
      await expect(title(page, "Meus registros")).toBeFocused(slow);
      await expect(page.getByText(gate)).toBeVisible();
      expect(await step(page)).toBe('button "Enviar agora"');

      // O sinal volta, a anotação sai sozinha e o botão em foco some: o título recebe o foco.
      await farm.signal(true);
      await expect(received(page)).toBeVisible();
      await expect(button(page, "Enviar agora")).toHaveCount(0);
      await expect(title(page, "Meus registros")).toBeFocused();
      expect(await steps(page, 2)).toEqual(['link "Ver diário"', 'link "Ver no Diário"']);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
      await expect(page.getByRole("article").getByText(gate)).toBeVisible();
      expect(farm.notes).toHaveLength(1);
    });
  });
}

test.describe("celular com toque", () => {
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test("CA8 e M5 • o percurso inteiro só com toque, com a gestão no celular", async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [note(1, "lia", "06-07T09:20", "Pintamos a porteira.")]);
    await page.goto("/");
    await touch(page.getByLabel("Identificação"));
    await page.keyboard.type("gestao");
    await touch(page.getByLabel("Senha", { exact: true }));
    await page.keyboard.type("segredo");
    await page.getByRole("button", { name: "Mostrar senha" }).tap();
    await expect(page.getByLabel("Senha", { exact: true })).toHaveAttribute("type", "text");
    await touch(page.getByLabel("Código da gestão"));
    await page.keyboard.type("123456");
    await page.getByRole("button", { name: "Entrar" }).tap();
    await expect(title(page, "Hoje")).toBeVisible();
    await page.getByRole("link", { name: "Anotar", exact: true }).tap();
    await page.getByRole("link", { name: "Anotação livre" }).tap();
    await touch(field(page));
    await page.keyboard.type(gate);
    await page.getByRole("button", { name: "Salvar" }).tap();
    await page.getByRole("link", { name: "Ver no Diário" }).tap();
    await expect(page.getByRole("article").getByText(gate)).toBeVisible();
    await page.getByRole("link", { name: "Voltar ao Diário" }).tap();
    await page.getByRole("link", { name: "Pintamos a porteira." }).tap();
    await expect(page.getByRole("article").getByText("Pintamos a porteira.")).toBeVisible();
    await page.getByRole("link", { name: "Gestão, conta" }).tap();
    await page.getByLabel("Desativar animações").tap();
    await expect(page.getByLabel("Desativar animações")).toBeChecked();
    await page.getByRole("button", { name: "Sair" }).tap();
    await expect(page.getByText("Você saiu da conta.")).toBeVisible();
    expect(farm.notes).toHaveLength(2);
  });

  test("CA7 e M5 • criar a frase, salvar sem sinal, reabrir e enviar só com toque", async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], null, { prepared: [] });
    await page.goto("/");
    await touch(page.getByLabel("Identificação"));
    await page.keyboard.type("gestao");
    await touch(page.getByLabel("Senha", { exact: true }));
    await page.keyboard.type("segredo");
    await touch(page.getByLabel("Código da gestão"));
    await page.keyboard.type("123456");
    await button(page, "Entrar").tap();
    await button(page, "Sortear outra").tap();
    await button(page, "Usar esta").tap();
    const chosen = await phrase(page).inputValue();
    expect(chosen).toMatch(/^\S+( \S+){3}$/);
    await button(page, "Guardar e continuar").tap();
    await expect(title(page, "Hoje")).toBeVisible(slow);

    await farm.signal(false);
    await page.getByRole("link", { name: "Anotar", exact: true }).tap();
    await page.getByRole("link", { name: "Anotação livre" }).tap();
    await touch(field(page));
    await page.keyboard.type(gate);
    await button(page, "Salvar").tap();
    await expect(saved(page)).toBeVisible();
    await page.getByRole("link", { name: "Ver em Meus registros" }).tap();
    await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible();

    await page.reload();
    await touch(page.getByLabel("Seu nome no aplicativo"));
    await page.keyboard.type("Gestão");
    await touch(phrase(page));
    await page.keyboard.type(chosen);
    await button(page, "Mostrar frase").tap();
    await button(page, "Abrir").tap();
    await expect(page.getByText(gate)).toBeVisible(slow);
    // O aparelho tem rede, mas o sistema ainda não responde. Depois, só o toque envia.
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await button(page, "Enviar agora").tap();
    await expect(page.getByText("O sistema não respondeu")).toBeVisible();
    await expect(button(page, "Enviar agora")).toBeEnabled();
    await farm.signal(true);
    await button(page, "Enviar agora").tap();
    await expect(received(page)).toBeVisible();
    await page.getByRole("link", { name: "Ver no Diário" }).tap();
    await expect(page.getByRole("article").getByText(gate)).toBeVisible();
    expect(farm.notes).toHaveLength(1);
  });
});

test.describe("1.280 × 900 com zoom de 400%", () => {
  // A mesma largura útil e os mesmos pontos da tela. O zoom de verdade está no teste seguinte.
  test.use({ viewport: { width: 320, height: 225 }, deviceScaleFactor: 4 });

  test("M4 • o percurso inteiro cabe em uma coluna, sem rolagem lateral", async ({
    page,
    context,
  }) => {
    await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
    await simulate(context);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    await inspect(page, "zoom-400-entrar");
    await enter(page, "lia");
    await expect(page.getByText("0 anotações")).toBeVisible();
    await inspect(page, "zoom-400-anotar");
    await page.getByRole("link", { name: "Anotação livre" }).click();
    await field(page).fill(gate);
    await expect(field(page)).toBeInViewport({ ratio: 0.9 });
    await inspect(page, "zoom-400-livre");
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(title(page, "Anotação salva")).toBeInViewport();
    await inspect(page, "zoom-400-salva");
    await page.getByRole("link", { name: "Ver no Diário" }).click();
    await expect(page.getByText("Recebida no Diário")).toBeVisible();
    await inspect(page, "zoom-400-nota");
    await page.getByRole("link", { name: "Voltar ao Diário" }).click();
    await expect(page.getByRole("link", { name: gate })).toBeInViewport();
    await inspect(page, "zoom-400-diario");
    await page.getByRole("link", { name: "Lia, conta" }).click();
    await inspect(page, "zoom-400-conta");
    await page.getByRole("button", { name: "Sair" }).click();
    await expect(page.getByText("Você saiu da conta.")).toBeInViewport();
  });

  test("CA7 e M4 • a frase, a fila e a abertura sem sinal cabem em uma coluna", async ({
    page,
    context,
  }) => {
    await page.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
    const farm = await simulate(context, [], null, { prepared: [] });
    await page.goto("/");
    await enter(page, "lia");
    await expect(title(page, "Crie a frase deste aparelho")).toBeVisible();
    await inspect(page, "zoom-400-criar-frase");
    await phrase(page).fill(phrases.lia);
    await button(page, "Guardar e continuar").click();
    await expect(ready(page)).toBeVisible(slow);
    await farm.signal(false);
    await page.getByRole("link", { name: "Anotação livre" }).click();
    await field(page).fill(gate);
    await expect(field(page)).toBeInViewport({ ratio: 0.9 });
    await button(page, "Salvar").click();
    await expect(saved(page)).toBeInViewport();
    await inspect(page, "zoom-400-sem-sinal-salva");
    await page.getByRole("link", { name: "Ver em Meus registros" }).click();
    await expect(page.getByText("Falta enviar 1 anotação")).toBeInViewport();
    await inspect(page, "zoom-400-registros");
    await page.reload();
    await expect(title(page, "Abrir sem sinal")).toBeVisible();
    await inspect(page, "zoom-400-abrir");
  });
});

type ChromeSettings = {
  chrome: { settingsPrivate: { setDefaultZoom(factor: number): void } };
};

test("M4 • zoom de verdade a 400% em 1.280 px: texto, seleção, foco e lugar continuam", async ({
  baseURL,
}, info) => {
  const profile = await mkdtemp(join(tmpdir(), "zoom-"));
  const browser = await chromium.launchPersistentContext(profile, {
    ...info.project.use.launchOptions,
    args: ["--window-size=1280,900"],
    viewport: null,
    locale: "pt-BR",
    baseURL: baseURL ?? "",
  });
  try {
    await simulate(browser, [note(1, "lia", "06-07T09:20", "Pintamos a porteira.")], "lia");
    const page = await browser.newPage();
    const menu = await browser.newPage();
    await menu.goto("chrome://settings/appearance");
    const zoom = async (factor: number) => {
      await menu.evaluate(
        (to) => (globalThis as unknown as ChromeSettings).chrome.settingsPrivate.setDefaultZoom(to),
        factor,
      );
      await page.bringToFront();
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1280 / factor);
    };
    const camera = await browser.newCDPSession(page);
    const check = async (name: string) => {
      const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
      expect(scrollWidth, `${name} sem rolagem lateral`).toBe(clientWidth);
      const { data } = await camera.send("Page.captureScreenshot", { format: "png" });
      await writeFile(info.outputPath(`zoom-real-${name}.png`), data, "base64");
    };
    const selection = () =>
      field(page).evaluate((element: HTMLTextAreaElement) => [
        element.value.slice(element.selectionStart, element.selectionEnd),
        element === document.activeElement,
      ]);

    await page.goto("/#/anotar/livre");
    await field(page).fill(gate);
    await field(page).evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(2, 21));
    await check("100-livre");
    await zoom(4);
    expect(await selection()).toEqual(["porteira do pasto 3", true]);
    await expect(field(page)).toBeInViewport({ ratio: 1 });
    await check("400-livre");
    await zoom(1);
    expect(await selection()).toEqual(["porteira do pasto 3", true]);
    await zoom(4);
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(title(page, "Anotação salva")).toBeInViewport();
    await check("400-salva");
    await page.getByRole("link", { name: "Ver no Diário" }).click();
    await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeInViewport();
    await page.getByRole("article").getByText(gate).scrollIntoViewIfNeeded();
    await check("400-nota");
    await page.getByRole("link", { name: "Voltar ao Diário" }).click();
    await expect(page.getByRole("link", { name: gate })).toBeFocused();
    await expect(page.getByRole("link", { name: gate })).toBeInViewport();
    await check("400-diario");
  } finally {
    await browser.close();
    await rm(profile, { recursive: true });
  }
});

/** Tudo o que se mexe na tela, com a duração. */
const moving = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("*")].flatMap((element) => {
      const { animationName, animationDuration, transitionDuration } = getComputedStyle(element);
      const animated =
        animationName === "none" ? [] : [`${element.className} ${animationDuration}`];
      return transitionDuration === "0s" ? animated : [...animated, `troca ${transitionDuration}`];
    }),
  );

async function save(page: Page) {
  await page.goto("/#/anotar/livre");
  await field(page).fill(gate);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(title(page, "Anotação salva")).toBeVisible();
}

test("M5 • a confirmação dura 150 ms, e o controle na Conta desliga todo movimento", async ({
  page,
  context,
}) => {
  await simulate(context, [], "lia");
  await save(page);
  expect(await moving(page)).toEqual(["notice saved 0.15s"]);
  await page.goto("/#/conta");
  await page.getByLabel("Desativar animações").check();
  await save(page);
  expect(await moving(page)).toEqual([]);
  await page.goto("/#/conta");
  await page.reload();
  await expect(page.getByLabel("Desativar animações")).toBeChecked();
  await save(page);
  expect(await moving(page)).toEqual([]);
});

test.describe("aparelho com menos movimento", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("M5 • nada se mexe", async ({ page, context }) => {
    await simulate(context, [], "lia");
    await save(page);
    expect(await moving(page)).toEqual([]);
  });
});

test("M5 • cada tela tem título, idioma e regiões com nome para o leitor de tela", async ({
  page,
  context,
}) => {
  await simulate(context, [note(1, "lia", "06-08T16:35", gate)], "gestao");
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  const screens = [
    ["#/hoje", "Hoje"],
    ["#/anotar", "O que vai anotar?"],
    ["#/anotar/livre", "O que aconteceu?"],
    ["#/diario", "Diário"],
    ["#/conta", "Conta"],
  ] as const;
  for (const [hash, name] of screens) {
    await page.evaluate((to) => location.assign(to), hash);
    await expect(title(page, name)).toHaveCount(1);
    await expect(page).toHaveTitle(`${name} · Fazenda Diária`);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveCount(1);
    if (hash !== "#/anotar/livre")
      await expect(page.getByRole("navigation", { name: "Principal" })).toHaveCount(1);
  }
});
