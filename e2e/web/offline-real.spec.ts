import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type BrowserContext, expect, type Page } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { diskOf, itemsOf, origins, phrases, test, wipe } from "./device.js";
import {
  button,
  comeBack,
  field,
  go,
  isLost,
  lines,
  lost,
  phrase,
  ready,
  received,
  saved,
  slow,
  spot,
  texts,
  title,
  write,
} from "./screen.js";
import {
  accountOf,
  countOf,
  enter,
  holdAnswer,
  isFree,
  open,
  query,
  startApp,
  unlock,
  type Who,
} from "./server.js";

// A fila do aparelho com a API e o banco de verdade. A hora do aparelho é a do teste. A chegada às
// 00h03 é simulada: a anotação já gravada envelhece no banco entre a resposta perdida e a repetição.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Receipt = components["schemas"]["Receipt"];

const late = (page: Page) => page.getByText("Falta enviar à gestão");
const doubtful = (page: Page) => page.getByText("Envio sem confirmação");
const sendNow = (page: Page) => button(page, "Enviar agora");

/** Dez minutos antes da virada do dia, no fuso da fazenda. */
const evening = new Date("2026-06-08T23:50:00-03:00");
const afterMidnight = "2026-06-09T03:03:00.000Z";

/** Cada pedido de escrita que sai desta tela, com a chave de envio e o conteúdo. */
function watch(page: Page) {
  const calls: { path: string; key: string | undefined; body: string | null }[] = [];
  page.on("request", (request) => {
    const path = `${request.method()} ${new URL(request.url()).pathname}`;
    if (!path.includes("/api/")) return;
    calls.push({ path, key: request.headers()["idempotency-key"], body: request.postData() });
  });
  return {
    calls,
    writes: () => calls.filter(({ path }) => path === "POST /api/notes"),
  };
}

/** A única anotação do disco. */
async function kept(page: Page) {
  const [item, ...others] = await itemsOf(page);
  if (!item || others.length) throw new Error("Era para haver uma anotação no aparelho.");
  return item;
}

/** Na anotação gravada por último, a chegada passa a ser a da virada do dia. */
async function age(key: string) {
  const rows = await query(
    `WITH sent AS (
       UPDATE commands SET received_at = $2 WHERE idempotency_key = $1 RETURNING record_id
     )
     UPDATE notes SET received_at = $2 FROM sent WHERE id = sent.record_id RETURNING id`,
    [key, afterMidnight],
  );
  expect(rows).toHaveLength(1);
}

