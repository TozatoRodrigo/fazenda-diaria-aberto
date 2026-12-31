import type { Page, Route } from "@playwright/test";
import { type Farm, reply } from "./farm.js";

// Vigia o lugar de tudo o que se toca, quadro a quadro, enquanto as respostas chegam fora de ordem.

type Move = { what: string; by: number };
declare global {
  interface Window {
    moves: Move[];
  }
}

/**
 * Do começo ao fim do teste, anota cada atalho, botão ou campo que estava à vista em um quadro e
 * apareceu em outro lugar da página no seguinte. A rolagem não conta. Outra tela recomeça a conta.
 */
export const watch = (page: Page) =>
  page.evaluate(() => {
    window.moves = [];
    let screen: Element | null = null;
    let before = new Map<unknown, DOMRect>();
    const look = () => {
      const now = new Map<unknown, DOMRect>();
      const main = document.querySelector("main");
      if (main !== screen) before = now;
      screen = main;
      for (const control of main?.querySelectorAll("a, button, input, select, summary") ?? []) {
        if (!control.checkVisibility({ visibilityProperty: true })) continue;
        const { left, top, width, height } = control.getBoundingClientRect();
        const label = (control as HTMLInputElement).labels?.[0]?.textContent;
        const what = (control.textContent || label || "").trim();
        const place = new DOMRect(left + scrollX, top + scrollY, width, height);
        let name = what;
        while (now.has(name)) name += " (outro)";
        // O mesmo nome pode ser outro elemento, e o mesmo elemento pode mudar de nome.
        const old = before.get(name) ?? before.get(control);
        const by = old && Math.max(Math.abs(place.x - old.x), Math.abs(place.y - old.y));
        if (by && by >= 1) window.moves.push({ what, by: Math.round(by) });
        now.set(name, place).set(control, place);
      }
      before = now;
      requestAnimationFrame(look);
    };
    look();
  });

/** O que se moveu desde a última vez, com a maior distância de cada um. */
export const moved = (page: Page) =>
  page.evaluate(() => {
    const most: Record<string, number> = {};
    for (const { what, by } of window.moves.splice(0)) most[what] = Math.max(most[what] ?? 0, by);
    return most;
  });

type Ending = "chega" | "503" | "se perde";
/** Segura as respostas pelo caminho do pedido. Cada uma termina como o teste disser. */
export async function control(page: Page, farm: Farm) {
  const held = new Map<string, ((ending: Ending) => void)[]>();
  const always = new Map<string, Ending>();
  const end = async (route: Route, ending: Ending) => {
    if (ending === "se perde") return route.abort();
    if (ending === "503") return reply(route, 503, { code: "UNAVAILABLE" });
    const { status, body } = farm.receive(route.request());
    return reply(route, status, body);
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.slice(5);
    const waiting = held.get(path);
    const ending = waiting
      ? await new Promise<Ending>((resolve) => waiting.push(resolve))
      : (always.get(path) ?? "chega");
    // A tela pode ter saído antes da resposta.
    await end(route, ending).catch(() => {});
  });
  return {
    hold: (...paths: string[]) => {
      for (const path of paths) held.set(path, []);
    },
    /** Solta o que está preso neste caminho. Os próximos pedidos voltam a passar direto. */
    settle(path: string, ending: Ending = "chega") {
      const waiting = held.get(path) ?? [];
      held.delete(path);
      for (const resolve of waiting) resolve(ending);
    },
    /** Todo pedido destes caminhos termina assim, até mudar de novo. */
    always(ending: Ending, ...paths: string[]) {
      for (const path of paths) always.set(path, ending);
    },
  };
}
