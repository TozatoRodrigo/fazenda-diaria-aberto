import { expect, type Page } from "@playwright/test";
import { phrases } from "./device.js";
import { type Farm, people, type Who } from "./farm.js";
import { slow } from "./screen.js";

// O que os testes dos três idiomas tocam e leem. Os campos se acham pelo lugar, que não muda.

export const names = { "pt-BR": "Português", en: "English", es: "Español" } as const;
export type Language = keyof typeof names;
export const all = ["pt-BR", "en", "es"] as const satisfies Language[];

export const choice = (page: Page, one: Language) =>
  page.getByRole("button", { name: names[one], exact: true });
export const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** O idioma que a página declara e o botão que ela mostra escolhido. */
export async function speaks(page: Page, one: Language) {
  await expect(page.locator("html")).toHaveAttribute("lang", one);
  await expect(page.locator("html")).toHaveAttribute("translate", "no");
}

/** O que o aparelho guarda sobre o idioma, ainda como texto. */
export const kept = (page: Page) =>
  page.evaluate(() => localStorage.getItem("fazenda-diaria:idioma"));

/** Cada escolha que chegou à conta, e de quem era o acesso. */
export const told = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/session/language")
    .map(({ who, body }) => [who, JSON.parse(body ?? "null")] as const);

const words = {
  "pt-BR": { account: "conta", title: "Conta", leave: "Sair", closed: "Abrir sem sinal" },
  en: { account: "account", title: "Account", leave: "Sign out", closed: "Open with no signal" },
  es: { account: "cuenta", title: "Cuenta", leave: "Salir", closed: "Abrir sin señal" },
} as const satisfies Record<Language, object>;

/** A tela está aberta com essa pessoa, nesse idioma. */
export async function inside(page: Page, who: Who, one: Language) {
  const { alias } = people[who].person;
  const link = page.getByRole("link", { name: `${alias}, ${words[one].account}`, exact: true });
  await expect(link).toBeVisible(slow);
  await speaks(page, one);
}

/** Entra com a senha, em qualquer idioma. */
export async function signIn(page: Page, who: string, password = "segredo") {
  await page.locator("#identifier").fill(who);
  await page.locator("#password").fill(password);
  if (who === "gestao") await page.locator("#code").fill("123 456");
  await page.locator("button[type=submit]").click();
}

/** A tela fechada, em um idioma. */
export const closed = (page: Page, one: Language) =>
  expect(page.getByRole("heading", { level: 1, name: words[one].closed })).toBeVisible(slow);

/** Abre a tela fechada com o nome e a frase. */
export async function openWith(page: Page, who: Who) {
  await page.locator("#alias").fill(people[who].person.alias);
  await page.locator("#phrase").fill(phrases[who]);
  await page.locator("button[type=submit]").click();
}

/** Vai a outro endereço sem recarregar, como quem toca em um link. */
export const visit = (page: Page, hash: string) => page.evaluate((to) => location.assign(to), hash);

export async function toAccount(page: Page, one: Language) {
  await visit(page, "#/conta");
  await expect(heading(page)).toHaveText(words[one].title);
}

export async function leaveIn(page: Page, one: Language) {
  await toAccount(page, one);
  await page.getByRole("button", { name: words[one].leave, exact: true }).click();
  await expect(page.locator("#identifier")).toBeVisible();
}

/** A troca em Conta, com o idioma novo já na tela. */
export async function change(page: Page, one: Language) {
  await choice(page, one).click();
  await speaks(page, one);
  await expect(choice(page, one)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.languages [aria-pressed="true"]')).toHaveCount(1);
}

/** Vai aos campos da simulação. Com uma referência que vale hoje, ela já abre com a conta feita. */
export async function toFields(page: Page) {
  const adjust = page.locator(".simulation-result .actions button.primary");
  await expect(page.locator("#quantity").or(adjust)).toBeVisible(slow);
  if (await adjust.isVisible()) await adjust.click();
  await expect(page.locator("#quantity")).toBeVisible();
}
