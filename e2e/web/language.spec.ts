import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type BrowserContext, expect, type Page } from "@playwright/test";
import { language, languages as spoken } from "../../web/language.js";
import { diskOf, phrases, test } from "./device.js";
import { gate, hold, isStored, next, people, reply, sent, simulate, type Who } from "./farm.js";
import {
  all,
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
  told,
  visit,
} from "./languages.js";
import { plantOldDevice } from "./old-device.js";
import { comeBack, hides, slow } from "./screen.js";

// Três idiomas com a API simulada: a escolha na entrada e na conta, e de quem ela é. O que muda e o
// que não muda na tela está em language-values.spec.ts, e as imagens em language-screens.spec.ts.
test.describe.configure({ timeout: 60_000 });

const [lia, beto] = [people.lia.person.id, people.beto.person.id];

const entry = {
  "pt-BR": {
    title: "Entrar",
    fields: ["Identificação", "Senha", "Código da gestão"],
    enter: "Entrar",
    group: "Idioma",
  },
  en: {
    title: "Sign in",
    fields: ["User ID", "Password", "Management code"],
    enter: "Sign in",
    group: "Language",
  },
  es: {
    title: "Entrar",
    fields: ["ID de usuario", "Contraseña", "Código de la administración"],
    enter: "Entrar",
    group: "Idioma",
  },
} as const;

/** A tela de entrada inteira, em um idioma. */
async function asksIn(page: Page, one: Language) {
  const { title, fields, enter, group } = entry[one];
  await expect(heading(page)).toHaveText(title);
  await speaks(page, one);
  for (const name of fields) await expect(page.getByLabel(name, { exact: true })).toBeVisible();
  await expect(page.locator("button[type=submit]")).toHaveText(enter);
  await expect(page.getByRole("group", { name: group, exact: true })).toBeVisible();
  await expect(choice(page, one)).toHaveAttribute("aria-pressed", "true");
}

for (const [locale, one] of [
  ["en-GB", "en"],
  ["es-MX", "es"],
  ["pt-PT", "pt-BR"],
  ["fr-FR", "pt-BR"],
] as const)
  test.describe(`navegador em ${locale}`, () => {
    test.use({ locale });
    test(`F28-CA1 • sem escolha, o navegador em ${locale} abre a entrada em “${one}”, e nada fica guardado`, async ({
      page,
      context,
    }) => {
      const farm = await simulate(context);
      await page.goto("/");
      await asksIn(page, one);
      const group = page.locator(".languages");
      await expect(group.getByRole("button")).toHaveText(["Português", "English", "Español"]);
      // Os nomes bastam: nenhuma bandeira ou desenho.
      await expect(group.locator("img, svg, picture, canvas")).toHaveCount(0);
      expect(await group.innerText()).not.toMatch(
        /\p{Regional_Indicator}|\p{Extended_Pictographic}/u,
      );
      expect(await kept(page)).toBeNull();
      expect(told(farm)).toEqual([]);
    });
  });

test.describe("no toque", () => {
  test.use({ hasTouch: true });
  test("F28-CA1 • um toque troca a entrada na hora, sem perder o que foi digitado", async ({
    page,
    context,
  }) => {
    const farm = await simulate(context);
    await page.goto("/");
    await page.locator("#identifier").fill("lia");
    await page.locator("#password").fill("segredo");
    for (const one of ["es", "en", "pt-BR"] as const) {
      await choice(page, one).tap();
      await asksIn(page, one);
      await expect(page.locator("#identifier")).toHaveValue("lia");
      await expect(page.locator("#password")).toHaveValue("segredo");
      expect(JSON.parse((await kept(page)) ?? "null")).toEqual({ last: one, people: {} });
    }
    expect(told(farm)).toEqual([]);
  });
});

