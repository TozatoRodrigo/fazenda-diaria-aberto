import { expect, type Page } from "@playwright/test";
import { phrases, test } from "./device.js";
import {
  change,
  choice,
  closed,
  heading,
  inside,
  kept,
  type Language,
  leaveIn,
  openWith,
  signIn,
  speaks,
  toAccount,
} from "./languages.js";
import { comeBack, slow } from "./screen.js";
import { accountOf, query } from "./server.js";

// A escolha do idioma com a API e o banco de verdade. As contas são as mesmas dos outros testes, que
// contam com elas sem nenhuma escolha: por isso cada teste começa e o arquivo termina com tudo vazio.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

const forget = () => query("UPDATE users SET language = NULL");
test.beforeEach(forget);
test.afterAll(forget);

const saved = async () =>
  Object.fromEntries(
    (
      await query<{ identifier: string; language: Language | null }>(
        "SELECT identifier, language FROM users",
      )
    ).map(({ identifier, language }) => [identifier, language]),
  );
const nobody = { lia: null, beto: null, gestao: null };

/** Os pedidos de troca, com o que a API respondeu. */
function answers(page: Page) {
  const list: [number, string][] = [];
  page.on("requestfinished", async (request) => {
    if (!request.url().endsWith("/api/session/language")) return;
    const answer = await request.response();
    list.push([answer?.status() ?? 0, (await answer?.text()) ?? ""]);
  });
  return list;
}

const enter = async (page: Page, who: "lia" | "beto") =>
  signIn(page, who, (await accountOf(who)).password);

const create = {
  "pt-BR": "Crie a frase deste aparelho",
  en: "Create the passphrase for this device",
  es: "Cree la frase de este dispositivo",
} as const;

/** Entra pela primeira vez no aparelho e cria a frase. */
async function firstTime(page: Page, who: "lia" | "beto", one: Language) {
  await enter(page, who);
  await expect(heading(page)).toHaveText(create[one], slow);
  await speaks(page, one);
  await page.locator("#phrase").fill(phrases[who]);
  await page.locator("button[type=submit]").click();
  await inside(page, who, one);
}

test("F28-CA2, CA10 e SI12 • Lia escolhe Español em Conta, e outro aparelho, com a entrada em inglês, abre em espanhol", async ({
  page,
  browser,
}) => {
  const told = answers(page);
  await page.goto("/");
  await firstTime(page, "lia", "pt-BR");
  expect(await saved()).toMatchObject(nobody);
  await toAccount(page, "pt-BR");
  await change(page, "es");
  await expect.poll(saved).toMatchObject({ ...nobody, lia: "es" });
  await expect.poll(() => told).toEqual([[200, '{"language":"es"}']]);

  const device = await browser.newContext({ locale: "en-GB" });
  const other = await device.newPage();
  const again = answers(other);
  let said = "";
  await other.goto("/");
  await expect(heading(other)).toHaveText("Sign in");
  // A senha errada não conta nada da conta: nem o idioma, nem que ela existe. A tela não lê o corpo
  // desta recusa, e por isso o teste o lê no caminho.
  await other.route(
    "**/api/session",
    async (route) => {
      const response = await route.fetch();
      said = await response.text();
      return route.fulfill({ response });
    },
    { times: 1 },
  );
  await signIn(other, "lia", "errada");
  await expect(other.locator("main [role=alert]").first()).toBeVisible();
  await speaks(other, "en");
  expect(said).toBe('{"code":"UNAUTHENTICATED"}');

  await firstTime(other, "lia", "es");
  // Beto entra no mesmo aparelho e não herda a escolha de Lia.
  await leaveIn(other, "es");
  await speaks(other, "es");
  await choice(other, "en").click();
  await firstTime(other, "beto", "en");
  await expect.poll(saved).toMatchObject({ ...nobody, lia: "es", beto: "en" });
  await expect.poll(() => again).toEqual([[200, '{"language":"en"}']]);
  await leaveIn(other, "en");
  await enter(other, "lia");
  await inside(other, "lia", "es");
  expect(again).toHaveLength(1);
  await device.close();
});

test("F28-CA9 • sem sinal a troca vale na hora, resiste a fechar, chega à conta uma vez, e a última a chegar vence", async ({
  page,
  context,
  browser,
}) => {
  const told = answers(page);
  await page.goto("/");
  await firstTime(page, "lia", "pt-BR");
  await toAccount(page, "pt-BR");
  // O aplicativo inteiro já está no aparelho, para abrir sem sinal.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await change(page, "en");
  await change(page, "es");
  await page.reload();
  await closed(page, "es");
  await openWith(page, "lia");
  await inside(page, "lia", "es");
  expect(await saved()).toMatchObject(nobody);
  expect(told).toEqual([]);

  // Enquanto isso, em outro aparelho, Lia grava inglês.
  const device = await browser.newContext({ locale: "pt-BR" });
  const other = await device.newPage();
  await other.goto("/");
  await firstTime(other, "lia", "pt-BR");
  await toAccount(other, "pt-BR");
  await change(other, "en");
  await expect.poll(saved).toMatchObject({ ...nobody, lia: "en" });

  // A que estava à espera chega depois e vence, uma vez só.
  await context.setOffline(false);
  await expect.poll(saved, slow).toMatchObject({ ...nobody, lia: "es" });
  await expect.poll(() => told).toEqual([[200, '{"language":"es"}']]);
  await comeBack(page);
  await page.waitForTimeout(500);
  expect(told).toHaveLength(1);
  await expect
    .poll(async () => Object.values(JSON.parse((await kept(page)) ?? "null").people))
    .toEqual([{ language: "es", sent: true }]);
  await other.reload();
  await inside(other, "lia", "es");
  await device.close();
});
