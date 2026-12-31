import { type Page, test } from "@playwright/test";
import { inspect } from "./inspect.js";

// Matriz de tamanhos das telas da F02 em diante (F00, M4). A da F01 está em screens.spec.ts.

/** Largura, altura e letra. As duas últimas são letra a 200% e a janela de 1.280 px com zoom de 400%. */
const sizes = [
  [320, 568, 16, ""],
  [390, 844, 16, ""],
  [768, 1024, 16, ""],
  [1024, 768, 16, ""],
  [1280, 900, 16, ""],
  [1440, 900, 16, ""],
  [320, 568, 32, "letra-200-"],
  [320, 225, 16, "zoom-400-"],
] as const;

/**
 * Repete `tests` em cada tamanho. `check` confere a tela parada e guarda a imagem na pasta do teste.
 * O nome da imagem leva a fatia: “F02-resultado-390.png”.
 */
export function matrix(slice: string, tests: (check: Check, size: Size) => void) {
  for (const [width, height, letter, prefix] of sizes) {
    const special = { "": "", "letra-200-": ", letra a 200%", "zoom-400-": ", zoom de 400%" };
    test.describe(`${slice} em ${width} × ${height}${special[prefix]}`, () => {
      // No toque, a tela chama o aparelho de celular ou tablet, como na mão da pessoa.
      test.use({ viewport: { width, height }, hasTouch: width < 1280 && prefix !== "zoom-400-" });
      if (letter > 16)
        test.beforeEach(async ({ page }) => {
          const browser = await page.context().newCDPSession(page);
          const fontSizes = { standard: letter, fixed: 13 };
          await browser.send("Page.setFontSizes", { fontSizes });
        });
      tests((page, name) => inspect(page, `${prefix}${slice}-${name}`), { width, height, letter });
    });
  }
}
export type Check = (page: Page, name: string) => Promise<void>;
export type Size = { width: number; height: number; letter: number };