/** Salvar com dois toques seguidos, no dedo ou no mouse. */
async function pressTwice(page: Page, touch: boolean) {
  if (!touch) return button(page, "Salvar").dblclick();
  const box = await button(page, "Salvar").boundingBox();
  if (!box) throw new Error("Salvar não está na tela.");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

for (const [origin, viewport, touch] of origins) {
  for (const who of ["lia", "gestao"] as const) {
    test.describe(`${origin}, ${who === "lia" ? "equipe" : "gestão"}`, () => {
      test.use({ viewport, hasTouch: touch, isMobile: touch });

      test("CA1, CA2 e CA3 • salva sem sinal às 23h58, fecha, reabre e chega uma vez, às 00h03", async ({
        page,
        context,
      }) => {
        await context.clock.install({ time: evening });
        await open(page, who);
        await expect(ready(page)).toBeVisible(slow);
        const before = await countOf(who);
        const added = async () => {
          const { notes, receipts } = await countOf(who);
          return [notes - before.notes, receipts - before.receipts];
        };

        // CA1: sem sinal, gira no meio do texto e toca duas vezes.
        await context.setOffline(true);
        await context.clock.fastForward("08:00");
        await go(page, "#/anotar/livre", "O que aconteceu?");
        await field(page).fill(lines);
        await page.setViewportSize({ width: viewport.height, height: viewport.width });
        await expect(field(page)).toHaveValue(lines);
        await button(page, "Salvar").scrollIntoViewIfNeeded();
        await pressTwice(page, touch);
        await expect(saved(page)).toBeVisible();
        await expect(page.getByText(`Salva no ${origin}`)).toHaveCount(1);
        await expect(late(page)).toBeVisible();
        await expect(page.getByText("8 de junho · 23h58")).toBeVisible();
        await expect(field(page)).toHaveCount(0);
        const { key, status } = await kept(page);
        expect(status).toBe("waiting");
        expect(await added()).toEqual([0, 0]);
        await page.close();

        // CA2: outra janela, ainda sem sinal. Só a frase abre.
        const again = await context.newPage();
        const { calls, writes } = watch(again);
        await again.goto("/");
        await unlock(again, who);
        await go(again, "#/registros", "Meus registros");
        await expect(texts(again)).toHaveText([lines]);
        expect(await texts(again).innerText()).toBe(lines);
        await sendNow(again).click();
        await expect(again.getByText("O sistema não respondeu")).toBeVisible();
        await expect(late(again)).toBeVisible();
        expect((await kept(again)).key).toBe(key);
        expect(writes()).toEqual([]);

        // Interrupção antes de gravar: o pedido sai do aparelho e não chega ao servidor.
        await context.clock.fastForward("05:00");
        await again.route("**/api/notes", (route) => route.abort(), { times: 1 });
        calls.length = 0;
        await context.setOffline(false);
        await expect(doubtful(again)).toBeVisible();
        // Só depois do envio a equipe relê os próprios lançamentos. A gestão não pede nada aqui.
        const order = ["GET /api/session", "POST /api/notes"];
        if (who === "lia") order.push("POST /api/entries/search");
        // Esta abertura foi sem sinal: a lista de destinos que faltou vem uma vez, ao lado do envio.
        const places = "POST /api/options/search";
        const paths = () => calls.map(({ path }) => path);
        await expect.poll(() => paths().filter((path) => path !== places)).toEqual(order);
        await expect.poll(() => paths().filter((path) => path === places)).toHaveLength(1);
        expect(paths()[0]).toBe("GET /api/session");
        expect(await added()).toEqual([0, 0]);

        // CA3: o servidor grava e a resposta se perde.
        const first = await holdAnswer(again, "/api/notes");
        await sendNow(again).click();
        expect(await first.status).toBe(201);
        expect(await added()).toEqual([1, 1]);
        await age(key);
        await first.lose();
        await expect(doubtful(again)).toBeVisible();
        await expect(sendNow(again)).toBeEnabled();
        await expect(again.getByText("Recebida")).toHaveCount(0);
        expect((await kept(again)).status).toBe("unconfirmed");

        // O sinal cai e volta: a repetição sai sozinha e também se perde.
        const second = await holdAnswer(again, "/api/notes");
        await context.setOffline(true);
        await context.setOffline(false);
        expect(await second.status).toBe(200);
        await second.lose();
        await expect(doubtful(again)).toBeVisible();
        await expect(texts(again)).toHaveText([lines]);

        // Reabrir com sinal termina o envio. Só agora o texto sai do aparelho.
        const answer = again.waitForResponse("**/api/notes");
        await again.reload();
        expect((await answer).status()).toBe(200);
        expect(((await (await answer).json()) as Receipt).receivedAt).toBe(afterMidnight);
        await expect(again.getByText("8 de junho às 23h58")).toBeVisible();
        await expect(received(again)).toHaveText("Recebida no Diário em 9 de junho, às 00h03");
        await expect(texts(again)).toHaveCount(0);
        await expect.poll(() => itemsOf(again)).toEqual([]);
        expect(await added()).toEqual([1, 1]);
        const body = JSON.stringify({ text: lines, occurredAt: "" });
        expect(new Set(writes().map(({ key }) => key))).toEqual(new Set([key]));
        expect(new Set(writes().map(({ body }) => body)).size).toBe(1);
        const { text, occurredAt } = JSON.parse(writes()[0]?.body ?? body);
        expect(text).toBe(lines);
        expect(occurredAt).toMatch(/^2026-06-09T02:58/);

        await again.getByRole("link", { name: "Ver no Diário" }).click();
        const reading = again.getByRole("article");
        await expect(reading.getByText("Consertar a porteira do pasto 3")).toBeVisible();
        await expect(reading).toContainText("23h58");
        await expect(reading).toContainText("00h03");
      });
    });
  }
}

test("CA6 e SI 8 • sessão vencida, encerrada ou aparelho retirado: nenhum texto sai, e a anotação fica", async ({
  page,
  context,
}) => {
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const before = await countOf("lia");
  await context.setOffline(true);
  await write(page, lines);
  await expect(late(page)).toBeVisible();
  const { device, key } = await kept(page);
  const disk = await diskOf(page);
  const { calls } = watch(page);
  const denied = async () => {
    await context.setOffline(false);
    await expect(page.getByText("Entre de novo para enviar")).toBeVisible();
    const checked = calls.length;
    await sendNow(page).click();
    await expect.poll(() => calls.length).toBeGreaterThan(checked);
    await expect(page.getByText("Entre de novo para enviar")).toBeVisible();
    expect(new Set(calls.map(({ path }) => path))).toEqual(new Set(["GET /api/session"]));
    expect(await diskOf(page)).toBe(disk);
    expect(await countOf("lia")).toEqual(before);
    await expect(texts(page)).toHaveText([lines]);
  };
  for (const change of [
    "UPDATE sessions SET expires_at = now() WHERE device_id = $1 RETURNING device_id",
    "UPDATE sessions SET revoked_at = now() WHERE device_id = $1 RETURNING device_id",
    "UPDATE devices SET revoked_at = now() WHERE id = $1 RETURNING id",
  ]) {
    expect(await query(change, [device])).toHaveLength(1);
    await context.setOffline(true);
    await page.goto("/");
    await unlock(page, "lia");
    await go(page, "#/registros", "Meus registros");
    calls.length = 0;
    await denied();
  }

  // Entrar de novo dá outro aparelho. O cofre antigo só se lê, com a frase dele.
  await button(page, "Entrar").click();
  await enter(page, "lia");
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible(slow);
  await phrase(page).fill(phrases.lia);
  await button(page, "Guardar e continuar").click();
  await expect(title(page, "Meus registros")).toBeVisible(slow);
  await expect(page.getByText("Há anotações de um acesso anterior deste aparelho")).toBeVisible();
  await expect(page.getByText("Nada esperando envio")).toHaveCount(0);
  await phrase(page).fill(phrases.lia);
  await button(page, "Abrir").click();
  await expect(texts(page)).toHaveText([lines], slow);
  await expect(page.getByText("Guardada em um acesso anterior deste aparelho")).toBeVisible();
  await expect(sendNow(page)).toHaveCount(0);
  await write(page, "Sal no cocho.");
  await expect(received(page)).toBeVisible();
  expect(await kept(page)).toMatchObject({ key, device, status: "waiting" });
  expect(await countOf("lia")).toEqual({
    notes: before.notes + 1,
    receipts: before.receipts + 1,
  });
});

test("CA10 • acesso encerrado entre a conferência e a escrita: o servidor recusa e a anotação fica", async ({
  page,
  context,
}) => {
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const before = await countOf("lia");
  await context.setOffline(true);
  await write(page, lines);
  await expect(late(page)).toBeVisible();
  const { device, key } = await kept(page);
  await page.route(
    "**/api/notes",
    async (route) => {
      await query("UPDATE sessions SET revoked_at = now() WHERE device_id = $1", [device]);
      await route.continue();
    },
    { times: 1 },
  );
  const answer = page.waitForResponse("**/api/notes");
  await context.setOffline(false);
  expect((await answer).status()).toBe(401);
  await expect(title(page, "Entrar")).toBeVisible();
  await expect.poll(async () => (await kept(page)).status).toBe("waiting");
  expect(await countOf("lia")).toEqual(before);

  // A autora entra de novo, e a mesma anotação sai uma vez.
  const { writes } = watch(page);
  await enter(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(writes().map((call) => call.key)).toEqual([key]);
  expect(await countOf("lia")).toEqual({
    notes: before.notes + 1,
    receipts: before.receipts + 1,
  });
});

test("CA11 • respostas invertidas e a segunda sem versão: só a segunda fica sem confirmação", async ({
  page,
  context,
}) => {
  await context.clock.install({ time: new Date("2026-06-08T23:56:00-03:00") });
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const before = await countOf("lia");
  await context.setOffline(true);
  const [first, second] = ["Consertar a porteira do pasto 3.", "Orçamento de R$ 80."] as const;
  await write(page, first);
  await expect(late(page)).toBeVisible();
  await context.clock.fastForward("02:00");
  await write(page, second);
  await expect(late(page)).toBeVisible();
  await go(page, "#/registros", "Meus registros");
  await expect(texts(page)).toHaveText([second, first]);

  const arrivals: string[] = [];
  const written: Receipt[] = [];
  let overtake = () => {};
  const overtaken = new Promise<void>((resolve) => {
    overtake = resolve;
  });
  await page.route("**/api/notes", async (route) => {
    const { text } = JSON.parse(route.request().postData() ?? "") as { text: string };
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    const receipt = (await response.json()) as Receipt;
    if (text === first) {
      await overtaken;
      await route.fulfill({ response });
    } else {
      written.push(receipt);
      const { version: _, ...rest } = receipt;
      await route.fulfill({ response, json: rest });
    }
  });
  page.on("requestfinished", (request) => {
    if (!request.url().endsWith("/api/notes")) return;
    arrivals.push(JSON.parse(request.postData() ?? "").text);
    overtake();
  });
  await context.clock.fastForward("05:00");
  await context.setOffline(false);
  await expect(received(page)).toHaveCount(1);
  await expect(texts(page)).toHaveText([second]);
  await expect(doubtful(page)).toBeVisible();
  expect(arrivals).toEqual([second, first]);
  const { key, status } = await kept(page);
  expect(status).toBe("unconfirmed");
  const total = { notes: before.notes + 2, receipts: before.receipts + 2 };
  expect(await countOf("lia")).toEqual(total);

  await page.unroute("**/api/notes");
  await age(key);
  const { writes } = watch(page);
  const answer = page.waitForResponse("**/api/notes");
  await sendNow(page).click();
  expect((await answer).status()).toBe(200);
  expect(await (await answer).json()).toEqual({ ...written[0], receivedAt: afterMidnight });
  await expect(received(page)).toHaveCount(2);
  await expect(received(page).first()).toHaveText("Recebida no Diário em 9 de junho, às 00h03");
  await expect(texts(page)).toHaveCount(0);
  await expect.poll(() => itemsOf(page)).toEqual([]);
  expect(writes().map((call) => call.key)).toEqual([key]);
  expect(await countOf("lia")).toEqual(total);
});

for (const place of ["Meus registros", "Confirmação"] as const)
  for (const signal of [false, true])
    test(`CA3 e B7 • o navegador apaga a guarda com 1 pendência, ${signal ? "com" : "sem"} sinal. ${place}: 0 “Recebida”, e o texto fica`, async ({
      page,
      context,
    }) => {
      await open(page, "lia");
      await expect(ready(page)).toBeVisible(slow);
      const before = await countOf("lia");
      await context.setOffline(true);
      await write(page, lines);
      await expect(late(page)).toBeVisible();
      if (place === "Meus registros") await go(page, "#/registros", place);
      const { writes } = watch(page);
      const arrivals = await spot(page, "Recebida");
      await wipe(page);
      if (signal) await context.setOffline(false);
      await comeBack(page);
      const isTold = async () => {
        await isLost(page);
        await expect(texts(page)).toHaveText([lines]);
        expect(await texts(page).innerText()).toBe(lines);
        for (const gone of [late(page), sendNow(page), saved(page), page.getByText(/^Salva no/)])
          await expect(gone).toHaveCount(0);
      };
      await isTold();

      // Conferir no Diário e voltar não apaga o texto.
      await go(page, "#/diario", "Diário");
      await go(page, "#/registros", "Meus registros");
      await isTold();
      expect(await arrivals()).toBe(0);
      expect(writes()).toEqual([]);
      expect(await countOf("lia")).toEqual(before);
    });

for (const [what, storage] of [
  ["a guarda", "indexeddb"],
  ["a guarda e o aplicativo", "indexeddb,service_workers,cache_storage"],
] as const)
  test(`CA1, CA2 e B7 • o navegador apaga ${what}: a seguinte só se confirma depois do preparo, e abre ao reabrir`, async ({
    launch,
  }) => {
    const first = (context: BrowserContext) => context.pages()[0] ?? context.newPage();
    let context = await launch();
    let page = await first(context);
    await open(page, "lia");
    await expect(ready(page)).toBeVisible(slow);
    const before = await countOf("lia");
    await context.setOffline(true);
    await write(page, lines);
    await expect(late(page)).toBeVisible();
    await go(page, "#/anotar", "O que vai anotar?");
    await go(page, "#/anotar/livre", "O que aconteceu?");
    await wipe(page, storage);
    const second = "Vacina do lote 4.";
    await field(page).fill(second);
    await button(page, "Salvar").click();
    await expect(page.getByRole("alert")).toContainText("Este aparelho ainda não está pronto");
    await expect(field(page)).toHaveValue(second);
    await expect(saved(page)).toHaveCount(0);
    await expect(ready(page)).toHaveCount(0);
    expect(await itemsOf(page)).toEqual([]);

    await context.setOffline(false);
    await button(page, "Preparar este aparelho").click();
    await enter(page, "lia");
    await expect(title(page, "Crie a frase deste aparelho")).toBeVisible(slow);
    await phrase(page).fill(phrases.lia);
    await button(page, "Guardar e continuar").click();
    await expect(field(page)).toHaveValue(second, slow);
    await expect(ready(page)).toBeVisible(slow);
    await context.setOffline(true);
    await button(page, "Tentar de novo").or(button(page, "Salvar")).click();
    await expect(saved(page)).toBeVisible();
    await expect(late(page)).toBeVisible();
    await go(page, "#/registros", "Meus registros");
    await expect(texts(page)).toHaveText([lines, second]);
    await expect(lost(page)).toHaveCount(1);
    const { key } = await kept(page);

    // Todo o navegador fecha e abre sem sinal. O que foi confirmado está lá.
    context = await launch();
    await context.setOffline(true);
    page = await first(context);
    await page.goto("/");
    await unlock(page, "lia");
    await go(page, "#/registros", "Meus registros");
    await expect(texts(page)).toHaveText([second]);
    await expect(late(page)).toBeVisible();
    expect((await kept(page)).key).toBe(key);
    expect(await countOf("lia")).toEqual(before);
  });

test("CA3 e B7 • o recibo que outra aba recebeu diz “Recebida”, e a que sumiu com a guarda não", async ({
  page,
  context,
}) => {
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const before = await countOf("lia");
  await context.setOffline(true);
  const [first, second] = ["Consertar a porteira do pasto 3.", "Orçamento de R$ 80."] as const;
  for (const text of [first, second]) {
    await write(page, text);
    await expect(late(page)).toBeVisible();
  }
  await go(page, "#/registros", "Meus registros");
  await expect(texts(page)).toHaveText([second, first]);

  // Esta aba não alcança o servidor. A outra entrega a primeira, e a segunda se perde no caminho.
  await page.route("**/api/**", (route) => route.abort());
  const other = await context.newPage();
  await other.route("**/api/notes", (route) =>
    route.request().postDataJSON().text === second ? route.abort() : route.continue(),
  );
  await context.setOffline(false);
  await other.goto("/#/registros");
  await expect(received(other)).toHaveCount(1);
  await expect(texts(other)).toHaveText([second]);
  await expect(doubtful(other)).toBeVisible();
  const arrived = (page: Page) => page.getByText("Recebida", { exact: true });
  for (const tab of [page, other]) {
    await expect(arrived(tab)).toHaveCount(1);
    await expect(texts(tab)).toHaveText([second]);
    await expect(lost(tab)).toHaveCount(0);
  }
  const total = { notes: before.notes + 1, receipts: before.receipts + 1 };
  expect(await countOf("lia")).toEqual(total);

  await wipe(page);
  for (const tab of [page, other]) {
    await comeBack(tab);
    await expect(lost(tab)).toHaveCount(1);
    await expect(texts(tab)).toHaveText([second]);
    await expect(arrived(tab)).toHaveCount(1);
  }
  expect(await countOf("lia")).toEqual(total);
});

test("SI 3 • a senha de verdade não serve de frase, e a recusa não fala com o servidor", async ({
  page,
}) => {
  const { password } = await accountOf("lia");
  await page.goto("/");
  await enter(page, "lia");
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible(slow);
  const { calls } = watch(page);
  const spaced = `${password.slice(0, 5)} ${password.slice(5)}`;
  const accented = password.replace(/[aeiou]/i, (letter) => `${letter}\u0301`);
  for (const same of [password, password.toUpperCase(), spaced, accented]) {
    await phrase(page).fill(same);
    await button(page, "Guardar e continuar").click();
    await expect(page.getByText("A frase precisa ser diferente da sua senha.")).toBeVisible(slow);
  }
  expect(calls).toEqual([]);
  expect(JSON.parse(await diskOf(page))).toEqual({ vaults: [], items: [] });
});

/** Todas as formas em que o texto ficaria legível, ou quase, em um arquivo. */
function traces(value: string | Buffer) {
  const forms = Buffer.isBuffer(value)
    ? [value]
    : (["utf8", "utf16le", "latin1"] as const).map((form) => Buffer.from(value, form));
  return forms.flatMap((bytes) => {
    const hex = bytes.toString("hex");
    // O começo do base64 muda com a posição. As pontas, que dependem dos vizinhos, saem.
    const base64 = [0, 1, 2].map((shift) =>
      Buffer.concat([Buffer.alloc(shift), bytes])
        .toString("base64")
        .slice(shift ? 4 : 0)
        .replace(/=+$/, "")
        .slice(0, -1),
    );
    const web = base64.map((text) => text.replaceAll("+", "-").replaceAll("/", "_"));
    return [bytes, ...[hex, hex.toUpperCase(), ...base64, ...web].map((text) => Buffer.from(text))];
  });
}

/** Em quais arquivos do perfil cada segredo aparece. */
async function search(folder: string, secrets: Record<string, string | Buffer>) {
  const wanted = Object.entries(secrets).map(([name, value]) => ({ name, forms: traces(value) }));
  const found: Record<string, string[]> = {};
  let files = 0;
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    files += 1;
    const path = join(entry.parentPath, entry.name);
    const content = await readFile(path);
    for (const { name, forms } of wanted)
      if (forms.some((form) => content.includes(form)))
        found[name] = [...(found[name] ?? []), path.slice(folder.length + 1)];
  }
  return { found, files };
}

test("CA8 e SI 1 • com o navegador fechado, nenhum arquivo mostra texto, hora, frase, senha ou chave", async ({
  launch,
  folder,
}) => {
  const context = await launch();
  const page = context.pages()[0] ?? (await context.newPage());
  const keys: Buffer[] = [];
  await context.exposeBinding("noteKey", (_, bytes: number[]) => keys.push(Buffer.from(bytes)));
  await context.addInitScript(() => {
    const { generateKey } = SubtleCrypto.prototype;
    SubtleCrypto.prototype.generateKey = async function (this: SubtleCrypto, ...values: unknown[]) {
      const key = await Reflect.apply(generateKey, this, values);
      const raw = await this.exportKey("raw", key);
      const { noteKey } = window as unknown as { noteKey: (bytes: number[]) => Promise<void> };
      await noteKey([...new Uint8Array(raw)]);
      return key;
    } as typeof generateKey;
  });
  const sessions = new Map<string, string>();
  page.on("response", async (response) => {
    if (!response.url().endsWith("/api/session") || !response.ok()) return;
    const { csrf, queueKey } = (await response.json()) as components["schemas"]["Session"];
    sessions.set(csrf, queueKey);
  });
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await context.setOffline(true);
  await write(page, lines);
  await expect(late(page)).toBeVisible();
  const shown = await page.evaluate(() => document.querySelector("time")?.dateTime ?? "");
  await go(page, "#/registros", "Meus registros");
  const occurredAt = await page.locator("time").first().getAttribute("datetime");
  expect(shown).toBe("");
  // Um texto que ninguém salvou também não pode ficar para trás.
  await go(page, "#/anotar/livre", "O que aconteceu?");
  await field(page).fill("Rascunho do trinco novo");

  const publicFiles = await page.evaluate(async () => {
    const names = await caches.keys();
    const kept = await Promise.all(
      names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)),
    );
    return kept.flat().map((url) => new URL(url).pathname);
  });
  const worker = await readFile("dist/web/worker.js", "utf8");
  const listed = JSON.parse(worker.match(/const files = (\[.*\]);/)?.[1] ?? "[]") as string[];
  expect(publicFiles.sort()).toEqual(listed.sort());

  // O controle fica em outro banco do mesmo perfil, sem cifra, para provar que a busca acha.
  const control = {
    texto: "Controle do curral 7",
    acento: "Lição do galpão 7 ✓",
    base64: Buffer.from("Controle da tulha 7").toString("base64"),
    hexadecimal: Buffer.from("Controle da horta 7").toString("hex"),
  };
  await page.evaluate(
    (control) =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open("controle");
        request.onupgradeneeded = () => request.result.createObjectStore("items").add(control, 1);
        request.onsuccess = () => resolve();
      }),
    control,
  );
  const { password } = await accountOf("lia");
  const [csrf, queueKey] = [...sessions][0] ?? ["", ""];
  expect([keys.length, sessions.size, occurredAt?.length]).toEqual([1, 1, 24]);
  // O número do aparelho fica à vista no cofre, como no ADR 003. Sozinho, ele não abre nada.
  const cookies = (await context.cookies()).filter(({ name }) => name !== "farm_device");
  expect(cookies.map(({ name }) => name)).toEqual(["farm_session"]);
  await context.close();

  const [firstLine = "", secondLine = ""] = lines.split("\n");
  const { found, files } = await search(folder, {
    controleTexto: control.texto,
    controleAcento: control.acento,
    controleBase64: "Controle da tulha 7",
    controleHexadecimal: "Controle da horta 7",
    primeiraLinha: firstLine,
    segundaLinha: secondLine,
    pedaço: "porteira do pasto",
    rascunho: "Rascunho do trinco",
    hora: occurredAt ?? "",
    horaEmNúmero: String(Date.parse(occurredAt ?? "")),
    frase: phrases.lia,
    senha: password,
    csrf,
    queueKey,
    queueKeyAberta: Buffer.from(queueKey, "base64url"),
    chaveDeDados: keys[0] ?? "",
    ...Object.fromEntries(cookies.map(({ name, value }) => [name, value])),
  });
  expect(files).toBeGreaterThan(20);
  expect(Object.keys(found).sort()).toEqual([
    "controleAcento",
    "controleBase64",
    "controleHexadecimal",
    "controleTexto",
  ]);

  // Só a autora recupera, no mesmo perfil e sem sinal.
  const again = await launch();
  await again.setOffline(true);
  const reopened = again.pages()[0] ?? (await again.newPage());
  await reopened.goto("/");
  await unlock(reopened, "lia");
  await go(reopened, "#/registros", "Meus registros");
  await expect(texts(reopened)).toHaveText([lines]);
});