test("F28-CA1 • só com o teclado, a troca na entrada muda a tela e deixa o foco no botão", async ({
  page,
  context,
}) => {
  await simulate(context);
  await page.goto("/");
  await asksIn(page, "pt-BR");
  await page.keyboard.press("Tab");
  await expect(choice(page, "pt-BR")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await asksIn(page, "en");
  await expect(choice(page, "en")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await asksIn(page, "es");
  await expect(choice(page, "es")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#identifier")).toBeFocused();
});

test("F28-CA2 e SI1 • Lia escolhe Español em Conta, e outro aparelho, com a entrada em inglês, abre em espanhol", async ({
  page,
  context,
  browser,
}) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/#/conta");
  await inside(page, "lia", "pt-BR");
  await change(page, "es");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "es" }]]);
  expect(farm.languages).toEqual({ lia: "es" });
  // Só o idioma, o código da pessoa e se a conta já guardou. Nenhum nome.
  await expect
    .poll(() => kept(page))
    .toBe(`{"last":"es","people":{"${lia}":{"language":"es","sent":true}}}`);

  const device = await browser.newContext({ locale: "en-GB" });
  const other = await device.newPage();
  const away = await simulate(device, [], null, { prepared: [] });
  away.languages = farm.languages;
  await other.goto("/");
  await asksIn(other, "en");
  await signIn(other, "lia");
  await expect(heading(other)).toHaveText("Cree la frase de este dispositivo", slow);
  await other.getByRole("button", { name: "Ahora no", exact: true }).click();
  await inside(other, "lia", "es");
  expect(told(away)).toEqual([]);
  // Sem frase neste aparelho, a escolha que já está na conta não deixa rastro aqui.
  await expect.poll(() => kept(other)).toBe('{"last":"es","people":{}}');
  await device.close();
});

for (const [held, switched, opens, calls] of [
  [null, null, "pt-BR", []],
  [null, "es", "es", [["lia", { language: "es" }]]],
  ["en", "es", "en", []],
  ["en", null, "en", []],
] as const)
  test(`F28-CA3 • conta com ${held ?? "nenhuma escolha"} e ${switched ? `troca para ${switched}` : "nenhuma troca"} na entrada: abre em ${opens}`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context);
    if (held) farm.languages.lia = held;
    await page.goto("/");
    if (switched) await choice(page, switched).click();
    await signIn(page, "lia");
    await inside(page, "lia", opens);
    await toAccount(page, opens);
    await expect.poll(() => told(farm)).toEqual(calls);
    await page.waitForTimeout(300);
    expect(told(farm)).toEqual(calls);
    expect(farm.languages.lia ?? null).toBe(calls.length > 0 ? switched : held);
  });

/** O aplicativo aberto e já guardado inteiro no aparelho, para abrir sem sinal. */
async function atHome(
  context: BrowserContext,
  page: Page,
  who: Who = "lia",
  one: Language = "pt-BR",
) {
  const farm = await simulate(context, [], who);
  if (one !== "pt-BR") farm.languages[who] = one;
  await page.goto("/#/conta");
  await inside(page, who, one);
  await expect.poll(() => isStored(page), slow).toBe(true);
  return farm;
}
const late = {
  "pt-BR":
    "O idioma já mudou aqui, mas sua conta ainda não guardou a escolha. Ela vai quando o sinal voltar.",
  en: "The language has changed here, but your account has not saved your choice yet. It will be sent when the signal is back.",
  es: "El idioma ya cambió aquí, pero su cuenta aún no guardó la elección. Se enviará cuando vuelva la señal.",
} as const;
const awaits = (page: Page, one: Language) =>
  page.locator(".language-choice [role=status]").getByText(late[one], { exact: true });

test("F28-CA9 • sem sinal a troca vale na hora, resiste a fechar e abrir, e chega à conta uma vez", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  await farm.signal(false);
  for (const one of ["en", "pt-BR", "es"] as const) {
    await change(page, one);
    await expect(awaits(page, one)).toBeVisible();
  }
  expect(told(farm)).toEqual([]);
  expect(JSON.parse((await kept(page)) ?? "null")).toEqual({
    last: "es",
    people: { [lia]: { language: "es", sent: false } },
  });

  // Ainda sem sinal, a página abre de novo inteira em espanhol.
  await page.reload();
  await closed(page, "es");
  await speaks(page, "es");
  await openWith(page, "lia");
  await inside(page, "lia", "es");
  await toAccount(page, "es");
  await expect(awaits(page, "es")).toBeVisible();
  expect(told(farm)).toEqual([]);

  await farm.signal(true);
  await expect.poll(() => told(farm), slow).toEqual([["lia", { language: "es" }]]);
  await expect(awaits(page, "es")).toHaveCount(0);
  await comeBack(page);
  await page.waitForTimeout(500);
  expect(told(farm)).toHaveLength(1);
  expect(farm.languages).toEqual({ lia: "es" });
  await speaks(page, "es");
});

