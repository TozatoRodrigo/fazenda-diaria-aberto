import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import {
  account,
  type Browser,
  isolatedConfig,
  openFarm,
  secondFactor,
  startApi,
} from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Session = components["schemas"]["Session"];

const config = isolatedConfig(12);
let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;

beforeAll(async () => {
  farm = await openFarm(config);
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset();
  await pool.query("UPDATE users SET language = NULL");
});

const choose = (who: Browser, language: unknown, headers?: Record<string, string>) =>
  who.send("POST", "/api/session/language", { body: { language }, ...(headers && { headers }) });
const current = async (who: Browser) =>
  (await who.send("GET", "/api/session")).json<Session>().language;
async function languages() {
  const { rows } = await pool.query("SELECT identifier, language FROM users ORDER BY 1");
  return Object.fromEntries(rows.map(({ identifier, language }) => [identifier, language]));
}

// Tudo o que está gravado, linha por linha, em todas as tabelas. O prazo da sessão fica fora, porque todo
// pedido aceito o renova, e a versão física da linha também conta: gravar o mesmo valor aparece.
async function everything() {
  const { rows: tables } = await pool.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
  );
  const found: Record<string, unknown[]> = {};
  for (const { name } of tables) {
    const physical = name === "sessions" ? "''" : "t.xmin::text";
    const { rows } = await pool.query(
      `SELECT to_jsonb(t) - 'expires_at' AS line, ${physical} AS written FROM ${name} t
       ORDER BY to_jsonb(t)::text`,
    );
    found[name] = rows;
  }
  return found;
}

// Prende a pessoa até os pedidos estarem todos à espera dela, na ordem dada, faz o que falta e solta.
async function whileHeld<T>(requests: (() => Promise<T>)[], before = "SELECT", person = "lia") {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT FROM users WHERE identifier = $1 FOR UPDATE", [person]);
    const sent: Promise<T>[] = [];
    // O banco corta em 3 s a consulta que espera, contados desde o primeiro pedido.
    const limit = performance.now() + 2000;
    for (const request of requests) {
      sent.push(request());
      await vi.waitFor(async () => {
        const waiting = await holder.query("SELECT FROM pg_locks WHERE NOT granted");
        expect(waiting.rowCount).toBe(sent.length);
      }, limit - performance.now());
    }
    await holder.query(before);
    await holder.query("COMMIT");
    return await Promise.all(sent);
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
}

test("F28-CA2 e CA3 • a sessão traz vazio até a escolha, e depois ela vale em outro aparelho", async () => {
  const { browser: lia } = farm.signedIn("lia");
  const entered = await farm.browser().signIn("lia");
  expect(entered).toHaveProperty("language", null);
  expect(await current(lia)).toBeNull();
  for (const language of ["en", "pt-BR", "es", "es"]) {
    const response = await choose(lia, language);
    expect([response.statusCode, response.json()]).toEqual([200, { language }]);
    expect(await current(lia)).toBe(language);
  }
  expect((await farm.browser().signIn("lia")).language).toBe("es");
  expect(await languages()).toEqual({ lia: "es", beto: null, gestao: null });
  expect(await current(farm.signedIn("beto").browser)).toBeNull();
});

test("F28-CA4 e SI8 • equipe e gestão mudam só o próprio idioma, e nada mais no banco", async () => {
  for (const [person, language] of [
    ["lia", "es"],
    ["gestao", "en"],
  ] as const) {
    const before = await everything();
    const { browser, session } = farm.signedIn(person);
    expect((await choose(browser, language)).statusCode).toBe(200);
    const after = await everything();
    const changed = (users: unknown[] | undefined) =>
      (users as { line: Record<string, unknown>; written: string }[]).map(({ line, written }) =>
        line.id === session.person.id ? { ...line, language } : { line, written },
      );
    expect(changed(after.users)).toEqual(changed(before.users));
    expect({ ...after, users: [] }).toEqual({ ...before, users: [] });
  }
  expect(await languages()).toEqual({ lia: "es", beto: null, gestao: "en" });
});