test.describe("servidor que sai do ar de verdade", () => {
  const { origin, port, databasePort } = settings("local");
  test.use({ baseURL: origin });

  test("CA12, CA2 e M6 • fecha o navegador, relê uma, salva outra, atualiza e entrega no dia seguinte", async ({
    launch,
    folder,
  }) => {
    test.setTimeout(240_000);
    const place = join(folder, "servidor");
    await cp(resolve("dist"), join(place, "dist"), { recursive: true });
    const first = (context: BrowserContext) => context.pages()[0] ?? context.newPage();
    const who: Who = "lia";
    let app: Awaited<ReturnType<typeof startApp>> | undefined = await startApp(place);
    try {
      let context = await launch();
      let page = await first(context);
      await open(page, who, join(place, ".pg/local"));
      await expect(ready(page)).toBeVisible(slow);
      await app.stop();
      app = undefined;
      expect(await Promise.all([port, databasePort].map(isFree))).toEqual([true, true]);
      await write(page, lines);
      await expect(late(page)).toBeVisible();

      // Todo o navegador fecha. O servidor continua fora.
      context = await launch();
      page = await first(context);
      await page.goto("/");
      await unlock(page, who);
      await go(page, "#/registros", "Meus registros");
      await expect(texts(page)).toHaveText([lines]);
      const second = "Vacina do lote 4.";
      await write(page, second);
      await expect(late(page)).toBeVisible();
      await go(page, "#/registros", "Meus registros");
      await expect(page.getByText("Falta enviar 2 anotações")).toBeVisible();
      const waiting = await diskOf(page);

      // Chega outra versão do aplicativo. Ela só entra depois que todas as abas fecham.
      const file = join(place, "dist/web/worker.js");
      const newer = (await readFile(file, "utf8")).replace(/version = "\w+"/, 'version = "nova"');
      await writeFile(file, newer);
      app = await startApp(place);
      const versions = () => page.evaluate(() => caches.keys());
      const next = () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.waiting?.state;
        });
      const quiet = (context: BrowserContext) =>
        context.route("**/api/**", (route) => route.abort());
      context = await launch();
      await quiet(context);
      page = await first(context);
      await page.goto("/");
      // Fechar o navegador no meio da instalação deixaria a versão nova para a vez seguinte.
      await expect.poll(next, slow).toBe("installed");
      await expect.poll(versions).toContain("aplicativo-nova");
      expect(await versions()).toHaveLength(2);
      context = await launch();
      await quiet(context);
      page = await first(context);
      await page.goto("/");
      await expect.poll(versions).toEqual(["aplicativo-nova"]);
      await unlock(page, who);
      await go(page, "#/registros", "Meus registros");
      await expect(texts(page)).toHaveText([second, lines]);
      expect(await diskOf(page)).toBe(waiting);

      // No dia seguinte o servidor responde, e uma das respostas se perde.
      context = await launch();
      await context.clock.install({ time: Date.now() + 24 * 3_600_000 });
      page = await first(context);
      const { writes } = watch(page);
      const answers: number[] = [];
      let lost = false;
      await page.route("**/api/notes", async (route) => {
        const response = await route.fetch();
        answers.push(response.status());
        const lose = !lost;
        lost = true;
        await (lose ? route.abort() : route.fulfill({ response }));
      });
      await page.goto("/#/registros");
      await enterIfAsked(page, who, join(place, ".pg/local"));
      await expect(page.getByText("Falta enviar 1 anotação")).toBeVisible(slow);
      await expect(doubtful(page)).toBeVisible();
      await sendNow(page).click();
      await expect(received(page)).toHaveCount(2);
      await expect.poll(() => itemsOf(page)).toEqual([]);
      expect(answers).toEqual([201, 201, 200]);
      expect(new Set(writes().map(({ key }) => key)).size).toBe(2);
      await go(page, "#/diario", "Diário");
      await expect(page.getByText("2 anotações")).toBeVisible();
    } finally {
      await app?.stop();
    }
  });
});

/** O servidor pode ter ficado fora por mais tempo que o acesso. */
async function enterIfAsked(page: Page, who: Who, directory: string) {
  const asked = title(page, "Entrar");
  await expect(asked.or(title(page, "Meus registros"))).toBeVisible();
  if (await asked.isVisible()) await enter(page, who, directory);
}
