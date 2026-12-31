import { type APIResponse, expect, type Page, type Route } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import type { StoredVault } from "../../web/cipher.js";
import { diskOf, itemsOf, test } from "./device.js";
import {
  account,
  almost,
  button,
  comeBack,
  enterToSend,
  freeze,
  go,
  hides,
  leave,
  outlast,
  parked,
  ready,
  rest,
  rests,
  saved,
  slow,
  title,
  turn,
  write,
} from "./screen.js";
import { countOf, createPhrase, enter, open, query, type Who } from "./server.js";

// A tela de Lia fecha com o envio pela metade, com a API e o banco de verdade. É o item 9 de "Como
// vou conferir na F01", em seguranca/F01-decisao-fila.md. As duas pessoas já usaram o aparelho.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

async function comeIn(page: Page, who: Who) {
  await enter(page, who);
  await expect(account(page, who)).toBeVisible(slow);
}

const secrets = ["Segredo de Lia", "Falta enviar"];

/**
 * A lista de destinos, que o aplicativo pede sozinho, já está no cofre de cada pessoa. Dali em
 * diante a mesma lista não é gravada de novo, e o disco pode ser cobrado byte a byte.
 */
const listed = (page: Page) =>
  expect
    .poll(async () => {
      const { vaults } = JSON.parse(await diskOf(page)) as { vaults: StoredVault[] };
      return vaults.map(({ places }) => places !== undefined);
    }, slow)
    .not.toContain(false);

type Way = {
  how: string;
  /** Acontece quando o prazo do acesso vence. */
  late?: boolean;
  /** A tela segue com Lia, só com o que está no aparelho. */
  stays?: boolean;
  /** Beto fica com a tela. */
  taken?: boolean;
  close: (page: Page) => Promise<void>;
  /** Como o acesso de Lia volta a ser confirmado, se não for só entrar. */
  back?: (page: Page) => Promise<void>;
};

const ways: Way[] = [
  {
    how: "Lia sai e Beto entra",
    taken: true,
    async close(page) {
      await leave(page, { asks: true });
      await comeIn(page, "beto");
    },
  },
  {
    how: "Lia sai por outra aba",
    async close(page) {
      const other = await page.context().newPage();
      await other.goto("/");
      await expect(other.getByText("Falta enviar 6 anotações")).toBeVisible();
      await leave(other, { asks: true });
      await expect(title(page, "Entrar")).toBeVisible();
    },
  },
  {
    how: "Beto entra por outra aba",
    taken: true,
    async close(page) {
      const other = await page.context().newPage();
      await other.goto("/#/conta");
      await button(other, "Trocar a frase do aparelho").click();
      await comeIn(other, "beto");
      await expect(account(page, "beto")).toBeVisible();
    },
  },
  {
    how: "a tela fica parada 15 minutos e Beto entra",
    late: true,
    taken: true,
    async close(page) {
      await page.context().clock.fastForward(rest);
      await expect(parked(page)).toBeVisible();
      await comeIn(page, "beto");
    },
  },
  {
    how: "o servidor encerra o acesso",
    async close(page) {
      const [item] = await itemsOf(page);
      const ended = await query(
        "UPDATE sessions SET revoked_at = now() WHERE device_id = $1 RETURNING device_id",
        [item?.device],
      );
      expect(ended.length).toBeGreaterThan(0);
      await page.evaluate(() => location.assign("#/diario"));
      await expect(enterToSend(page)).toBeVisible();
    },
  },
  {
    how: "a página fica guardada para o botão Voltar",
    async close(page) {
      await turn(page, "pagehide");
      await expect(page.getByText("Conferindo o acesso…")).toBeVisible();
    },
    back: (page) => turn(page, "pageshow"),
  },
  {
    how: "o prazo do acesso vence sem sinal",
    late: true,
    stays: true,
    async close(page) {
      await page.context().route("**/api/session", (route) => route.abort());
      await outlast(page);
      // Sem a sessão, o Diário sai do Início e as pendências ficam.
      await expect(page.getByRole("heading", { name: "No seu Diário" })).toHaveCount(0);
      await expect(page.getByText("Falta enviar 6 anotações")).toBeVisible();
    },
    async back(page) {
      await page.context().unroute("**/api/session");
      await comeBack(page);
    },
  },
];

