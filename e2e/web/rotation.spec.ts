import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { phrases, put, sealFor, vaultOf } from "./device.js";
import { note, noteId, people, simulate } from "./farm.js";
import { allGeneral, spent } from "./farm-finance.js";
import { lots } from "./farm-lots.js";
import { now, offerA, offerB, many as offers, reference } from "./farm-quotes.js";
import { inspect } from "./inspect.js";
import { slow } from "./screen.js";

// Girar, abrir o teclado e ampliar com a API simulada: texto, cursor, foco e posição continuam.
test.describe.configure({ timeout: 60_000 });

type Size = { width: number; height: number };
const turned = ({ width, height }: Size): Size => ({ width: height, height: width });
const phone = { width: 390, height: 844 };
const tablet = { width: 768, height: 1024 };
const computer = { width: 1280, height: 900 };
const upright = [{ width: 320, height: 568 }, phone, tablet];

const words =
  "Conferimos a cerca do pasto 3, trocamos o trinco da porteira e deixamos o gado no pasto de cima até a chuva passar.";
/** 20 notas com resumos de alturas diferentes. A de número 12 é comprida, com linhas em branco. */
const long = Array.from(
  { length: 60 },
  (_, index) => `Trecho ${index + 1}. ${index % 4 ? words : "\n"}`,
).join("\n");
const many = Array.from({ length: 20 }, (_, index) => {
  const day = String(20 - Math.floor(index / 5)).padStart(2, "0");
  const text = index === 11 ? long : `Volta ${index + 1}. ${`${words} `.repeat(1 + (index % 3))}`;
  return note(index + 1, "lia", `06-${day}T${18 - (index % 5)}:00`, text);
});

const heading = (page: Page) => page.getByRole("heading", { name: "Anotação livre" });
const whole = (page: Page) => page.locator(".whole");

async function openList(page: Page, size: Size) {
  await page.setViewportSize(size);
  await page.goto("/#/diario");
  await expect(page.getByRole("listitem")).toHaveCount(20);
}

/** Rola com a roda do mouse sobre um ponto e espera a tela parar. */
async function wheel(page: Page, x: number, amount: number) {
  await page.mouse.move(x, 300);
  await page.mouse.wheel(0, amount);
  await still(page);
}

/** Espera a posição ficar igual por alguns quadros. */
const still = (page: Page) =>
  page.evaluate(async () => {
    const position = () => `${scrollY} ${document.querySelector(".history")?.scrollTop}`;
    let last = "";
    for (let same = 0; same < 5; ) {
      await new Promise(requestAnimationFrame);
      same = position() === last ? same + 1 : 0;
      last = position();
    }
  });

/** O que está no alto da lista ou da leitura, logo abaixo da barra, e a que distância. */
const atTop = (page: Page, what: "item" | "excerpt") =>
  page.evaluate((what) => {
    const list = document.querySelector(".history, .records, .lots") as HTMLElement;
    const inner = what === "item" && getComputedStyle(list).overflowY === "auto";
    const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const edge = inner ? list.getBoundingClientRect().top : Math.max(0, bar);
    if (what === "item") {
      const item = [...list.querySelectorAll("li a, .records li")].find(
        (item) => item.getBoundingClientRect().bottom > edge + 1,
      );
      const name = item?.querySelector(".literal")?.textContent?.slice(0, 9).trim();
      return { name, distance: Math.round((item?.getBoundingClientRect().top ?? 0) - edge) };
    }
    const left = document.querySelector(".whole")?.getBoundingClientRect().left ?? 0;
    const caret = document.caretPositionFromPoint(left + 2, edge + 3);
    const before = caret?.offsetNode.textContent?.slice(0, caret.offset + 9) ?? "";
    return {
      name: [...before.matchAll(/Trecho \d+/g)].at(-1)?.[0],
      distance: Math.round((caret?.getClientRect()?.top ?? 0) - edge),
    };
  }, what);

