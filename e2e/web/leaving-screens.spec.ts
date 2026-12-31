import { expect, test } from "@playwright/test";
import { park, simulate } from "./farm.js";
import { matrix } from "./matrix.js";
import { button, field, title } from "./screen.js";

matrix("F01", (check) => {
  test("F01-B27 • enquanto a saída espera, a tela diz “Saindo…” abaixo do campo, e solta se ela não se confirma", async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], "lia");
    await page.goto("/#/conta");
    await expect(title(page, "Conta")).toBeVisible();
    // O pedido fica no caminho: a sessão continua valendo enquanto a tela espera.
    const leaving = await park(farm, page, "**/api/session/logout");
    await button(page, "Sair").click();
    await expect(button(page, "Saindo…")).toBeVisible();
    await page.goto("/#/anotar/livre");
    const notice = page.getByRole("main").getByText("Saindo…", { exact: true });
    await expect(notice).toBeVisible();
    await expect(field(page)).not.toBeEditable();
    const [box, told] = [await field(page).boundingBox(), await notice.boundingBox()];
    if (!box || !told) throw new Error("O campo ou o aviso não está na tela.");
    // Logo abaixo: menos de uma linha de texto entre o campo e o aviso.
    expect(told.y - (box.y + box.height)).toBeGreaterThanOrEqual(0);
    expect(told.y - (box.y + box.height)).toBeLessThan(24);
    await check(page, "anotar-saindo");
    leaving.lose();
    await expect(notice).toHaveCount(0);
    await expect(field(page)).toBeEditable();
    await field(page).fill("O texto continua valendo.");
  });
});