/** O que o servidor de verdade responde a um envio que não vale mais. */
const denials: {
  status: number;
  how: string;
  /** A situação da anotação que recebe a primeira resposta. */
  first: "waiting" | "unconfirmed";
  /** A primeira resposta fecha a tela, e a segunda é descartada: essa anotação fica com a marca. */
  dropped?: boolean;
  spoil: (route: Route, device: string) => Promise<APIResponse>;
  seen: (page: Page) => Promise<void>;
  back: (page: Page) => Promise<void>;
}[] = [
  ...([{ first: "waiting" }, { first: "unconfirmed", dropped: true }] as const).map((order) => ({
    ...order,
    status: 401,
    how: "a sessão já terminou",
    async spoil(route: Route, device: string) {
      await query("UPDATE sessions SET revoked_at = now() WHERE device_id = $1", [device]);
      return route.fetch();
    },
    async seen(page: Page) {
      await expect(enterToSend(page)).toBeVisible();
      await hides(page, secrets);
    },
    back: (page: Page) => comeIn(page, "lia"),
  })),
  {
    status: 403,
    how: "a proteção é de outra sessão",
    first: "waiting",
    spoil: (route) =>
      route.fetch({ headers: { ...route.request().headers(), "x-csrf-token": "de-outra-sessao" } }),
    seen: (page) => expect(account(page, "lia")).toBeVisible(),
    back: comeBack,
  },
];

const names = { waiting: "a que faltava enviar", unconfirmed: "a que já estava sem confirmação" };