test("F28-CA9 • de duas escolhas em aparelhos diferentes, fica a última que chegou", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  await farm.signal(false);
  await change(page, "es");
  // Enquanto isso, outro aparelho de Lia gravou inglês.
  farm.languages.lia = "en";
  await farm.signal(true);
  await expect.poll(() => told(farm), slow).toEqual([["lia", { language: "es" }]]);
  expect(farm.languages).toEqual({ lia: "es" });
  await speaks(page, "es");

  // E o contrário: aqui já chegou, e a escolha mais nova veio do outro aparelho.
  farm.languages.lia = "en";
  await page.reload();
  await inside(page, "lia", "en");
  expect(told(farm)).toHaveLength(1);
});

for (const [how, status] of [
  ["o servidor falha", 503],
  ["a resposta se perde", 0],
] as const)
  test(`F28-CA9 • ${how} ao guardar: a tela já mudou, o aviso fica, e a escolha vai na volta`, async ({
    page,
    context,
  }) => {
    const farm = await atHome(context, page);
    await next(page, "**/api/session/language", async (route) => {
      if (status) return reply(route, status, { code: "UNAVAILABLE" });
      farm.receive(route.request());
      return route.abort();
    });
    await change(page, "en");
    await expect(awaits(page, "en")).toBeVisible();
    await comeBack(page);
    // O aviso sai quando o pedido parte. A conta só tem a escolha quando ele chega.
    await expect.poll(() => farm.languages).toEqual({ lia: "en" });
    await expect(awaits(page, "en")).toHaveCount(0);
    expect(told(farm)).toHaveLength(status ? 1 : 2);
  });

test("F28-CA9 • toques repetidos e trocas rápidas: a conta fica com a última, sem pedido sobrando", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  await choice(page, "es").evaluate((one: HTMLButtonElement) => {
    one.click();
    one.click();
  });
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "es" }]]);

  // Com a primeira resposta a caminho, Lia muda mais duas vezes.
  const answer = await hold(farm, page, "**/api/session/language");
  await change(page, "en");
  await expect.poll(() => told(farm)).toHaveLength(2);
  await change(page, "pt-BR");
  await change(page, "es");
  expect(told(farm)).toHaveLength(2);
  answer.arrive();
  await expect.poll(() => told(farm)).toHaveLength(3);
  expect(told(farm)[2]).toEqual(["lia", { language: "es" }]);
  await page.waitForTimeout(300);
  expect(told(farm)).toHaveLength(3);
  expect(farm.languages).toEqual({ lia: "es" });
  await speaks(page, "es");
});

test("F28-CA9 • em duas abas de Lia, a troca de uma muda a outra, e a conta recebe uma vez", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  const other = await context.newPage();
  await other.goto("/#/conta");
  await inside(other, "lia", "pt-BR");
  await change(page, "en");
  await inside(other, "lia", "en");
  await expect(choice(other, "en")).toHaveAttribute("aria-pressed", "true");
  await expect(heading(other)).toHaveText("Account");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "en" }]]);
  await comeBack(other);
  await comeBack(page);
  await page.waitForTimeout(500);
  expect(told(farm)).toHaveLength(1);
});

test("F28 • o acesso termina no meio da troca: a entrada fica no idioma novo, e a escolha chega quando Lia volta", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  farm.who = null;
  await choice(page, "en").click();
  await expect(page.getByText("Your access has ended. Sign in again to continue.")).toBeVisible();
  await asksIn(page, "en");
  expect(farm.languages).toEqual({});
  await signIn(page, "lia");
  await inside(page, "lia", "en");
  await expect.poll(() => farm.languages).toEqual({ lia: "en" });
});

test("F28 • a renovação que ainda diz inglês chega depois da troca: a tela segue em espanhol", async ({
  page,
  context,
}) => {
  await context.clock.install({ time: new Date("2026-06-08T17:00:00-03:00") });
  const farm = await atHome(context, page, "lia", "en");
  await context.clock.fastForward("06:00");
  const renewal = await hold(farm, page, "**/api/session");
  await page.keyboard.press("Shift");
  await expect
    .poll(() => farm.calls.filter(({ path }) => path === "GET /api/session").length)
    .toBeGreaterThan(1);
  await change(page, "es");
  await expect.poll(() => told(farm)).toHaveLength(1);
  const arrived = page.waitForResponse("**/api/session");
  renewal.arrive();
  expect(await (await arrived).json()).toMatchObject({ language: "en" });
  await page.waitForTimeout(300);
  await inside(page, "lia", "es");
  expect(farm.languages).toEqual({ lia: "es" });
});