test("F28-CA4 e SI9 • cada recusa deixa todas as contas como estavam", async () => {
  const { browser: lia } = farm.signedIn("lia");
  const { session: other } = farm.signedIn("beto");
  const body = (value: unknown) => () => lia.send("POST", "/api/session/language", { body: value });
  const dated = async (change: string) => {
    await pool.query(`UPDATE sessions SET ${change}`);
    return choose(lia, "en");
  };
  const refusals: [string, number, () => ReturnType<Browser["send"]>][] = [
    ["sem sessão", 401, () => choose(farm.browser(), "en")],
    ["sessão vencida", 401, () => dated("expires_at = now() - interval '1 second'")],
    ["sessão revogada", 401, () => dated("revoked_at = now()")],
    ["CSRF vazio", 403, () => choose(lia, "en", { "x-csrf-token": "" })],
    ["CSRF errado", 403, () => choose(lia, "en", { "x-csrf-token": "x" })],
    ["CSRF de outra sessão", 403, () => choose(lia, "en", { "x-csrf-token": other.csrf })],
    ["origem de fora", 403, () => choose(lia, "en", { origin: "http://127.0.0.1:4119" })],
    ["origem nula", 403, () => choose(lia, "en", { origin: "null" })],
    ...["fr", "EN", "pt", "pt-br", " en", "", null, 1, true, ["en"], {}, "e".repeat(60_000)].map(
      (value): [string, number, () => ReturnType<Browser["send"]>] => [
        `idioma ${JSON.stringify(value).slice(0, 20)}`,
        400,
        () => choose(lia, value),
      ],
    ),
    ["sem idioma", 400, body({})],
    ["corpo em lista", 400, body([])],
    ["corpo ausente", 400, body(undefined)],
    ["id a mais", 400, body({ language: "en", id: other.person.id })],
    ["pessoa a mais", 400, body({ language: "en", person: other.person })],
    ["função a mais", 400, body({ language: "en", role: "manager" })],
  ];
  await choose(lia, "es");
  const codes = { 400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN" };
  for (const [name, status, send] of refusals) {
    const before = await everything();
    const response = await send();
    expect([name, response.statusCode, response.json()]).toEqual([
      name,
      status,
      { code: codes[status as keyof typeof codes] },
    ]);
    await farm.reopen();
    expect((await everything()).users, name).toEqual(before.users);
  }
  expect(await languages()).toEqual({ lia: "es", beto: null, gestao: null });
});

test("F28-SI9 • acesso tirado entre a conferência e a gravação não grava", async () => {
  const { browser: lia } = farm.signedIn("lia");
  const before = await everything();
  const [response] = await whileHeld(
    [() => choose(lia, "en")],
    "UPDATE sessions SET revoked_at = now()",
  );
  expect([response?.statusCode, response?.json()]).toEqual([401, { code: "UNAUTHENTICATED" }]);
  expect((await everything()).users).toEqual(before.users);
});

test("F28-SI10 • 20 pares de trocas ao mesmo tempo, em dois aparelhos, sem nenhuma cair", async () => {
  const { browser: phone } = farm.signedIn("lia");
  const computer = farm.browser();
  await computer.signIn("lia");
  for (let pair = 0; pair < 20; pair++) {
    const sent = pair % 2 ? (["en", "es"] as const) : (["es", "pt-BR"] as const);
    const responses = await whileHeld([
      () => choose(phone, sent[0]),
      () => choose(computer, sent[1]),
    ]);
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    expect(sent).toContain((await languages()).lia);
  }
});

// A entrada, com a senha já conferida, para antes de abrir a transação que grava a sessão.
async function readyToEnter(who: Browser, person: "lia" | "gestao") {
  const connect = pool.connect.bind(pool) as () => ReturnType<typeof pool.connect>;
  let arrive = () => {};
  let proceed = () => {};
  const ready = new Promise<void>((done) => {
    arrive = done;
  });
  const opened = new Promise<void>((done) => {
    proceed = done;
  });
  let transactions = 0;
  const gate = vi.spyOn(pool, "connect").mockImplementation((async (...callback: []) => {
    // Com retorno de chamada é consulta avulsa. A primeira transação reserva a tentativa.
    if (!callback.length && ++transactions === 2) {
      arrive();
      await opened;
    }
    return connect(...callback);
  }) as typeof connect);
  const { password } = account(config, person);
  const response = who.send("POST", "/api/session", {
    body: {
      identifier: person,
      password,
      ...(person === "gestao" && { secondFactor: secondFactor(config) }),
    },
  });
  await ready;
  gate.mockRestore();
  return () => {
    proceed();
    return response;
  };
}

test.each(["gestao", "lia"] as const)(
  "F28-B3 • %s entra de novo no mesmo navegador durante outra gravação: nenhuma das duas cai",
  async (person) => {
    const writes = {
      idioma: [200, (who: Browser) => choose(who, "en")],
      nota: [201, (who: Browser) => who.addNote("Sal no cocho")],
    } as const;
    const seen: unknown[] = [];
    const expected: unknown[] = [];
    for (const [name, [done, write]] of Object.entries(writes)) {
      for (const first of ["gravação", "entrada"]) {
        await farm.reset();
        const { browser } = farm.signedIn(person);
        const requests = [await readyToEnter(browser, person), () => write(browser)];
        if (first === "gravação") requests.reverse();
        const responses = await whileHeld(requests, undefined, person);
        seen.push([name, first, ...responses.map(({ statusCode }) => statusCode)]);
        // Depois da entrada, a sessão anterior já não vale.
        expected.push([name, first, ...(first === "gravação" ? [done, 200] : [200, 401])]);
      }
    }
    expect(seen).toEqual(expected);
  },
);

test("F28-SI12 • senha errada responde igual para conta com idioma e conta que não existe", async () => {
  await choose(farm.signedIn("lia").browser, "es");
  const enter = async (identifier: string) => {
    const response = await farm.browser().send("POST", "/api/session", {
      body: { identifier, password: "errada" },
      headers: { "accept-language": "es" },
    });
    const { date: _, ...headers } = response.headers;
    return { status: response.statusCode, body: response.body, headers };
  };
  const refused = await enter("lia");
  expect(refused).toMatchObject({ status: 401, body: '{"code":"UNAUTHENTICATED"}' });
  expect(await enter("ninguem")).toEqual(refused);
  // O idioma do navegador também não entra na conta de ninguém.
  const beto = await farm.browser().send("POST", "/api/session", {
    body: { identifier: "beto", password: account(config, "beto").password },
    headers: { "accept-language": "es" },
  });
  expect(beto.json<Session>().language).toBeNull();
});

test("F28 029 • o banco só aceita os três, e a migração não muda mais nada numa base com dados", async () => {
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  const structure = async () => {
    const { rows } = await pool.query(
      `SELECT 'coluna' AS kind, attrelid::regclass::text AS place, attname::text AS name,
         concat_ws(' ', format_type(atttypid, atttypmod), attnotnull, attacl::text,
           (SELECT pg_get_expr(adbin, adrelid) FROM pg_attrdef
            WHERE adrelid = attrelid AND adnum = attnum)) AS detail
       FROM pg_attribute JOIN pg_class c ON c.oid = attrelid
       WHERE relnamespace = 'public'::regnamespace AND attnum > 0 AND NOT attisdropped
       UNION ALL SELECT 'regra', conrelid::regclass::text, conname::text, pg_get_constraintdef(oid)
       FROM pg_constraint WHERE connamespace = 'public'::regnamespace
       UNION ALL SELECT 'gatilho', tgrelid::regclass::text, tgname::text, pg_get_triggerdef(oid)
       FROM pg_trigger WHERE NOT tgisinternal
       UNION ALL SELECT 'função', '', proname::text, md5(prosrc)
       FROM pg_proc WHERE pronamespace = 'public'::regnamespace
       UNION ALL SELECT 'direito', '', relname::text, relacl::text
       FROM pg_class WHERE relnamespace = 'public'::regnamespace
       ORDER BY 1, 2, 3, 4`,
    );
    return rows as { kind: string; place: string; name: string; detail: string }[];
  };
  await farm.signedIn("lia").browser.addNote("Sal no cocho");
  await run("down");
  const [before, shape] = [await everything(), await structure()];
  expect(shape).not.toContainEqual(expect.objectContaining({ place: "users", name: "language" }));
  await run("up");
  const [after, grown] = [await everything(), await structure()];
  const added = grown.filter(
    (line) =>
      !shape.some(
        (old) =>
          old.detail === line.detail &&
          old.kind === line.kind &&
          old.place === line.place &&
          old.name === line.name,
      ),
  );
  expect(added.map(({ kind, place, name }) => [kind, place, name])).toEqual([
    ["coluna", "users", "language"],
    ["regra", "users", "users_language_check"],
  ]);
  expect(grown).toHaveLength(shape.length + 2);
  expect(after.users).toEqual(
    before.users?.map((row) => {
      const { line, written } = row as { line: object; written: string };
      return { line: { ...line, language: null }, written };
    }),
  );
  const rest = { users: [], schema_migrations: [] };
  expect({ ...after, ...rest }).toEqual({ ...before, ...rest });
  expect(after.schema_migrations).toHaveLength((before.schema_migrations?.length ?? 0) + 1);

  for (const language of ["pt-BR", "en", "es", null]) {
    await pool.query("UPDATE users SET language = $1", [language]);
  }
  for (const language of ["fr", "EN", "pt", "", " es"]) {
    await expect(pool.query("UPDATE users SET language = $1", [language])).rejects.toMatchObject({
      code: "23514",
    });
  }
  // A API sobe de novo sobre a base já migrada, e a escolha fica.
  await choose(farm.signedIn("lia").browser, "es");
  await (await startApi(farm.db, config)).close();
  expect((await languages()).lia).toBe("es");
});