for (const { status, how, first, dropped = false, spoil, seen, back } of denials)
  test(`CA10 e F01-B9 • 2 envios recebem ${status}, porque ${how}, primeiro ${names[first]}: ${dropped ? "a outra fica sem confirmação, e as 4 que não saíram não mudam" : "cada uma volta só à situação de antes"}`, async ({
    page,
    context,
  }) => {
    await freeze(context, new Date());
    await open(page, "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page);
    const [lia, beto] = [await countOf("lia"), await countOf("beto")];
    // A primeira já tinha saído uma vez, e a resposta se perdeu antes de chegar ao servidor.
    await page.route("**/api/notes", (route) => route.abort(), { times: 1 });
    await write(page, "Segredo de Lia 1");
    await expect.poll(async () => (await itemsOf(page))[0]?.status).toBe("unconfirmed");
    await rests(page);
    // A fila envia da mais antiga para a mais nova. Com o relógio parado, todas teriam a mesma hora.
    await context.clock.runFor(1000);
    await context.setOffline(true);
    for (let order = 2; order <= 6; order += 1) {
      await write(page, `Segredo de Lia ${order}`);
      await expect(saved(page)).toBeVisible();
    }
    const disk = await diskOf(page);
    const items = await itemsOf(page);
    const before = new Map(items.map((item) => [item.key, item.status]));
    expect([...before.values()].sort()).toEqual(["unconfirmed", ...Array(5).fill("waiting")]);

    const answers: number[] = [];
    const held = new Map<string, () => void>();
    await context.route("**/api/notes", async (route) => {
      const key = route.request().headers()["idempotency-key"] ?? "";
      const holds = held.size < 2;
      const released = new Promise<void>((resolve) => {
        if (holds) held.set(key, resolve);
        else resolve();
      });
      const response = await (holds ? spoil(route, items[0]?.device ?? "") : route.fetch());
      answers.push(response.status());
      await released;
      await route.fulfill({ response });
    });
    await context.setOffline(false);
    await expect.poll(() => answers).toEqual([status, status]);
    const sent = [...held.keys()].sort((a) => (before.get(a) === first ? -1 : 1));
    expect(sent.map((key) => before.get(key)).sort()).toEqual(["unconfirmed", "waiting"]);
    const marked = await itemsOf(page);
    expect(marked.map((item) => item.status).sort()).toEqual([
      ...Array(2).fill("unconfirmed"),
      ...Array(4).fill("waiting"),
    ]);
    held.get(sent[0] ?? "")?.();
    await seen(page);
    held.get(sent[1] ?? "")?.();
    await rests(page);
    const expected = JSON.parse(disk);
    for (const item of expected.items)
      if (dropped && item.key === sent[1]) item.status = "unconfirmed";
    expect(JSON.parse(await diskOf(page))).toEqual(expected);
    expect(answers).toHaveLength(2);
    expect([await countOf("lia"), await countOf("beto")]).toEqual([lia, beto]);

    await back(page);
    await expect.poll(() => itemsOf(page), slow).toEqual([]);
    expect(answers).toEqual([status, status, ...Array(6).fill(201)]);
    expect(await countOf("lia")).toEqual({ notes: lia.notes + 6, receipts: lia.receipts + 6 });
    expect(await countOf("beto")).toEqual(beto);
  });

for (const { how, late = false, stays = false, taken = false, close, back } of ways)
  test(`CA6, CA10 e F01-B9 • 2 de 6 recibos no caminho, ${how}: nada novo sai, nada em nome de Beto, e Lia envia o resto depois`, async ({
    page,
    context,
  }) => {
    await freeze(context, new Date());
    await open(page, "beto");
    await listed(page);
    await leave(page);
    await enter(page, "lia");
    await createPhrase(page, "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page);
    const [lia, beto] = [await countOf("lia"), await countOf("beto")];
    await context.setOffline(true);
    for (let order = 1; order <= 6; order += 1) {
      await write(page, `Segredo de Lia ${order}`);
      await expect(saved(page)).toBeVisible();
    }
    await go(page, "#/anotar", "O que vai anotar?");

    const keys: (string | undefined)[] = [];
    context.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/notes"))
        keys.push(request.headers()["idempotency-key"]);
    });
    const answers: number[] = [];
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await context.route("**/api/notes", async (route) => {
      const response = await route.fetch();
      answers.push(response.status());
      if (answers.length <= 2) await released;
      await route.fulfill({ response });
    });
    // Faltam 10 segundos para o prazo.
    if (late) await context.clock.fastForward(almost);
    await context.setOffline(false);
    await expect.poll(() => answers).toEqual([201, 201]);
    const disk = await diskOf(page);
    expect((await itemsOf(page)).map(({ status }) => status).sort()).toEqual([
      ...Array(2).fill("unconfirmed"),
      ...Array(4).fill("waiting"),
    ]);

    await close(page);
    if (!stays) await hides(page, secrets);
    release();
    await rests(page);
    expect(keys).toHaveLength(2);
    expect(await diskOf(page)).toBe(disk);
    expect(await countOf("beto")).toEqual(beto);
    expect(await countOf("lia")).toEqual({ notes: lia.notes + 2, receipts: lia.receipts + 2 });
    if (!stays) await hides(page, secrets);

    if (taken) {
      await go(page, "#/registros", "Meus registros");
      await hides(page, secrets);
      await leave(page);
    }
    if (back) await back(page);
    else await comeIn(page, "lia");
    await expect.poll(() => itemsOf(page), slow).toEqual([]);
    expect(answers.toSorted()).toEqual([200, 200, 201, 201, 201, 201, 201, 201]);
    expect(new Set(keys).size).toBe(6);
    expect(await countOf("lia")).toEqual({ notes: lia.notes + 6, receipts: lia.receipts + 6 });
    expect(await countOf("beto")).toEqual(beto);
  });
