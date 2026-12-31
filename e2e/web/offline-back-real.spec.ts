import { expect } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { itemsOf, test } from "./device.js";
import { hides, ready, saved, slow, write } from "./screen.js";
import { countOf, open } from "./server.js";

// O botão Voltar de verdade, com a API e o banco de verdade e num navegador que pode guardar a
// página. É parte do item 9 de "Como vou conferir na F01", em seguranca/F01-decisao-fila.md. O
// Playwright desliga essa guarda por padrão, e a opção vale para o arquivo inteiro.
test.describe.configure({ timeout: 120_000 });
test.use({
  actionTimeout: 20_000,
  launchOptions: {
    executablePath: "/usr/bin/chromium",
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  },
});

test("CA6 e F01-B9 • Lia sai da página com 2 de 6 recibos no caminho e volta: nada novo sai com ela fora, e as 6 chegam 1 vez", async ({
  page,
  context,
}) => {
  const { origin } = settings("e2e");
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const before = await countOf("lia");
  await context.setOffline(true);
  for (let order = 1; order <= 6; order += 1) {
    await write(page, `Segredo de Lia ${order}`);
    await expect(saved(page)).toBeVisible();
  }
  const keys: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route("**/api/notes", async (route) => {
    keys.push(route.request().headers()["idempotency-key"] ?? "");
    const holds = keys.length <= 2;
    const response = await route.fetch();
    if (holds) await released;
    // A página que fez o pedido pode não existir mais.
    await route.fulfill({ response }).catch(() => {});
  });
  await context.setOffline(false);
  await expect.poll(async () => (await countOf("lia")).notes - before.notes, slow).toBe(2);
  // Guardada ou não, a página que fica no lugar dela não mostra nada de Lia.
  await page.evaluate(() =>
    addEventListener("pagehide", ({ persisted }) =>
      sessionStorage.setItem("guardada", String(persisted)),
    ),
  );
  await page.goto(`${origin}/outra-pagina.txt`);
  const kept = await page.evaluate(() => sessionStorage.getItem("guardada"));
  test.info().annotations.push({ type: "página guardada para o Voltar", description: `${kept}` });
  await hides(page, ["Segredo de Lia"]);
  release();
  await page.waitForTimeout(1500);
  expect(keys).toHaveLength(2);
  expect((await itemsOf(page)).map(({ status }) => status).sort()).toEqual([
    ...Array(2).fill("unconfirmed"),
    ...Array(4).fill("waiting"),
  ]);

  await page.goBack();
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(keys).toHaveLength(8);
  expect(new Set(keys).size).toBe(6);
  expect(await countOf("lia")).toEqual({
    notes: before.notes + 6,
    receipts: before.receipts + 6,
  });
});