test("F28 • a sessão de uma API antiga, sem o idioma, entra normalmente e mantém o da tela", async ({
  page,
  context,
}) => {
  const farm = await simulate(context);
  await page.route("**/api/session", async (route) => {
    const { status, body } = farm.receive(route.request());
    const { language: _, ...before } = body as { language?: string };
    await reply(route, status, before);
  });
  await page.goto("/");
  await choice(page, "es").click();
  await signIn(page, "lia");
  await inside(page, "lia", "es");
});

test("F28-CA10 • Lia sai em espanhol, a entrada fica em espanhol sem dizer dela, e Beto entra no idioma dele", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page, "lia", "es");
  farm.languages.beto = "en";
  await leaveIn(page, "es");
  await expect(page.getByText("Usted salió de la cuenta.")).toBeVisible();
  await asksIn(page, "es");
  await hides(page, ["Lia", lia]);
  await signIn(page, "beto");
  await inside(page, "beto", "en");
  await leaveIn(page, "en");
  await asksIn(page, "en");
  await hides(page, ["Lia", "Beto", lia, beto]);
  await signIn(page, "lia");
  await inside(page, "lia", "es");
  expect(told(farm)).toEqual([]);
});

/** Todo texto, nome e título que a página mostrou, mesmo por um instante, desde o primeiro desenho. */
async function record(page: Page) {
  await page.addInitScript(() => {
    if (origin === "null") return;
    const seen = new Set<string>();
    Object.assign(window, { seen });
    const spoken = ["aria-label", "title", "placeholder", "alt", "aria-roledescription"];
    const look = () => {
      const { documentElement: root } = document;
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      );
      for (let at: Node | null = walker.currentNode; at; at = walker.nextNode()) {
        if (at instanceof Text && !at.parentElement?.closest("script, style"))
          seen.add(at.data.trim());
        if (at instanceof Element)
          for (const name of spoken) seen.add(at.getAttribute(name)?.trim() ?? "");
      }
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
  return () => page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]);
}

/** Todas as frases prontas dos arquivos de texto, em um idioma. As que recebem um dado ficam fora. */
async function sentences(one: Language) {
  const folder = join(import.meta.dirname, "../../web");
  const files = (await readdir(folder)).filter((file) => /\.text\.tsx?$/.test(file));
  expect(files.length).toBeGreaterThan(10);
  const before = language.read();
  language.put(one);
  const found = new Set<string>();
  const collect = (value: unknown) => {
    if (typeof value === "string") found.add(value.trim());
    else if (typeof value === "object" && value)
      for (const part of Object.values(value)) collect(part);
  };
  for (const file of files) {
    const { words } = await import(join(folder, file));
    collect(words());
  }
  language.put(before);
  return found;
}

for (const one of all)
  test(`F28-CA11 • em “${one}”, da abertura à Conta, nenhum instante mostra frase de outro idioma`, async ({
    page,
    context,
  }) => {
    const mine = await sentences(one);
    const foreign = new Set<string>();
    for (const other of spoken)
      if (other !== one)
        for (const text of await sentences(other)) if (!mine.has(text) && text) foreign.add(text);
    // O nome de cada idioma aparece sempre na própria língua.
    for (const name of ["Português", "English", "Español"]) foreign.delete(name);

    const farm = await atHome(context, page, "lia", one);
    // O navegador é em português: a página tem de sair no idioma certo sem esperar o servidor.
    const seen = await record(page);
    const answer = await hold(farm, page, "**/api/session");
    await page.reload();
    await expect(page.locator("#root")).not.toBeEmpty();
    await speaks(page, one);
    await page.waitForTimeout(300);
    answer.arrive();
    await inside(page, "lia", one);
    await toAccount(page, one);
    const shown = await seen();
    expect(shown.length).toBeGreaterThan(15);
    expect(shown.filter((text) => foreign.has(text))).toEqual([]);
    await expect(page).toHaveTitle(/Fazenda Diária/);
  });