/** O elemento inteiro está dentro da tela e nada passa por cima dele. */
const isClear = (locator: Locator) =>
  locator.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const points = [
      [left + 8, top + 8],
      [right - 8, top + 8],
      [left + 8, bottom - 8],
      [right - 8, bottom - 8],
    ] as const;
    return (
      top >= 0 &&
      bottom <= innerHeight &&
      points.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
    );
  });

for (const size of upright) {
  const name = `${size.width} × ${size.height}`;

  test(`CA8 e M4 • girar mantém no alto o mesmo item da lista, ${name}`, async ({
    page,
    context,
  }) => {
    await simulate(context, many, "lia");
    await openList(page, size);
    await wheel(page, 150, 1100);
    const before = await atTop(page, "item");
    expect(before.name).toMatch(/Volta ([5-9]|1\d)/);
    for (let round = 0; round < 2; round += 1) {
      await page.setViewportSize(turned(size));
      await still(page);
      expect((await atTop(page, "item")).name).toBe(before.name);
      await page.setViewportSize(size);
      await still(page);
      expect(await atTop(page, "item")).toEqual(before);
    }
  });

  test(`CA7 e M4 • girar mantém no alto o mesmo item de Meus registros, ${name}`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "lia", { prepared: ["lia"] });
    await page.setViewportSize(size);
    await page.goto("/#/registros");
    await expect(page.getByText("Nada esperando envio")).toBeVisible(slow);
    await farm.signal(false);
    const vault = await vaultOf("lia", people.lia, farm.device);
    for (const [index, { text, occurredAt }] of many.entries())
      if (text !== long)
        await put(
          page,
          "items",
          await sealFor(vault, phrases.lia, noteId(index), { text, occurredAt }),
        );
    await page.evaluate(() => new BroadcastChannel("fazenda-diaria:fila").postMessage(null));
    await expect(page.getByText("Falta enviar 19 anotações")).toBeVisible();
    await wheel(page, 150, 2200);
    const before = await atTop(page, "item");
    expect(before.name).toMatch(/Volta ([4-9]|1\d)/);
    for (let round = 0; round < 2; round += 1) {
      await page.setViewportSize(turned(size));
      await still(page);
      expect((await atTop(page, "item")).name).toBe(before.name);
      await page.setViewportSize(size);
      await still(page);
      expect(await atTop(page, "item")).toEqual(before);
    }
  });

  test(`CA8 e M4 • girar mantém no alto o mesmo trecho da anotação, ${name}`, async ({
    page,
    context,
  }) => {
    await simulate(context, many, "lia");
    await page.setViewportSize(size);
    await page.goto(`/#/diario/${noteId(12)}`);
    await expect(whole(page)).toBeVisible();
    await wheel(page, size.width - 60, 1700);
    const before = await atTop(page, "excerpt");
    expect(before.name).toMatch(/Trecho [1-3]\d/);
    for (let round = 0; round < 2; round += 1) {
      await page.setViewportSize(turned(size));
      await still(page);
      expect((await atTop(page, "excerpt")).name).toBe(before.name);
      await page.setViewportSize(size);
      await still(page);
      expect(await atTop(page, "excerpt")).toEqual(before);
    }
  });

  test(`CA8 e M4 • girar durante a escrita mantém texto, seleção, foco e campo à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await simulate(context, [], "lia");
    await page.setViewportSize(size);
    await page.goto("/#/anotar/livre");
    const field = page.getByLabel("Sua anotação");
    await field.fill(`${words}\nOrçamento de R$ 80 para a porteira.`);
    await field.evaluate((area: HTMLTextAreaElement) => {
      const start = area.value.indexOf("R$ 80");
      area.setSelectionRange(start, start + 5);
    });
    for (const now of [turned(size), size, turned(size)]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(field).toBeFocused();
      expect(await isClear(field)).toBe(true);
    }
    await page.keyboard.type("R$ 95");
    await expect(field).toHaveValue(`${words}\nOrçamento de R$ 95 para a porteira.`);
  });

  test(`M4 • com o teclado aberto, o campo em uso não fica embaixo dele, ${name}`, async ({
    page,
    context,
  }) => {
    // O navegador do computador não abre teclado na tela. A janela baixa faz o papel dele.
    const typing = { width: size.width, height: Math.round(size.height * 0.55) };
    const farm = await simulate(context);
    await page.setViewportSize(size);
    await page.goto("/");
    for (const label of ["Identificação", "Senha", "Código da gestão"]) {
      const field = page.getByLabel(label, { exact: true });
      await field.click();
      await page.setViewportSize(typing);
      await still(page);
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport({ ratio: 1 });
      await page.setViewportSize(size);
    }
    farm.who = "lia";
    await page.goto("/#/anotar/livre");
    await page.reload();
    const field = page.getByLabel("Sua anotação");
    await field.click();
    await page.setViewportSize(typing);
    await still(page);
    await expect(field).toBeFocused();
    expect(await isClear(field)).toBe(true);
  });
}

test.describe("em aparelho de toque", () => {
  // Nele, o próprio navegador volta ao começo da página quando a tela gira.
  test.use({ isMobile: true, hasTouch: true });

  for (const size of [{ width: 320, height: 640 }, phone, tablet])
    test(`F04-CA6 • girar mantém à vista o 7º de 14 lotes, ${size.width} × ${size.height}`, async ({
      page,
      context,
    }) => {
      const farm = await simulate(context, [], "gestao");
      farm.lots.items.length = 0;
      // Com e sem saldo, para os lotes não terem todos o mesmo texto.
      for (let order = 14; order > 0; order -= 1)
        farm.lots.add({
          label: `Lote ${String(order).padStart(2, "0")}`,
          definition: { product: "milk", unit: "litre" },
          ...(order % 3 && { opening: { day: "2026-06-01", quantity: "40", unit: "litre" } }),
        });
      await page.setViewportSize(size);
      await page.goto("/#/lotes");
      await expect(page.getByRole("listitem")).toHaveCount(14);
      const seventh = page.getByRole("listitem").filter({ hasText: "Lote 07" });
      // O alto da tela corta o 7º lote no vão de cima, na figura, no meio, no fim e no vão de baixo.
      for (const part of [0.02, 0.25, 0.5, 0.75, 0.95]) {
        const missing = await seventh.evaluate((item, part) => {
          const { top, height } = item.getBoundingClientRect();
          const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
          return top + height * part - Math.max(0, bar);
        }, part);
        await wheel(page, 150, missing);
        const before = await atTop(page, "item");
        expect(before.name).toBe("Lote 07");
        for (let round = 0; round < 2; round += 1) {
          await page.setViewportSize(turned(size));
          await still(page);
          await expect(seventh).toBeInViewport();
          // No tablet deitado a página acaba antes de o 7º chegar ao alto.
          const top = size === tablet ? "Lote 06" : "Lote 07";
          expect((await atTop(page, "item")).name).toBe(top);
          await page.setViewportSize(size);
          await still(page);
          expect(await atTop(page, "item")).toEqual(before);
        }
      }
    });

  /** A que distância do alto da coluna, embaixo da barra, está o alto do elemento. */
  const fromTop = (locator: Locator) =>
    locator.evaluate((element) => {
      const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      return Math.round(element.getBoundingClientRect().top - Math.max(0, bar));
    });

  /** A ficha de um lote com 7 linhas de histórico, em pé. */
  async function openLot(page: Page, context: BrowserContext, size: Size) {
    const farm = await simulate(context, [], "gestao");
    const lot = farm.lots.items.find(({ id }) => id === lots.bags);
    if (!lot) throw new Error("Falta o lote de sacas.");
    for (let order = 1; order <= 6; order += 1)
      farm.lots.pour(lot, [
        {
          originId: `00000000-0000-4000-a000-${String(order).padStart(12, "0")}`,
          day: "2026-06-08",
          kind: "loss",
          reason: "mismatch",
          quantity: "2",
          direction: "out",
        },
      ]);
    await page.setViewportSize(size);
    await page.goto(`/#/lotes/${lots.bags}`);
    await expect(page.locator(".lot-history li")).toHaveCount(7);
    return page.getByRole("link", { name: "Registrar movimento" });
  }

  for (const size of [{ width: 320, height: 640 }, phone, tablet]) {
    const name = `${size.width} × ${size.height}`;

    test(`F10-CA6 • girar mantém o lugar na ficha com um vão no alto da tela, ${name}`, async ({
      page,
      context,
    }) => {
      const move = await openLot(page, context, size);
      const details = page.getByRole("heading", { name: "Dados do lote" });
      // O alto da tela passa pela borda de cima do botão e pelo vão embaixo dele. Ali não há texto.
      for (const past of [3, 60]) {
        await wheel(page, 150, (await fromTop(move)) + past);
        expect(await fromTop(move)).toBe(-past);
        for (let round = 0; round < 2; round += 1) {
          await page.setViewportSize(turned(size));
          await still(page);
          await expect(details).toBeInViewport();
          expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
          await page.setViewportSize(size);
          await still(page);
          expect(Math.abs((await fromTop(move)) + past)).toBeLessThanOrEqual(1);
        }
      }
    });

    // O aparelho pode mudar a largura antes da altura. Só na segunda etapa a barra volta a ser fixa.
    test(`F10-CA6 • girar em duas etapas mantém o lugar na ficha, ${name}`, async ({
      page,
      context,
    }) => {
      const move = await openLot(page, context, size);
      await wheel(page, 150, (await fromTop(move)) + 60);
      for (let round = 0; round < 2; round += 1) {
        await page.setViewportSize(turned(size));
        await still(page);
        await page.setViewportSize({ width: size.width, height: size.width });
        await still(page);
        await page.setViewportSize(size);
        await still(page);
        expect(Math.abs((await fromTop(move)) + 60)).toBeLessThanOrEqual(1);
      }
    });

    for (const [ca, hash, screen] of [
      ["F11-CA7", "#/gastos", "Gastos"],
      ["F16-CA7", "#/precos", "Preços e ofertas"],
    ] as const)
      test(`${ca} • girar e voltar deixa o foco em Filtros depois da busca, ${name}`, async ({
        page,
        context,
      }) => {
        const farm = await simulate(context, [], "gestao");
        farm.quotes.keep(...offers);
        await page.setViewportSize(size);
        await page.goto(`/${hash}`);
        await expect(page.getByRole("heading", { level: 1, name: screen })).toBeVisible();
        const toggle = page.getByRole("button", { name: "Filtros", exact: true });
        await toggle.tap();
        await page.getByLabel("De", { exact: true }).fill("2026-06-01");
        await page.getByRole("button", { name: "Buscar", exact: true }).tap();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(toggle).toBeFocused();
        // No alto da página e com ela um pouco rolada, com o botão ainda à vista.
        for (const amount of [0, 40]) {
          await wheel(page, 150, amount);
          const before = await fromTop(toggle);
          for (let round = 0; round < 2; round += 1) {
            await page.setViewportSize(turned(size));
            await still(page);
            await page.setViewportSize(size);
            await still(page);
            await expect(toggle).toBeFocused();
            await expect(toggle).toHaveAttribute("aria-expanded", "false");
            expect(Math.abs((await fromTop(toggle)) - before)).toBeLessThanOrEqual(1);
          }
        }
      });

    test(`F16-CA7 • girar mantém o lugar com um campo preenchido no alto da tela, ${name}`, async ({
      page,
      context,
    }) => {
      await simulate(context, [], "gestao");
      await page.setViewportSize(size);
      await page.goto("/#/precos/oferta");
      const buyer = page.getByLabel("Comprador", { exact: true });
      await buyer.fill("Cafeeira Irmãos Bragança do Norte");
      await page.getByRole("heading", { level: 1 }).tap();
      await expect(buyer).not.toBeFocused();
      await wheel(page, 150, (await fromTop(buyer)) + 20);
      expect(await fromTop(buyer)).toBe(-20);
      for (let round = 0; round < 2; round += 1) {
        await page.setViewportSize(turned(size));
        await still(page);
        expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
        await page.setViewportSize(size);
        await still(page);
        expect(Math.abs((await fromTop(buyer)) + 20)).toBeLessThanOrEqual(1);
        await expect(buyer).toHaveValue("Cafeeira Irmãos Bragança do Norte");
      }
    });
  }

  // Em 768 × 1024, Anotar cabe inteira. Deitado, o tablet rola.
  for (const size of [{ width: 320, height: 640 }, phone, turned(tablet)])
    test(`F01-CA7 • girar mantém o lugar em Anotar, ${size.width} × ${size.height}`, async ({
      page,
      context,
    }) => {
      await simulate(context, [], "lia");
      await page.setViewportSize(size);
      await page.goto("/#/anotar");
      const title = page.getByRole("heading", { level: 1, name: "O que vai anotar?" });
      await expect(title).toBeVisible();
      await still(page);
      await wheel(page, 150, 120);
      const [before, scrolled] = [await fromTop(title), await page.evaluate(() => scrollY)];
      expect(scrolled).toBeGreaterThan(60);
      for (let round = 0; round < 2; round += 1) {
        await page.setViewportSize(turned(size));
        await still(page);
        await page.setViewportSize(size);
        await still(page);
        expect(Math.abs((await fromTop(title)) - before)).toBeLessThanOrEqual(1);
      }
    });

  /** Quanto a página ainda tem para rolar, do começo ao fim. */
  const travel = (page: Page) =>
    page.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
    );
  /** Muda o tamanho uma etapa de cada vez, como o aparelho que gira devagar. */
  async function steps(page: Page, ...sizes: Size[]) {
    for (const size of sizes) {
      await page.setViewportSize(size);
      await still(page);
    }
  }
  const flat = turned(tablet);
  const square = { width: 1024, height: 1024 };

  /** Anotar com o tablet deitado e 120 pontos rolados, sem foco. */
  async function openChoices(page: Page, context: BrowserContext) {
    await simulate(context, [], "lia");
    await page.setViewportSize(flat);
    await page.goto("/#/anotar");
    const title = page.getByRole("heading", { level: 1, name: "O que vai anotar?" });
    await expect(title).toBeVisible();
    await still(page);
    await wheel(page, 150, 120);
    expect(await page.evaluate(() => scrollY)).toBe(120);
    return title;
  }

  // Em 1024 × 1024, Anotar cabe inteira e a rolagem vai a zero sem ninguém rolar.
  for (const [order, going] of [
    ["na volta", [tablet]],
    ["na ida e na volta", [square, tablet]],
  ] as const)
    test(`F01-Q6 • girar em duas etapas mantém o lugar quando Anotar cabe inteira ${order}`, async ({
      page,
      context,
    }) => {
      const title = await openChoices(page, context);
      const before = await fromTop(title);
      for (let round = 0; round < 2; round += 1) {
        await steps(page, ...going, square);
        expect(await travel(page)).toBe(0);
        await steps(page, flat);
        expect(Math.abs((await fromTop(title)) - before)).toBeLessThanOrEqual(1);
      }
    });

  // Com o celular deitado, a barra de cima rola com a página. A volta não pode parar antes, com ela à
  // vista. Em pé, a anotação livre cabe inteira e Anotar rola.
  // Conta é curta: só no celular menor sobra página para rolar os 90 pontos.
  for (const [id, size, hash, name] of [
    ["F01-Q6", phone, "#/anotar", "O que vai anotar?"],
    ["F01-Q6", phone, "#/anotar/livre", "O que aconteceu?"],
    ["F01-PO1", { width: 320, height: 568 }, "#/conta", "Conta"],
  ] as const)
    for (const amount of [40, 90])
      test(`${id} • girar e voltar com o celular deitado devolve a rolagem de ${amount} pontos em “${name}”`, async ({
        page,
        context,
      }) => {
        await simulate(context, [], "lia");
        await page.setViewportSize(turned(size));
        await page.goto(`/${hash}`);
        const title = page.getByRole("heading", { level: 1, name });
        await title.tap();
        await wheel(page, 150, amount);
        const scrolled = () => page.evaluate(() => Math.round(scrollY));
        expect(await scrolled()).toBe(amount);
        const wide = { width: size.height, height: size.height };
        const low = { width: size.width, height: size.width };
        // De uma vez, com a largura antes e com a altura antes.
        for (const path of [[size], [wide, size, low], [low, size, wide]]) {
          await steps(page, ...path, turned(size));
          expect(Math.abs((await scrolled()) - amount)).toBeLessThanOrEqual(1);
        }
      });

  test("F01-Q6 • quem rolou até o começo no meio do giro continua no começo", async ({
    page,
    context,
  }) => {
    await openChoices(page, context);
    await steps(page, tablet);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await wheel(page, 150, -500);
    await steps(page, square, flat);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    // Só a altura muda, como no teclado que abre e fecha.
    await steps(page, { ...flat, height: 420 }, flat);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("F01-Q6 • o teclado que abre depois do giro não esconde o campo em uso, e a volta devolve o lugar", async ({
    page,
    context,
  }) => {
    await simulate(context, [], "lia");
    await page.setViewportSize(turned(phone));
    await page.goto("/#/anotar/gasto");
    const field = page.getByRole("textbox", { name: "O que foi?" });
    await field.tap();
    // Deitado, o campo sai por cima. Em pé, a página cabe inteira e ele reaparece, ainda com o foco.
    await wheel(page, 150, 2000);
    await expect(field).not.toBeInViewport();
    const scrolled = await page.evaluate(() => scrollY);
    await steps(page, phone);
    expect(await travel(page)).toBe(0);
    await field.tap();
    // Um teclado baixo e um alto, que também solta a barra de cima.
    for (const height of [520, 464]) {
      await steps(page, { ...phone, height });
      await expect(field).toBeFocused();
      expect(await fromTop(field)).toBeGreaterThanOrEqual(0);
      await expect(field).toBeInViewport({ ratio: 1 });
      await steps(page, phone);
    }
    await steps(page, { width: 390, height: 390 }, turned(phone));
    await expect(field).toBeFocused();
    expect(Math.abs((await page.evaluate(() => scrollY)) - scrolled)).toBeLessThanOrEqual(1);
  });

  test("F01-Q6 • abrir e fechar o teclado num campo fora da lista não move a página", async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "gestao");
    farm.quotes.keep(...offers);
    await page.setViewportSize(flat);
    await page.goto("/#/precos");
    // Com o tablet deitado, os filtros ficam ao lado da lista, que é quem guarda o lugar.
    const buyer = page.getByLabel("Comprador", { exact: true });
    await expect(buyer).toBeVisible();
    await wheel(page, 900, 60);
    await buyer.tap();
    await still(page);
    const scrolled = await page.evaluate(() => scrollY);
    expect(scrolled).toBeGreaterThan(0);
    // O teclado baixo deixa a barra de cima fixa. O alto a solta.
    for (const height of [520, 422]) {
      await steps(page, { ...flat, height });
      await expect(buyer).toBeFocused();
      await steps(page, flat);
      expect(Math.abs((await page.evaluate(() => scrollY)) - scrolled)).toBeLessThanOrEqual(1);
    }
  });

  test("F10-B2 • girar não devolve o foco que a pessoa tirou do campo", async ({
    page,
    context,
  }) => {
    await simulate(context, [], "gestao");
    await page.setViewportSize(phone);
    await page.goto("/#/precos/oferta");
    const buyer = page.getByLabel("Comprador", { exact: true });
    await buyer.fill("Cafeeira");
    // Tocar fora do campo fecha o teclado. Se o foco voltasse sozinho, ele abriria de novo.
    await page.getByText("Proposta de um comprador.").tap();
    await expect(buyer).not.toBeFocused();
    for (const size of [turned(phone), phone]) {
      await steps(page, size);
      await expect(page.locator("body")).toBeFocused();
    }
  });

  test("F10-B2 • girar e voltar mantém a página com Filtros em foco e já saindo pelo alto", async ({
    page,
    context,
  }) => {
    await page.clock.install({ time: new Date(now) });
    const farm = await simulate(context, [], "gestao");
    // Com um gasto no mês, a página rola nas duas posições.
    const kept = { operation: spent(), state: "reviewed" } as const;
    farm.finance.plan(farm.entries.add(people.lia.person, "06-07T08:00", kept), allGeneral());
    await page.setViewportSize(tablet);
    await page.goto("/#/gastos");
    const toggle = page.getByRole("button", { name: "Filtros", exact: true });
    // Abre e fecha. O foco fica no botão, que some com o tablet deitado.
    await toggle.tap();
    await toggle.tap();
    const { height } = (await toggle.boundingBox()) ?? { height: 0 };
    await wheel(page, 150, (await fromTop(toggle)) + height - 6);
    await expect(toggle).toBeFocused();
    const before = await page.evaluate(() => scrollY);
    expect(before).toBeGreaterThan(100);
    for (let round = 0; round < 2; round += 1) {
      await steps(page, flat);
      await expect(toggle).toBeHidden();
      await steps(page, tablet);
      await expect(toggle).toBeFocused();
      expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThanOrEqual(1);
    }
  });

  test("F10-B2 • girar com “Oferta A” no alto não perde a linha que a pessoa lia", async ({
    page,
    context,
  }) => {
    await page.clock.install({ time: new Date(now) });
    const farm = await simulate(context, [], "gestao");
    const [, a = "", b = ""] = farm.quotes.keep(reference, offerA, offerB);
    const narrow = { width: 320, height: 568 };
    await page.setViewportSize(narrow);
    await page.goto(`/#/lotes/${lots.bags}/simular`);
    await page.getByRole("button", { name: "Ajustar simulação", exact: true }).tap();
    await page.getByLabel("Oferta A", { exact: true }).selectOption(a);
    await page.getByLabel("Oferta B", { exact: true }).selectOption(b);
    await page.getByRole("button", { name: "Calcular", exact: true }).tap();
    const row = page
      .locator("tbody tr")
      .filter({ has: page.getByRole("rowheader", { name: "Por saca de 60 kg", exact: true }) });
    // Em pé, A e B ficam uma embaixo da outra. Deitado, viram colunas e “Oferta A” sai da linha.
    const name = row.getByText("Oferta A", { exact: true });
    await expect(name).toBeVisible();
    await wheel(page, 150, (await fromTop(name)) + 6);
    const before = await fromTop(row);
    for (let round = 0; round < 2; round += 1) {
      await steps(page, turned(narrow));
      await expect(name).toBeHidden();
      expect(await fromTop(row)).toBeGreaterThanOrEqual(-1);
      await expect(row).toBeInViewport({ ratio: 0.95 });
      await steps(page, narrow);
      expect(Math.abs((await fromTop(row)) - before)).toBeLessThanOrEqual(1);
    }
  });
});

