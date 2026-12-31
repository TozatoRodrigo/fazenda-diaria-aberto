import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { Secret, TOTP } from "otpauth";
import type { components } from "../contrato/generated.js";
import { openDatabase } from "../infra/database.js";
import { registerHealth } from "../infra/health.js";
import { createServer } from "../infra/http.js";
import { settings } from "../infra/settings.js";
import { registerApi } from "./index.js";

type Config = ReturnType<typeof settings> & Pick<Parameters<typeof registerApi>[2], "forecast">;
type Database = Awaited<ReturnType<typeof openDatabase>>;
type Session = components["schemas"]["Session"];
const people = ["lia", "beto", "gestao"] as const;
type Person = (typeof people)[number];
type Account = { identifier: string; password: string; totpSecret?: string };
type Send = { body?: unknown; headers?: Record<string, string> };

// Porta e pasta próprias, dentro da faixa do papel, para o arquivo de teste não depender dos outros.
export function isolatedConfig(offset: 4 | 6 | 8 | 10 | 12): Config {
  const base = settings("test");
  const port = base.port + offset;
  mkdirSync(resolve(".pg"), { recursive: true });
  return {
    ...base,
    port,
    origin: `http://${base.host}:${port}`,
    databasePort: port + 1,
    directory: mkdtempSync(resolve(".pg/teste-")),
  };
}

export async function startApi(
  db: Database,
  config: Config,
  extend: (app: FastifyInstance) => unknown = () => undefined,
) {
  const app = createServer(config.origin);
  registerHealth(app, db.pool);
  await registerApi(app, db.pool, config);
  await extend(app);
  await app.ready();
  return app;
}

export function account(config: Config, identifier: string) {
  const file = JSON.parse(readFileSync(join(config.directory, "contas.json"), "utf8")) as {
    accounts: Account[];
  };
  const found = file.accounts.find((entry) => entry.identifier === identifier);
  if (!found) throw new Error("Conta fictícia ausente.");
  return found;
}

export function secondFactor(config: Config, timestamp = Date.now()) {
  const secret = Secret.fromBase32(account(config, "gestao").totpSecret ?? "");
  return new TOTP({ secret }).generate({ timestamp });
}

// A gravação deixa de esperar o disco confirmar. Vale para as conexões novas, por isso a única aberta é descartada.
async function skipDiskWait({ pool }: Database) {
  const client = await pool.connect();
  await client.query("ALTER ROLE app SET synchronous_commit = off");
  client.release(true);
}

// Banco, API e as três pessoas. A senha custa caro de propósito: cada pessoa entra uma vez de verdade
// e "reset", chamado antes de cada teste, devolve as sessões ao início e esvazia as tabelas.
// "diskWait: false" é só para teste de volume que mede consulta e o pede por nome.
export async function openFarm(config: Config, { diskWait = true } = {}) {
  const db = await openDatabase(config);
  if (!diskWait) await skipDiskWait(db);
  const app = await startApi(db, config);
  const browser = () => new Browser(app, config);
  const opened = new Map<Person, { cookies: Map<string, string>; session: Session }>();
  await Promise.all(
    people.map(async (identifier) => {
      const source = browser();
      opened.set(identifier, { session: await source.signIn(identifier), cookies: source.cookies });
    }),
  );
  const { rows } = await db.pool.query("SELECT token_hash FROM sessions");
  const original: Buffer[] = rows.map((row) => row.token_hash);

  async function reopen() {
    await db.pool.query(
      `UPDATE sessions SET revoked_at = NULL, expires_at = now() + interval '15 minutes',
         second_factor = (SELECT role = 'manager' FROM users WHERE id = user_id)`,
    );
    await db.pool.query("UPDATE devices SET revoked_at = NULL");
  }

  return {
    db,
    app,
    browser,
    reopen,
    async reset(...tables: string[]) {
      const all = ["commands", "notes", "login_attempts", ...tables].join();
      await db.pool.query(`TRUNCATE ${all} CASCADE`);
      await db.pool.query("UPDATE users SET totp_counter = NULL");
      await db.pool.query("DELETE FROM sessions WHERE token_hash <> ALL ($1)", [original]);
      await reopen();
    },
    signedIn(identifier: Person) {
      const person = opened.get(identifier);
      if (!person) throw new Error("Pessoa sem sessão no teste.");
      const copy = browser();
      for (const [name, value] of person.cookies) copy.cookies.set(name, value);
      copy.csrf = person.session.csrf;
      return { browser: copy, session: person.session };
    },
    async close() {
      await app.close();
      await db.close();
      if (config.directory.includes("teste-")) {
        rmSync(config.directory, { recursive: true, force: true });
      }
    },
  };
}

// Um navegador guarda os cookies. Duas abas são dois pedidos do mesmo navegador.
export class Browser {
  readonly cookies = new Map<string, string>();
  csrf = "";

  constructor(
    private readonly app: FastifyInstance,
    private readonly config: Config,
  ) {}

  cookieHeader() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async send(method: "GET" | "POST" | "OPTIONS", url: string, { body, headers }: Send = {}) {
    const response = await this.app.inject({
      method,
      url,
      headers: {
        host: new URL(this.config.origin).host,
        cookie: this.cookieHeader(),
        ...(method === "POST" && { origin: this.config.origin, "x-csrf-token": this.csrf }),
        ...headers,
      },
      ...(body !== undefined && { payload: body as object }),
    });
    for (const { name, value, maxAge } of response.cookies) {
      if (maxAge === 0) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  async signIn(identifier: Person) {
    const response = await this.send("POST", "/api/session", {
      body: {
        identifier,
        password: account(this.config, identifier).password,
        ...(identifier === "gestao" && { secondFactor: secondFactor(this.config) }),
      },
    });
    if (response.statusCode !== 200) throw new Error(`Entrada recusada: ${response.statusCode}`);
    const session = response.json<Session>();
    this.csrf = session.csrf;
    return session;
  }

  // Gravação com chave de repetição.
  command(url: string, body: object, key: string = randomUUID()) {
    return this.send("POST", url, { body, headers: { "idempotency-key": key } });
  }

  addNote(text: unknown, key?: string, occurredAt = "2026-06-08T16:35:00-03:00") {
    return this.command("/api/notes", { text, occurredAt }, key);
  }

  search(body: object = {}) {
    return this.send("POST", "/api/notes/search", { body });
  }
}