const refusals = {
  "pt-BR": {
    fields: "Confira os campos e tente de novo.",
    refused:
      "Não foi possível entrar. Confira a identificação, a senha e, se for da gestão, o código.",
    many: "Muitas tentativas. Espere 15 minutos e tente de novo.",
    down: "O sistema não está disponível agora. Espere um pouco e tente de novo.",
    lost: "O sistema não respondeu. Confira a conexão e tente de novo.",
  },
  en: {
    fields: "Check the fields and try again.",
    refused:
      "Could not sign in. Check your user ID, your password and, if you are in management, the code.",
    many: "Too many attempts. Wait 15 minutes and try again.",
    down: "The system is not available right now. Wait a moment and try again.",
    lost: "The system did not respond. Check the connection and try again.",
  },
  es: {
    fields: "Revise los campos e intente de nuevo.",
    refused:
      "No se pudo entrar. Revise el ID de usuario, la contraseña y, si es de la administración, el código.",
    many: "Demasiados intentos. Espere 15 minutos e intente de nuevo.",
    down: "El sistema no está disponible ahora. Espere un poco e intente de nuevo.",
    lost: "El sistema no respondió. Revise la conexión e intente de nuevo.",
  },
} as const;

for (const one of all)
  test(`F28-CA13 • em “${one}”, cada recusa da entrada vira uma frase, até a de código desconhecido, e o aviso segue a troca`, async ({
    page,
    context,
  }) => {
    await simulate(context);
    await page.goto("/");
    await choice(page, one).click();
    await page.locator("#identifier").fill("lia");
    await page.locator("#password").fill("segredo");
    const said = refusals[one];
    const send = page.locator("button[type=submit]");
    const alert = page.getByRole("alert");
    for (const [status, code, message] of [
      [400, "INVALID_INPUT", said.fields],
      [401, "UNAUTHENTICATED", said.refused],
      [429, "RATE_LIMITED", said.many],
      [503, "UNAVAILABLE", said.down],
      [0, "", said.lost],
    ] as const) {
      await next(page, "**/api/session", (route) =>
        status ? reply(route, status, { code }) : route.abort(),
      );
      await send.click();
      await expect(alert).toHaveText(message);
    }
    await next(page, "**/api/session", (route) => reply(route, 418, { code: "TEAPOT" }));
    await send.click();
    await expect(send).toHaveText(entry[one].enter);
    await expect(alert).toHaveCount(1);
    expect(Object.values(said)).toContain(await alert.innerText());
    await hides(page, ["TEAPOT", "418", "UNAVAILABLE", "INVALID_INPUT", "RATE_LIMITED"]);

    // O aviso já na tela muda junto, sem outro pedido.
    await next(page, "**/api/session", (route) => reply(route, 429, { code: "RATE_LIMITED" }));
    await send.click();
    await expect(alert).toHaveText(said.many);
    for (const other of all) {
      await choice(page, other).click();
      await expect(alert).toHaveText(refusals[other].many);
    }
  });

test("F28-SI2 • digitar o nome de quem já escolheu outro idioma não muda a entrada nem a tela fechada", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page, "lia", "es");
  await expect.poll(() => kept(page)).toContain(`"${lia}":{"language":"es","sent":true}`);
  await leaveIn(page, "es");
  await choice(page, "en").click();
  await asksIn(page, "en");
  await page.locator("#identifier").pressSequentially("lia");
  await page.locator("#identifier").blur();
  await asksIn(page, "en");
  await farm.signal(false);
  await page.getByRole("button", { name: "Open with no signal" }).click();
  await closed(page, "en");
  await page.locator("#alias").pressSequentially("Lia");
  await page.locator("#phrase").fill("uma frase qualquer errada");
  await page.locator("button[type=submit]").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Could not open. Check the name and the passphrase.",
    slow,
  );
  await closed(page, "en");
  // Só a frase certa diz quem é, e com ela vem o idioma da pessoa.
  await page.locator("#phrase").fill(phrases.lia);
  await page.locator("button[type=submit]").click();
  await inside(page, "lia", "es");
});

const planted = "ZZPLANTADO";
const broken = [
  "{",
  "null",
  "7",
  `"${planted}"`,
  "[]",
  JSON.stringify({ last: "fr", people: {} }),
  JSON.stringify({ last: 7, people: 7 }),
  JSON.stringify({ last: `<img src=x onerror="${planted}">`, people: { [lia]: planted } }),
  JSON.stringify({ last: ["es"], people: { [lia]: { language: planted, sent: false } } }),
  JSON.stringify({ last: "EN", people: { [lia]: { language: "es", sent: "sim" } } }),
  `{"last":"pt","people":{"__proto__":{"language":"es","sent":false}}}`,
];