test("M4 • anotação aberta em pé aparece escolhida na lista ao deitar o tablet", async ({
  page,
  context,
}) => {
  await simulate(context, many, "lia");
  await openList(page, tablet);
  const item = page.getByRole("link", { name: "Volta 18." });
  await item.scrollIntoViewIfNeeded();
  await still(page);
  const before = await atTop(page, "item");
  await item.click();
  await expect(heading(page)).toBeFocused();
  await expect(item).toBeHidden();

  await page.setViewportSize(turned(tablet));
  await still(page);
  await expect(item).toHaveAttribute("aria-current", "true");
  expect(await isClear(item)).toBe(true);
  await expect(heading(page)).toBeInViewport();
  await expect(whole(page)).toBeInViewport();

  await page.setViewportSize(tablet);
  await page.getByRole("link", { name: "Voltar ao Diário" }).click();
  await expect(item).toBeFocused();
  await still(page);
  expect(await atTop(page, "item")).toEqual(before);
});

test("M4 • em tela larga, a lista fica no lugar enquanto a leitura rola", async ({
  page,
  context,
}) => {
  await simulate(context, many, "lia");
  await openList(page, computer);
  await wheel(page, 200, 1300);
  const before = await atTop(page, "item");
  const item = page.getByRole("link", { name: "Trecho 1." });
  await item.click();
  await expect(whole(page)).toBeVisible();
  await wheel(page, 900, 2500);
  expect(await page.evaluate(() => scrollY)).toBe(2500);
  expect(await atTop(page, "item")).toEqual(before);
  expect(await isClear(item)).toBe(true);

  // Outra anotação começa do início e a lista continua onde estava.
  await page.getByRole("link", { name: "Volta 13." }).click();
  await expect(heading(page)).toBeFocused();
  await still(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await atTop(page, "item")).toEqual(before);
});

