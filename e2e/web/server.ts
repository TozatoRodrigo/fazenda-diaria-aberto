import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import { expect, type Page, type Response } from "@playwright/test";
import pg from "pg";
import { settings } from "../../infra/settings.js";
import { phrases } from "./device.js";
import { people } from "./farm.js";
import { leave } from "./screen.js";

// A API e o banco de verdade. As contas são inventadas pela própria API em cada cópia.

export type Who = "lia" | "beto" | "gestao";
type Account = { identifier: string; password: string; totpSecret?: string };

const button = (page: Page, name: string) => page.getByRole("button", { name });
const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

/** A senha é lida na hora do teste e fica só na memória. */
export async function accountOf(who: string, directory = settings("e2e").directory) {
  const { accounts } = JSON.parse(await readFile(join(directory, "contas.json"), "utf8"));
  const account = (accounts as Account[]).find(({ identifier }) => identifier === who);
  if (!account) throw new Error(`A API não criou a conta ${who}.`);
  return account;
}

/** Consulta ou altera o banco dos testes, para o que a API não faz sob comando. */
export async function query<Row extends pg.QueryResultRow>(sql: string, values: unknown[] = []) {
  const { directory, databasePort: port, host } = settings("e2e");
  const { PGPASSWORD } = parseEnv(await readFile(join(directory, ".env"), "utf8"));
  const client = new pg.Client({
    host,
    port,
    user: "app",
    password: PGPASSWORD,
    database: "postgres",
  });
  await client.connect();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** Notas e recibos de uma pessoa no banco. */
export async function countOf(who: Who) {
  const [row] = await query<{ notes: number; receipts: number }>(
    `SELECT (SELECT count(*)::int FROM notes WHERE author_id = u.id) AS notes,
            (SELECT count(*)::int FROM commands WHERE actor_id = u.id) AS receipts
       FROM users u WHERE identifier = $1`,
    [who],
  );
  if (!row) throw new Error(`Falta a conta ${who} no banco.`);
  return row;
}

/** Uma palavra só de letras, que nenhuma outra anotação do banco tem. */
export const inventWord = () =>
  `z${randomUUID().replaceAll("-", "").slice(0, 12)}`.replace(/\d/g, (digit) =>
    "ghijklmnop".charAt(Number(digit)),
  );

/** Anotações que já estavam no banco, com a hora e a chegada que o teste pede. */
export const keepNotes = async (
  who: Who,
  notes: { occurredAt: string; receivedAt?: string; text: string }[],
) => {
  const rows = await query<{ id: string }>(
    `INSERT INTO notes (author_id, occurred_at, received_at, text)
     SELECT users.id, note.occurred, note.received, note.text
       FROM users, unnest($2::timestamptz[], $3::timestamptz[], $4::text[])
         AS note(occurred, received, text)
      WHERE identifier = $1 RETURNING id`,
    [
      who,
      notes.map(({ occurredAt }) => occurredAt),
      notes.map(({ occurredAt, receivedAt }) => receivedAt ?? occurredAt),
      notes.map(({ text }) => text),
    ],
  );
  expect(rows).toHaveLength(notes.length);
  return rows.map(({ id }) => id);
};

const period = () => Math.floor(Date.now() / 30_000);

/** Os seis dígitos que o aplicativo de códigos da gestão mostra em cada meio minuto. */
function codeAt(secret: string, counter: number) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((letter) => letters.indexOf(letter).toString(2).padStart(5, "0"));
  const bytes = bits.join("").match(/.{8}/g) ?? [];
  const moment = Buffer.alloc(8);
  moment.writeBigUInt64BE(BigInt(counter));
  const key = Buffer.from(bytes.map((byte) => Number.parseInt(byte, 2)));
  const hash = createHmac("sha1", key).update(moment).digest();
  const number = hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

/** Cada código vale uma vez. O seguinte ao de agora já vale e poupa parte da espera. */
export async function freshCode() {
  const { totpSecret = "" } = await accountOf("gestao");
  const [row] = await query<{ last: number }>(
    "SELECT coalesce(totp_counter, 0)::int AS last FROM users WHERE identifier = 'gestao'",
  );
  const counter = Math.max((row?.last ?? 0) + 1, period());
  await expect.poll(period, { timeout: 40_000 }).toBeGreaterThanOrEqual(counter - 1);
  return codeAt(totpSecret, counter);
}

export async function enter(page: Page, who: Who, directory?: string, code = "") {
  const { password } = await accountOf(who, directory);
  await page.getByLabel("Identificação").fill(who);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByLabel("Código da gestão").fill(code);
  await button(page, "Entrar").click();
}

/** No primeiro uso do aparelho, a tela pede a frase logo depois da senha. */
export async function createPhrase(page: Page, who: Who) {
  await expect(title(page, "Crie a frase deste aparelho")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Frase do aparelho", { exact: true }).fill(phrases[who]);
  await button(page, "Guardar e continuar").click();
  const home = title(page, who === "gestao" ? "Hoje" : "O que vai anotar?");
  await expect(home).toBeVisible({ timeout: 20_000 });
}

/** Outra pessoa entra no mesmo aparelho. Só na primeira vez dela a tela pede uma frase. */
export async function change(page: Page, who: Who, { known = false } = {}) {
  await leave(page);
  await enter(page, who, undefined, who === "gestao" ? await freshCode() : "");
  if (!known) return createPhrase(page, who);
  const home = title(page, who === "gestao" ? "Hoje" : "O que vai anotar?");
  await expect(home).toBeVisible({ timeout: 20_000 });
}

/** Prepara um aparelho novo com a conta da pessoa. */
export async function open(page: Page, who: Who, directory?: string) {
  await page.goto("/");
  await enter(page, who, directory, who === "gestao" ? await freshCode() : "");
  await createPhrase(page, who);
}

/** Abre sem sinal, só com o nome e a frase. A conta leva segundos com o computador ocupado. */
export async function unlock(page: Page, who: Who) {
  await expect(title(page, "Abrir sem sinal")).toBeVisible();
  await page.getByLabel("Seu nome no aplicativo").fill(people[who].person.alias);
  await page.getByLabel("Frase do aparelho", { exact: true }).fill(phrases[who]);
  await page.getByRole("button", { name: "Abrir", exact: true }).click();
  const home = title(page, who === "gestao" ? "Hoje" : "O que vai anotar?");
  await expect(home).toBeVisible({ timeout: 20_000 });
}

/** O servidor atende o próximo pedido na hora. A resposta fica no caminho até chegar ou se perder. */
export async function holdAnswer(page: Page, path: string) {
  const browser = await page.context().newCDPSession(page);
  const held = new Promise<{ requestId: string; responseStatusCode?: number }>((stop) =>
    browser.once("Fetch.requestPaused", stop),
  );
  const patterns = [{ urlPattern: `*${path}`, requestStage: "Response" as const }];
  await browser.send("Fetch.enable", { patterns });
  return {
    status: held.then(({ responseStatusCode }) => responseStatusCode),
    async arrive() {
      const { requestId } = await held;
      await browser.send("Fetch.continueRequest", { requestId });
      await browser.detach();
    },
    async lose() {
      const { requestId } = await held;
      await browser.send("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" });
      await browser.detach();
    },
  };
}

/** A resposta da API. A tela só lê o corpo de um aceite ou de uma regra da fazenda, e o navegador descarta os outros. */
export async function told(answer: Response) {
  const read = answer.ok() || [409, 410, 422].includes(answer.status());
  return { status: answer.status(), body: read ? await answer.json() : null };
}

/** O app em modo local, com banco próprio na pasta temporária. */
export async function startApp(folder: string) {
  const role = process.env.APP_ROLE ?? basename(process.cwd());
  const app = spawn(process.execPath, ["dist/server/infra/main.js"], {
    cwd: folder,
    env: { ...process.env, APP_MODE: "local", APP_ROLE: role, TMPDIR: folder },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: app.stdout });
  const ended = once(app, "exit");
  const says = (start: string) =>
    new Promise<void>((done, fail) => {
      lines.on("line", (line) => line.startsWith(start) && done());
      void ended.then(() =>
        fail(new Error("O app parou. Confira se as portas locais estão livres.")),
      );
    });
  await says("HTTP");
  return {
    async tell(order: "db:stop" | "db:start") {
      const done = says("PostgreSQL");
      app.stdin.write(`${order}\n`);
      await done;
    },
    async stop() {
      app.kill("SIGINT");
      await ended;
    },
  };
}

export const isFree = (port: number) =>
  new Promise<boolean>((answer) => {
    const probe = createServer().once("error", () => answer(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => answer(true)));
  });