test("F28-SI3 • valor quebrado no aparelho, plantado antes ou vindo de outra aba, é ignorado sem erro", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  const farm = await atHome(context, page);
  const other = await context.newPage();
  for (const tab of [page, other]) {
    tab.on("pageerror", ({ message }) => errors.push(message));
    tab.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  }
  await other.goto("/#/conta");
  await inside(other, "lia", "pt-BR");
  for (const value of broken) {
    // Nesta aba o valor já está lá quando a página abre. Na outra ele chega com a tela aberta.
    await page.evaluate((value) => localStorage.setItem("fazenda-diaria:idioma", value), value);
    await other.waitForTimeout(50);
    await inside(other, "lia", "pt-BR");
    await page.reload();
    await inside(page, "lia", "pt-BR");
    for (const tab of [page, other]) await hides(tab, [planted]);
  }
  expect(errors).toEqual([]);
  expect(told(farm)).toEqual([]);

  // O aparelho que não deixa guardar nada também troca de idioma, enquanto a aba estiver aberta.
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Sem espaço.", "QuotaExceededError");
    };
  });
  await page.reload();
  await change(page, "en");
  await expect.poll(() => farm.languages).toEqual({ lia: "en" });
  expect(errors).toEqual([]);
});

test("F28-SI4 • Lia troca sem sinal e sai, Beto entra: nada vai para a conta dele, e a escolha espera por ela", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  const other = await context.newPage();
  await other.goto("/#/conta");
  await inside(other, "lia", "pt-BR");
  await farm.signal(false);
  await change(page, "es");
  await inside(other, "lia", "es");
  // Sem sinal, Lia fecha neste aparelho.
  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await page.getByRole("button", { name: "Cerrar en este dispositivo", exact: true }).click();
  await expect(page.locator("#identifier, #alias").first()).toBeVisible();

  await farm.signal(true);
  farm.languages.beto = "en";
  const enters = async (tab: Page) => {
    await tab.reload();
    await signIn(tab, "beto");
    await inside(tab, "beto", "en");
  };
  await enters(page);
  await inside(other, "beto", "en");
  for (const tab of [page, other]) await comeBack(tab);
  await page.waitForTimeout(500);
  expect(told(farm)).toEqual([]);
  await leaveIn(page, "en");
  await signIn(page, "lia");
  await inside(page, "lia", "es");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "es" }]]);
  expect(farm.languages).toEqual({ beto: "en", lia: "es" });
});

test("F28-SI4 • a troca na entrada vale só para o primeiro que entra nesta aba", async ({
  page,
  context,
}) => {
  const farm = await simulate(context);
  await page.goto("/");
  await choice(page, "en").click();
  await signIn(page, "lia", "errada");
  await expect(page.getByRole("alert")).toHaveText(refusals.en.refused);
  await signIn(page, "lia");
  await inside(page, "lia", "en");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "en" }]]);
  await leaveIn(page, "en");
  await signIn(page, "beto");
  await inside(page, "beto", "en");
  await toAccount(page, "en");
  await page.waitForTimeout(300);
  expect(farm.languages).toEqual({ lia: "en" });

  // Outra aba, na entrada, troca de idioma. Quem entra é Beto, mas pela primeira aba.
  await leaveIn(page, "en");
  const other = await context.newPage();
  await other.goto("/");
  await choice(other, "es").click();
  await asksIn(page, "es");
  await signIn(page, "beto");
  await inside(page, "beto", "es");
  await inside(other, "beto", "es");
  await other.waitForTimeout(500);
  expect(farm.languages).toEqual({ lia: "en" });
  expect(told(farm)).toHaveLength(1);
});

test("F28-S1 • Lia sai com o envio a caminho e muda para inglês em outro aparelho: a volta segue o inglês", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  const answer = await hold(farm, page, "**/api/session/language");
  await change(page, "es");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "es" }]]);
  await leaveIn(page, "es");
  expect(await kept(page)).toContain(`"${lia}":{"language":"es","sent":false}`);
  answer.arrive();
  await expect.poll(() => kept(page)).toContain(`"${lia}":{"language":"es","sent":true}`);
  await asksIn(page, "es");

  farm.languages.lia = "en";
  await signIn(page, "lia");
  await inside(page, "lia", "en");
  await comeBack(page);
  await page.waitForTimeout(500);
  expect(told(farm)).toHaveLength(1);
  expect(farm.languages).toEqual({ lia: "en" });
});