for (const size of [...upright, computer]) {
  const name = `${size.width} px`;

  test(`M4 • letra a 200% mantém tudo à mão, ${name}`, async ({ page, context }) => {
    await page.clock.install({ time: new Date("2026-06-21T08:00:00-03:00") });
    const farm = await simulate(context, many);
    await page.setViewportSize(size);
    const browser = await context.newCDPSession(page);
    /** Tamanho de letra escolhido nas opções do navegador. */
    const letter = async (standard: number) => {
      await browser.send("Page.setFontSizes", { fontSizes: { standard, fixed: 13 } });
      await still(page);
    };
    await letter(32);
    await page.goto("/");
    await page.getByLabel("Senha", { exact: true }).fill("porteira-3");
    await page.getByRole("button", { name: "Mostrar senha" }).click();
    await inspect(page, "letra-200-entrar");
    farm.who = "lia";
    await page.reload();
    await expect(page.getByText("20 anotações")).toBeVisible();
    await inspect(page, "letra-200-anotar");
    await letter(16);

    await page.getByRole("link", { name: "Anotação livre" }).click();
    const field = page.getByLabel("Sua anotação");
    await field.fill("Trocamos o trinco da porteira do curral.");
    await field.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(11, 17));
    await letter(32);
    await expect(field).toBeFocused();
    expect(await isClear(field)).toBe(true);
    await page.keyboard.type("cadeado");
    await expect(field).toHaveValue("Trocamos o cadeado da porteira do curral.");
    await inspect(page, "letra-200-livre");
    await letter(16);

    await openList(page, size);
    await wheel(page, 150, 1100);
    const item = await atTop(page, "item");
    await letter(32);
    expect((await atTop(page, "item")).name).toBe(item.name);
    await letter(16);
    expect(await atTop(page, "item")).toEqual(item);
    await letter(32);
    await inspect(page, "letra-200-diario");
    await letter(16);

    await page.getByRole("link", { name: "Trecho 1." }).click();
    await expect(whole(page)).toBeVisible();
    await wheel(page, size.width - 60, 1700);
    const excerpt = await atTop(page, "excerpt");
    await letter(32);
    expect((await atTop(page, "excerpt")).name).toBe(excerpt.name);
    await letter(16);
    expect(await atTop(page, "excerpt")).toEqual(excerpt);

    await page.goto(`/#/diario/${noteId(18)}`);
    await letter(32);
    await expect(page.getByText("Recebida no Diário")).toBeVisible();
    await inspect(page, "letra-200-nota");
    await page.goto("/#/conta");
    await expect(page.getByRole("button", { name: "Sair" })).toBeVisible();
    await inspect(page, "letra-200-conta");
  });
}
