import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { allWritten, asked, inEach } from "./translations.js";

/** Confere a tela parada, em português ou, com `IDIOMAS`, em cada um dos outros. */
export const inspect = (page: Page, name: string) =>
  asked.length > 0 ? inEach(page, name, (each) => look(page, each)) : look(page, name);

/** Rolagem lateral, cortes, letra, alvos e acessibilidade. Guarda a imagem. */
async function look(page: Page, name: string) {
  // Parado sobre um item, o ponteiro deixaria na imagem um realce que não é da situação.
  await page.mouse.move(0, 0);
  const found = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map(({ finished }) => finished));
    await Promise.all(
      Array.from(document.images, (image) => image.decode().catch(() => undefined)),
    );
    const visible = (element: Element) => {
      const { width, height } = element.getBoundingClientRect();
      return element.checkVisibility({ visibilityProperty: true }) && width > 1 && height > 1;
    };
    const describe = (element: Element) =>
      `${element.tagName.toLowerCase()} “${(element.textContent || element.id).trim().slice(0, 40)}”`;
    const all = [...document.body.querySelectorAll("*")].filter(
      (element) => visible(element) && !element.closest("svg, header:not(:has(img, button, .me))"),
    );
    const { clientWidth, scrollWidth } = document.documentElement;
    return {
      sideScroll: scrollWidth - clientWidth,
      outside: all
        .filter((element) => {
          const { left, right } = element.getBoundingClientRect();
          return left < -0.5 || right > clientWidth + 0.5;
        })
        .map(describe),
      cut: all
        .filter((element) => element.tagName !== "TEXTAREA" && element.tagName !== "INPUT")
        .filter(
          (element) => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0,
        )
        .map(describe),
      smallText: all
        .filter((element) =>
          [...element.childNodes].some(
            (child) => child.nodeType === 3 && child.textContent?.trim(),
          ),
        )
        .filter((element) => Number.parseFloat(getComputedStyle(element).fontSize) < 16)
        .map(describe),
      // O texto que a pessoa escreveu pode ter uma palavra que não cabe em nenhuma largura. Número
      // não: partido, ele se lê como outro. Depois do hífen, como em “sign-in”, a linha pode virar.
      brokenWords: all
        .flatMap((element) => [...element.childNodes])
        .filter((child) => child instanceof Text)
        .flatMap((text) =>
          [
            ...text.data.matchAll(
              text.parentElement?.closest(".literal")
                ? /\d[\d.,]*/g
                : /\S+?(?:(?<=\p{L}-)(?=\p{L})|(?!\S))/gu,
            ),
          ]
            .filter(({ 0: word, index }) => {
              const range = new Range();
              range.setStart(text, index);
              range.setEnd(text, index + word.length);
              return new Set([...range.getClientRects()].map(({ top }) => top)).size > 1;
            })
            .map(([word]) => word),
        ),
      // Duas informações vizinhas não se leem como uma palavra só, como em “vendaContado”.
      gluedWords: all
        .flatMap((element) => [...element.childNodes])
        .filter((child) => child instanceof Text)
        .filter((text) => text.data.trim())
        .sort((one, other) => (one.compareDocumentPosition(other) & 4 ? -1 : 1))
        .filter((text, at, texts) => {
          const after = texts[at + 1];
          if (!after || after.parentElement === text.parentElement) return false;
          if (!/[\p{L}\d]$/u.test(text.data) || !/^(?![ªº])[\p{L}\d]/u.test(after.data))
            return false;
          const [before, next] = [text, after].map((each) => {
            const range = new Range();
            range.selectNodeContents(each);
            return [...range.getClientRects()];
          });
          const end = before?.at(-1);
          const start = next?.at(0);
          if (!end || !start) return false;
          const sameLine = end.top < start.bottom && start.top < end.bottom;
          return sameLine && Math.abs(start.left - end.right) < 1;
        })
        .map((text) => describe(text.parentElement ?? document.body)),
      // A seta entre duas informações só faz sentido na linha das duas.
      looseArrows: [...document.querySelectorAll("dl > .icon")]
        .filter(visible)
        .filter((arrow) =>
          [arrow.previousElementSibling, arrow.nextElementSibling].some((beside) => {
            if (!beside) return true;
            const { top, bottom } = arrow.getBoundingClientRect();
            const box = beside.getBoundingClientRect();
            return box.top >= bottom || box.bottom <= top;
          }),
        )
        .map((arrow) => describe(arrow.parentElement ?? arrow)),
      // A classe da barra de cima traz fundo verde e posição fixa: não serve para o conteúdo.
      strayBars: [...document.querySelectorAll("main .bar")].map(describe),
      // O nome da tela não encosta no da pessoa nem no aviso de sem sinal.
      gluedNames: [...document.querySelectorAll(".bar .me, .bar .signal")]
        .filter(visible)
        .filter((beside) => {
          const name = document.querySelector(".back")?.lastChild;
          if (!name) return false;
          const range = document.createRange();
          range.selectNodeContents(name);
          const title = range.getBoundingClientRect();
          const box = beside.getBoundingClientRect();
          const sameLine = title.width > 0 && title.top < box.bottom && box.top < title.bottom;
          return sameLine && title.left < box.right + 8 && box.left < title.right + 8;
        })
        .map(describe),
      // Entre dois botões sobra espaço, para o dedo não errar e a borda de um não colar na do outro.
      // A linha inteira de uma lista também se toca, mas não tem canto redondo nem borda de botão.
      gluedButtons: all
        .filter((element) => element.matches("a.button, button"))
        .filter((element) => Number.parseFloat(getComputedStyle(element).borderRadius) > 0)
        .flatMap((element, at, buttons) => {
          const one = element.getBoundingClientRect();
          return buttons
            .slice(at + 1)
            .filter((beside) => {
              const other = beside.getBoundingClientRect();
              const across = Math.max(one.left, other.left) - Math.min(one.right, other.right);
              const down = Math.max(one.top, other.top) - Math.min(one.bottom, other.bottom);
              return across < 3.9 && down < 3.9;
            })
            .map((beside) => `${describe(element)} e ${describe(beside)}`);
        }),
      smallTargets: all
        .filter((element) => element.matches("a, button, input, select, summary, textarea"))
        .filter((element) => {
          const { width, height } = (element.closest("label") ?? element).getBoundingClientRect();
          return width < 47.9 || height < 47.9;
        })
        .map(describe),
    };
  });
  await allWritten(page, name);
  const size = page.viewportSize();
  if (!size) throw new Error("A imagem precisa de um tamanho de tela.");
  const { width, height } = size;
  // Barras fixas e a lista com rolagem própria cobrem parte do conteúdo. Para a imagem inteira e
  // para o axe medir todo contraste, a janela cresce até caber tudo. A paisagem cresce um pouco
  // junto com a janela, por isso a conta se repete.
  const whole = () =>
    page.evaluate(() => {
      const bar = document.querySelector(".bar");
      const list = document.querySelector(".history");
      const hidden = list ? list.scrollHeight - list.clientHeight : 0;
      const fixed = bar && getComputedStyle(bar).position === "sticky";
      return fixed ? document.documentElement.scrollHeight + hidden : 0;
    });
  let tall = height;
  for (let next = await whole(); next > tall; next = await whole()) {
    tall = next;
    await page.setViewportSize({ width, height: tall });
  }
  // São milhares de situações em dois idiomas: ficam as imagens do celular, do computador e da letra
  // dobrada.
  if (asked.length === 0 || width === 390 || width === 1280 || name.startsWith("letra-200-"))
    await page.screenshot({ path: test.info().outputPath(`${name}-${width}.png`), fullPage: true });
  // Sem quadros externos na página, o modo antigo dispensa a página extra do axe.
  const axe = await new AxeBuilder({ page })
    .setLegacyMode()
    .options({ resultTypes: ["violations", "incomplete"] })
    .analyze();
  if (tall > height) await page.setViewportSize(size);
  const summary = (results: typeof axe.violations) =>
    results.flatMap(({ id, nodes }) =>
      nodes.map(({ target, any }) =>
        [id, ...target, ...any.map((check) => check.message)].join(" "),
      ),
    );
  const { violations, incomplete } = axe;
  expect
    .soft(
      { ...found, violations: summary(violations), inconclusive: summary(incomplete) },
      `${name} em ${width} px`,
    )
    .toEqual({
      sideScroll: 0,
      outside: [],
      cut: [],
      smallText: [],
      brokenWords: [],
      gluedWords: [],
      looseArrows: [],
      strayBars: [],
      gluedNames: [],
      gluedButtons: [],
      smallTargets: [],
      violations: [],
      inconclusive: [],
    });
}