test("F28-S1 • a resposta do envio de Lia chega com Beto na tela: nada muda para ele, e a dela fica como enviada", async ({
  page,
  context,
}) => {
  const farm = await atHome(context, page);
  farm.languages.beto = "en";
  const answer = await hold(farm, page, "**/api/session/language");
  await change(page, "es");
  await expect.poll(() => told(farm)).toHaveLength(1);
  await leaveIn(page, "es");
  await signIn(page, "beto");
  await inside(page, "beto", "en");
  await toAccount(page, "en");
  answer.arrive();
  await expect.poll(() => kept(page)).toContain(`"${lia}":{"language":"es","sent":true}`);
  await inside(page, "beto", "en");
  await expect(choice(page, "en")).toHaveAttribute("aria-pressed", "true");
  await comeBack(page);
  await page.waitForTimeout(500);
  expect(told(farm)).toEqual([["lia", { language: "es" }]]);
  expect(farm.languages).toEqual({ beto: "en", lia: "es" });
});

test("F28-S1 • sem frase no aparelho, a resposta que chega depois da saída não deixa rastro de Lia", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia", { prepared: [] });
  await page.goto("/#/conta");
  await inside(page, "lia", "pt-BR");
  const answer = await hold(farm, page, "**/api/session/language");
  await change(page, "es");
  await expect.poll(() => told(farm)).toEqual([["lia", { language: "es" }]]);
  await leaveIn(page, "es");
  expect(await kept(page)).toContain(lia);
  answer.arrive();
  await expect.poll(() => kept(page)).toBe('{"last":"es","people":{}}');
});

const list = { "pt-BR": "portuguese", en: "english", es: "spanish" } as const;
const listOf = async (one: Language) => {
  const file = join(import.meta.dirname, `../../web/words/${list[one]}.txt`);
  return new Set((await readFile(file, "utf8")).trim().split("\n"));
};
const newPhrase = {
  "pt-BR": { title: "Crie a frase deste aparelho", draw: "Sortear outra" },
  en: { title: "Create the passphrase for this device", draw: "Draw another" },
  es: { title: "Cree la frase de este dispositivo", draw: "Sortear otra" },
} as const;
const suggestion = async (page: Page) =>
  (await page.locator(".suggestion .words").innerText()).trim();

test("F28-SI6 e SI7 • sem rede, o sorteio usa a lista do idioma da tela, e a troca não refaz a frase que já está nela", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], null, { prepared: [] });
  await page.goto("/");
  await signIn(page, "lia");
  await expect(heading(page)).toHaveText(newPhrase["pt-BR"].title, slow);
  await farm.signal(false);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  const draws = await page.evaluateHandle(() => {
    const draws = { safe: 0, weak: 0 };
    const safe = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (values) => {
      draws.safe += 1;
      return safe(values);
    };
    const weak = Math.random;
    Math.random = () => {
      draws.weak += 1;
      return weak();
    };
    return draws;
  });
  let drawn = 0;
  for (const one of ["en", "es", "pt-BR"] as const) {
    const before = await suggestion(page);
    await change(page, one);
    await expect(heading(page)).toHaveText(newPhrase[one].title);
    expect(await suggestion(page)).toBe(before);
    const words = await listOf(one);
    for (let time = 0; time < 10; time += 1) {
      await page.getByRole("button", { name: newPhrase[one].draw, exact: true }).click();
      const phrase = await suggestion(page);
      expect(phrase).toMatch(/^[a-z]+( [a-z]+){3}$/);
      for (const word of phrase.split(" ")) expect(words.has(word), word).toBe(true);
      drawn += 1;
    }
  }
  const { safe, weak } = await draws.jsonValue();
  expect(safe).toBeGreaterThanOrEqual(drawn);
  expect(weak).toBe(0);
  // Só a troca tenta sair. Ela já é de Lia, que entrou, e chega à conta quando o sinal volta.
  expect(asked.filter((url) => !url.endsWith("/api/session/language"))).toEqual([]);
  expect(told(farm)).toEqual([]);
  await choice(page, "es").click();
  await farm.signal(true);
  await expect.poll(() => told(farm), slow).toEqual([["lia", { language: "es" }]]);
});

for (const one of all)
  test(`F28-SI7 • a frase criada em “${one}” abre com a tela nos outros dois, e o cofre não guarda o idioma do sorteio`, async ({
    page,
    context,
  }) => {
    const farm = await simulate(context, [], null, { prepared: [] });
    await page.goto("/");
    if (one !== "pt-BR") await choice(page, one).click();
    await signIn(page, "lia");
    await expect(heading(page)).toHaveText(newPhrase[one].title, slow);
    const phrase = await suggestion(page);
    await page.locator("#phrase").fill(phrase);
    await page.locator("button[type=submit]").click();
    await inside(page, "lia", one);
    await expect.poll(() => isStored(page), slow).toBe(true);
    const disk = await diskOf(page);
    expect(disk).toContain(lia);
    for (const word of ["language", "idioma", "english", "spanish", "portuguese", phrase])
      expect(disk).not.toContain(word);
    // A palavra sorteada pode ser parte do nome de um campo, como “file” em “profile”.
    const values = disk.replace(/"\w+":/g, "");
    for (const word of phrase.split(" ")) expect(values).not.toContain(word);
    await farm.signal(false);
    // Quem nunca escolheu segue no idioma da tela fechada. Depois da escolha, vale a da pessoa.
    let own: Language | null = one === "pt-BR" ? null : one;
    for (const other of all.filter((other) => other !== one)) {
      await page.reload();
      await closed(page, one);
      await choice(page, other).click();
      await closed(page, other);
      await page.locator("#alias").fill("Lia");
      await page.locator("#phrase").fill(phrase);
      await page.locator("button[type=submit]").click();
      await inside(page, "lia", own ?? other);
      if (own) continue;
      await toAccount(page, other);
      await change(page, one);
      own = one;
    }
  });

for (const one of all)
  test(`F28-SI7 • o cofre criado na versão e975113, de antes dos idiomas, abre com a frase antiga e a tela em “${one}”`, async ({
    page,
    context,
  }) => {
    await plantOldDevice(context);
    const farm = await simulate(context, [], null, { prepared: [] });
    await page.goto("/");
    await asksIn(page, "pt-BR");
    // Quem já usava o aparelho tem o aplicativo guardado nele. A tela de entrada sozinha não o guarda.
    await page.evaluate(() => navigator.serviceWorker.register("/worker.js").then(() => {}));
    await expect.poll(() => isStored(page), slow).toBe(true);
    const before = await diskOf(page);
    expect(before).toContain(lia);
    if (one !== "pt-BR") await choice(page, one).click();
    await farm.signal(false);
    for (const who of ["gestao", "lia"] as const) {
      await page.reload();
      await closed(page, one);
      await openWith(page, who);
      await inside(page, who, one);
    }
    // A anotação que a versão antiga guardou sem sinal também abre, e nada do disco mudou.
    await visit(page, "#/registros");
    await expect(page.getByText(gate)).toBeVisible(slow);
    expect(await diskOf(page)).toBe(before);

    // Com sinal, a senha abre o mesmo cofre, e a anotação segue para a conta de Lia.
    await farm.signal(true);
    await page.reload();
    await signIn(page, "lia");
    await inside(page, "lia", one);
    await expect.poll(() => sent(farm).map(({ who }) => who), slow).toEqual(["lia"]);
    expect(farm.notes.map(({ text }) => text)).toEqual([gate]);
    expect(told(farm)).toEqual([]);
  });

test("F28-SI12 • a senha errada de quem usa espanhol, com a tela em inglês, é igual à de uma conta que não existe", async ({
  page,
  context,
}) => {
  const farm = await simulate(context);
  farm.languages.lia = "es";
  await page.goto("/");
  await choice(page, "en").click();
  const after = async (who: string) => {
    await signIn(page, who, "errada");
    await expect(page.getByRole("alert")).toHaveText(refusals.en.refused);
    await expect(page.locator("button[type=submit]")).toHaveText("Sign in");
    await asksIn(page, "en");
    await page.locator("#identifier").fill("");
    await page.locator("#password").fill("");
    return [await page.locator("html").evaluate((html) => html.outerHTML), await kept(page)];
  };
  expect(await after("lia")).toEqual(await after("ninguem"));
  expect(told(farm)).toEqual([]);
});

test("F28-SI13 • a página pede que o navegador não a traduza desde o HTML, nos três idiomas", async ({
  page,
  context,
}) => {
  const [html] = (await (await page.request.get("/")).text()).match(/<html[^>]*>/) ?? [];
  expect(html).toContain('translate="no"');
  await simulate(context);
  await page.goto("/");
  for (const one of ["en", "es", "pt-BR"] as const) {
    await choice(page, one).click();
    await asksIn(page, one);
    await speaks(page, one);
  }
});
