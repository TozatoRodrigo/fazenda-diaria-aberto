import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { settings } from "../infra/settings.js";
import { account, type Browser, openFarm, secondFactor } from "./client.test.support.js";
import { isUnavailable, transaction } from "./database.js";

type Note = components["schemas"]["Note"];
type NotePage = components["schemas"]["NotePage"];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const gate = "A porteira do pasto 3 não está fechando direito.";

describe("com o banco ativo", () => {
  const config = settings("test");
  let farm: Awaited<ReturnType<typeof openFarm>>;
  let db: typeof farm.db;
  let app: typeof farm.app;
  let browser: typeof farm.browser;
  let signedIn: typeof farm.signedIn;
  let reopen: typeof farm.reopen;
  const count = async (table: "notes" | "commands" | "sessions") => {
    const { rows } = await db.pool.query(`SELECT count(*)::int AS total FROM ${table}`);
    return rows[0]?.total as number;
  };

  beforeAll(async () => {
    farm = await openFarm(config);
    ({ db, app, browser, signedIn, reopen } = farm);
  });
  afterAll(() => farm?.close());
  beforeEach(() => farm.reset());

  test("CA7 e CA9 • abre a sessão individual com cookies protegidos", async () => {
    const lia = browser();
    const response = await lia.send("POST", "/api/session", {
      body: { identifier: "lia", password: account(config, "lia").password },
    });
    expect(response.statusCode).toBe(200);
    const session = response.json<components["schemas"]["Session"]>();
    expect(session).toEqual({
      person: { id: expect.stringMatching(uuid), alias: "Lia" },
      role: "field",
      deviceId: expect.stringMatching(uuid),
      expiresAt: expect.stringMatching(instant),
      csrf: expect.stringMatching(/^\S{32,256}$/),
      queueKey: expect.stringMatching(/^[\w-]{43}$/),
      timeZone: "America/Sao_Paulo",
      language: null,
    });
    const minutes = (Date.parse(session.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14.9);
    expect(minutes).toBeLessThan(15.1);
    const cookies = [response.headers["set-cookie"]].flat();
    expect(cookies).toHaveLength(2);
    for (const name of ["farm_session", "farm_device"]) {
      const cookie = cookies.find((value) => value?.startsWith(`${name}=`));
      for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) {
        expect(cookie?.split("; ")).toContain(flag);
      }
    }
    const current = await lia.send("GET", "/api/session");
    expect(current.json()).toMatchObject({ person: session.person, csrf: session.csrf });
    const stored = await db.pool.query("SELECT string_agg(s::text, ' ') AS row FROM sessions s");
    expect(stored.rows[0]?.row).not.toContain(lia.cookies.get("farm_session"));
    expect(statSync(join(config.directory, "contas.json")).mode & 0o777).toBe(0o600);
  });

  test("CA7 • gestão exige o segundo fator e cada código vale uma vez", async () => {
    const { password } = account(config, "gestao");
    const enter = (body: object) =>
      browser().send("POST", "/api/session", { body: { identifier: "gestao", password, ...body } });
    const before = await count("sessions");
    const code = secondFactor(config);
    const refusals = await Promise.all([
      enter({}),
      enter({ secondFactor: secondFactor(config, Date.now() - 300_000) }),
      enter({ secondFactor: "abc" }),
      enter({ password: "errada", secondFactor: code }),
    ]);
    for (const refused of refusals) {
      expect(refused.statusCode).toBe(401);
      expect(refused.json()).toEqual({ code: "UNAUTHENTICATED" });
      expect(refused.headers["set-cookie"]).toBeUndefined();
    }
    expect(await count("sessions")).toBe(before);
    await db.pool.query("TRUNCATE login_attempts");
    const both = await Promise.all([enter({ secondFactor: code }), enter({ secondFactor: code })]);
    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 401]);
    expect((await enter({ secondFactor: code })).statusCode).toBe(401);
    expect(await count("sessions")).toBe(before + 1);

    const { browser: manager, session } = signedIn("gestao");
    expect(session.role).toBe("manager");
    expect((await manager.send("GET", "/api/session")).statusCode).toBe(200);
    await db.pool.query("UPDATE sessions SET second_factor = false");
    expect((await manager.send("GET", "/api/session")).statusCode).toBe(401);
  });

  test("CA10 • limita a sexta tentativa, inclusive simultânea, sem revelar se a conta existe", async () => {
    const enter = (identifier: string, password: string, extra = {}) =>
      browser().send("POST", "/api/session", { body: { identifier, password, ...extra } });
    const before = await count("sessions");
    const { password } = account(config, "lia");
    const manager = account(config, "gestao").password;
    const wrong = (size: number, attempt: () => ReturnType<typeof enter>) =>
      Promise.all(Array.from({ length: size }, attempt));
    // Cada grupo cabe nas 18 vagas de conferência. O excesso é assunto do CA15.
    const lia = await wrong(12, () => enter("lia", "errada"));
    const [nobody, second] = await Promise.all([
      wrong(12, () => enter("ninguem", "errada")),
      wrong(5, () => enter("gestao", manager, { secondFactor: "x" })),
    ]);
    for (const attempts of [lia, nobody]) {
      const bodies = attempts.map((response) => `${response.statusCode} ${response.body}`).sort();
      expect(bodies).toEqual([
        ...Array<string>(5).fill('401 {"code":"UNAUTHENTICATED"}'),
        ...Array<string>(7).fill('429 {"code":"RATE_LIMITED"}'),
      ]);
    }
    expect(second.map((response) => response.statusCode)).toEqual(Array(5).fill(401));
    for (const limited of [
      await enter("lia", password),
      await enter(" LIA ", password),
      await enter("gestao", manager, { secondFactor: secondFactor(config) }),
    ]) {
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({ code: "RATE_LIMITED" });
    }
    expect(await count("sessions")).toBe(before);
    const stored = await db.pool.query(
      "SELECT string_agg(a::text, ' ') AS row FROM login_attempts a",
    );
    expect(stored.rows[0]?.row).not.toMatch(/lia|ninguem|gestao/i);

    // Outra conta continua entrando. Vencida a janela, a conta limitada volta e a contagem recomeça.
    expect((await enter("beto", account(config, "beto").password)).statusCode).toBe(200);
    await db.pool.query(
      "UPDATE login_attempts SET started_at = started_at - interval '15 minutes'",
    );
    expect((await enter("lia", password)).statusCode).toBe(200);
    expect((await db.pool.query("SELECT 1 FROM login_attempts")).rowCount).toBe(0);
  }, 60_000);

  test("CA10 • recusa função escolhida pelo cliente e texto inválido na entrada", async () => {
    const { password } = account(config, "lia");
    const before = await count("sessions");
    for (const body of [
      { identifier: "lia", password, role: "manager" },
      { identifier: "lia\0", password },
      { identifier: "lia", password: "\ud800" },
      { identifier: "  ", password },
      { identifier: "lia" },
      { identifier: 1, password },
      [],
    ]) {
      const refused = await browser().send("POST", "/api/session", { body });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ code: "INVALID_INPUT" });
    }
    expect(await count("sessions")).toBe(before);
  });

  test("CA9 • outra origem ou CSRF inválido não grava nem renova a sessão", async () => {
    const { browser: lia } = signedIn("lia");
    const { session: other } = signedIn("beto");
    const body = { text: gate, occurredAt: "2026-06-08T16:35:00-03:00" };
    const key = { "idempotency-key": randomUUID() };
    for (const origin of ["null", "http://127.0.0.1:4119"]) {
      for (const method of ["OPTIONS", "POST"] as const) {
        const refused = await lia.send(method, "/api/notes", {
          headers: { ...key, origin },
          ...(method === "POST" && { body }),
        });
        expect(refused.statusCode).toBe(403);
        expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
      }
    }
    await db.pool.query("UPDATE sessions SET expires_at = now() + interval '1 minute'");
    const before = await db.pool.query(
      "SELECT token_hash, expires_at FROM sessions ORDER BY token_hash",
    );
    for (const csrf of ["", other.csrf, "x"]) {
      for (const url of ["/api/notes", "/api/notes/search", "/api/session/logout"]) {
        const refused = await lia.send("POST", url, {
          headers: { ...key, "x-csrf-token": csrf },
          ...(url !== "/api/session/logout" && { body: url === "/api/notes" ? body : {} }),
        });
        expect(refused.statusCode).toBe(403);
        expect(refused.json()).toEqual({ code: "FORBIDDEN" });
      }
    }
    const after = await db.pool.query(
      "SELECT token_hash, expires_at FROM sessions ORDER BY token_hash",
    );
    expect(after.rows).toEqual(before.rows);
    expect(await count("notes")).toBe(0);
    expect((await lia.send("GET", "/api/session")).statusCode).toBe(200);
  });

  test("CA3, CA4 e CA12 • guarda o texto literal com autoria e chegada do servidor", async () => {
    const { browser: lia, session } = signedIn("lia");
    const limit = `${"a".repeat(7997)}\ná🐄`;
    expect([...limit]).toHaveLength(8000);
    const texts = [gate, "D'água <b>R$ 80</b>", "  duas\r\n\tlinhas  ", "a\u0301 ≠ á", limit];
    for (const text of texts) {
      const created = await lia.addNote(text);
      expect(created.statusCode).toBe(201);
      const receipt = created.json<components["schemas"]["Receipt"]>();
      expect(receipt).toEqual({
        id: expect.stringMatching(uuid),
        version: 1,
        receivedAt: expect.stringMatching(instant),
      });
      expect(Math.abs(Date.parse(receipt.receivedAt) - Date.now())).toBeLessThan(5000);
      const read = await lia.send("GET", `/api/notes/${receipt.id}`);
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({
        ...receipt,
        author: session.person,
        occurredAt: "2026-06-08T19:35:00.000Z",
        text,
      });
    }
    const page = (await lia.search()).json<NotePage>();
    expect(page.total).toBe(texts.length);
    expect(page.items.map((note) => note.text).sort()).toEqual([...texts].sort());
  });

  test("CA4 e CA12 • recusa texto, campo ou instante inválido com 0 notas", async () => {
    const { browser: lia } = signedIn("lia");
    const occurredAt = "2026-06-08T16:35:00-03:00";
    const bodies: unknown[] = [
      { text: "a".repeat(8001), occurredAt },
      { text: " \n\t ", occurredAt },
      { text: "", occurredAt },
      { text: "a\0b", occurredAt },
      { text: "a\ud83d", occurredAt },
      { text: "\udc04a", occurredAt },
      { text: 80, occurredAt },
      { text: gate },
      { occurredAt },
      { text: gate, occurredAt, author: "beto" },
      { text: gate, occurredAt, receivedAt: occurredAt },
      { text: gate, occurredAt, title: "Porteira" },
      null,
      ...[
        "2026-06-08T16:35:00",
        "2026-06-08 16:35:00-03:00",
        "2026-06-08T16:35:00-03",
        "2026-02-30T16:35:00-03:00",
        "2026-06-08T23:59:60Z",
        "2026-06-08T24:00:00Z",
        "2026-06-08",
        "0000-06-08T16:35:00Z",
        "9999-12-31T23:59:59-03:00",
        "ontem",
        1,
      ].map((value) => ({ text: gate, occurredAt: value })),
    ];
    for (const body of bodies) {
      const refused = await lia.send("POST", "/api/notes", {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      });
      expect([JSON.stringify(body).slice(0, 90), refused.statusCode]).toEqual([
        JSON.stringify(body).slice(0, 90),
        400,
      ]);
      expect(refused.json()).toEqual({ code: "INVALID_INPUT" });
    }
    for (const key of ["", "x", "123e4567-e89b-12d3-a456-426614174000"]) {
      const refused = await lia.addNote(gate, key);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ code: "INVALID_KEY" });
    }
    const missing = await lia.send("POST", "/api/notes", { body: { text: gate, occurredAt } });
    expect(missing.json()).toEqual({ code: "INVALID_KEY" });
    expect(await count("notes")).toBe(0);
    expect(await count("commands")).toBe(0);
    for (const edge of ["0001-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z"]) {
      const { id } = (await lia.addNote(gate, randomUUID(), edge)).json<{ id: string }>();
      const read = (await lia.send("GET", `/api/notes/${id}`)).json<Note>();
      expect(Date.parse(read.occurredAt)).toBe(Date.parse(edge));
    }
  });

  test("CA13 • limita corpo e formato, e só registra pedido e estado", async () => {
    const { browser: lia } = signedIn("lia");
    const key = { "idempotency-key": randomUUID() };
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const failure = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const base = JSON.stringify({ text: "", occurredAt: "2026-06-08T16:35:00-03:00" });
      const large = await lia.send("POST", "/api/notes", {
        body: base.replace('""', `"${"a".repeat(65_537 - base.length)}"`),
        headers: { ...key, "content-type": "application/json" },
      });
      expect(large.statusCode).toBe(413);
      expect(large.json()).toEqual({ code: "PAYLOAD_TOO_LARGE" });
      const form = await lia.send("POST", "/api/notes", {
        body: '--x\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\n\r\na\r\n--x--',
        headers: { ...key, "content-type": "multipart/form-data; boundary=x" },
      });
      expect(form.statusCode).toBe(415);
      expect(form.json()).toEqual({ code: "UNSUPPORTED_MEDIA_TYPE" });
      expect(await count("notes")).toBe(0);
      const created = await lia.addNote(gate);
      const missing = await lia.send("GET", `/api/notes/${randomUUID()}`);
      for (const response of [large, form, created, missing]) {
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.headers["x-content-type-options"]).toBe("nosniff");
      }
      await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(4));
      for (const [line] of info.mock.calls) {
        expect(JSON.parse(line)).toEqual({
          requestId: expect.any(String),
          status: expect.any(Number),
        });
      }
      expect(failure).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
      failure.mockRestore();
    }
  });

  test("CA6 • mesma chave repete o recibo, conteúdo alterado dá conflito", async () => {
    const { browser: lia } = signedIn("lia");
    const { browser: beto } = signedIn("beto");
    const key = randomUUID();
    const together = await Promise.all(Array.from({ length: 8 }, () => lia.addNote(gate, key)));
    expect(together.map((response) => response.statusCode).sort()).toEqual([
      ...Array<number>(7).fill(200),
      201,
    ]);
    const receipt = together[0]?.json();
    for (const response of together) expect(response.json()).toEqual(receipt);
    const sameInstant = await lia.addNote(gate, key.toUpperCase(), "2026-06-08T19:35:00Z");
    expect(sameInstant.statusCode).toBe(200);
    expect(sameInstant.json()).toEqual(receipt);
    for (const changed of [
      await lia.addNote(`${gate} `, key),
      await lia.addNote(gate, key, "2026-06-08T16:36:00-03:00"),
    ]) {
      expect(changed.statusCode).toBe(409);
      expect(changed.json()).toEqual({ code: "KEY_CONFLICT" });
    }
    expect([await count("notes"), await count("commands")]).toEqual([1, 1]);
    const another = await beto.addNote(gate, key);
    expect(another.statusCode).toBe(201);
    expect(another.json<{ id: string }>().id).not.toBe(receipt.id);
    expect([await count("notes"), await count("commands")]).toEqual([2, 2]);
  });

  test("CA7 • equipe só alcança as próprias notas e gestão lê todas", async () => {
    const { browser: lia, session } = signedIn("lia");
    const { browser: beto } = signedIn("beto");
    const { browser: manager } = signedIn("gestao");
    const { id } = (await lia.addNote(gate)).json<{ id: string }>();
    await beto.addNote("Cerca do pasto 1");
    await manager.addNote("Ligar para o vizinho");
    const hidden = await beto.send("GET", `/api/notes/${id}`);
    const missing = await beto.send("GET", `/api/notes/${randomUUID()}`);
    const malformed = await beto.send("GET", "/api/notes/1");
    for (const response of [hidden, missing, malformed]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: "NOT_FOUND" });
    }
    expect((await beto.search()).json()).toMatchObject({
      total: 1,
      nextCursor: null,
      items: [{ text: "Cerca do pasto 1", author: { alias: "Beto" } }],
    });
    expect((await manager.search()).json<NotePage>().total).toBe(3);
    const read = await manager.send("GET", `/api/notes/${id}`);
    expect(read.json<Note>()).toMatchObject({ text: gate, author: session.person });
  });

  test("CA7 e CA11 • saída, revogação e inatividade fecham todas as abas", async () => {
    const endings: Record<string, (lia: Browser) => Promise<unknown>> = {
      saída: (lia) =>
        lia.send("POST", "/api/session/logout").then((response) => {
          expect(response.statusCode).toBe(200);
          expect(response.json()).toEqual({ signedOut: true });
        }),
      inatividade: () =>
        db.pool.query("UPDATE sessions SET expires_at = expires_at - interval '15 minutes'"),
      "revogação da sessão": () => db.pool.query("UPDATE sessions SET revoked_at = now()"),
      "revogação do aparelho": () => db.pool.query("UPDATE devices SET revoked_at = now()"),
    };
    for (const [name, end] of Object.entries(endings)) {
      await reopen();
      const { browser: lia } = signedIn("lia");
      const { id } = (await lia.addNote(gate)).json<{ id: string }>();
      const cookies = new Map(lia.cookies);
      const notes = await count("notes");
      await end(lia);
      for (const [cookie, value] of cookies) lia.cookies.set(cookie, value);
      for (const response of [
        await lia.send("GET", "/api/session"),
        await lia.send("GET", `/api/notes/${id}`),
        await lia.search(),
        await lia.addNote(gate),
        await lia.send("POST", "/api/session/logout"),
      ]) {
        expect([name, response.statusCode]).toEqual([name, 401]);
        expect(response.json()).toEqual({ code: "UNAUTHENTICATED" });
      }
      expect(await count("notes")).toBe(notes);
    }
  });

  test("CA11 • pedido aceito renova 15 minutos e a troca de conta não herda notas", async () => {
    const { browser: shared, session } = signedIn("lia");
    const { id } = (await shared.addNote(gate)).json<{ id: string }>();
    const liaCookies = shared.cookieHeader();
    for (const accepted of [
      () => shared.send("GET", "/api/session"),
      () => shared.search(),
      () => shared.addNote("Sal no cocho"),
    ]) {
      await db.pool.query("UPDATE sessions SET expires_at = now() + interval '1 minute'");
      await accepted();
      const { rows } = await db.pool.query(
        "SELECT 1 FROM sessions WHERE expires_at > now() + interval '14 minutes'",
      );
      expect(rows).toHaveLength(1);
    }
    const entered = await shared.signIn("beto");
    expect(entered.deviceId).toBe(session.deviceId);
    expect((await shared.send("GET", `/api/notes/${id}`)).statusCode).toBe(404);
    expect((await shared.search()).json()).toEqual({ items: [], nextCursor: null, total: 0 });
    const late = await shared.send("POST", "/api/notes/search", {
      body: {},
      headers: { "x-csrf-token": session.csrf },
    });
    expect(late.statusCode).toBe(403);
    const replaced = await shared.send("GET", "/api/session", { headers: { cookie: liaCookies } });
    expect(replaced.statusCode).toBe(401);
  });

  test("aparelho não dá acesso e só vale se o servidor criou", async () => {
    const { browser: lia, session } = signedIn("lia");
    const device = { cookie: `farm_device=${lia.cookies.get("farm_device")}` };
    expect((await lia.send("GET", "/api/session", { headers: device })).statusCode).toBe(401);
    const forgeries = [randomUUID(), "x", "'; DROP TABLE notes; --"].map(async (forged) => {
      const cookie = `farm_session=${lia.cookies.get("farm_session")}; farm_device=${encodeURIComponent(forged)}`;
      const refused = await lia.send("GET", "/api/session", { headers: { cookie } });
      expect(refused.statusCode).toBe(401);
      const visitor = browser();
      visitor.cookies.set("farm_device", encodeURIComponent(forged));
      expect((await visitor.signIn("beto")).deviceId).not.toBe(forged);
    });
    await Promise.all(forgeries);
    await lia.send("POST", "/api/session/logout");
    expect(lia.cookies.has("farm_session")).toBe(false);
    expect((await lia.signIn("lia")).deviceId).toBe(session.deviceId);
  });

  test("sem sessão, toda rota privada devolve 401 antes de ler o corpo", async () => {
    const visitor = browser();
    for (const [method, url] of [
      ["GET", "/api/session"],
      ["POST", "/api/session/logout"],
      ["POST", "/api/notes"],
      ["POST", "/api/notes/search"],
      ["GET", `/api/notes/${randomUUID()}`],
    ] as const) {
      const refused = await visitor.send(method, url, {
        headers: { "content-type": "application/json" },
        ...(method === "POST" && { body: "{" }),
      });
      expect([url, refused.statusCode]).toEqual([url, 401]);
      expect(refused.json()).toEqual({ code: "UNAUTHENTICATED" });
    }
  });

  test("F01-CA10 • sessão revogada durante um envio lento impede a gravação", async () => {
    const { browser: lia } = signedIn("lia");
    await db.pool.query("UPDATE sessions SET expires_at = now() + interval '1 minute'");
    await app.listen({ host: config.host, port: config.port });
    const body = JSON.stringify({ text: gate, occurredAt: "2026-06-08T16:35:00-03:00" });
    const sending = httpRequest(`${config.origin}/api/notes`, {
      method: "POST",
      headers: {
        cookie: lia.cookieHeader(),
        origin: config.origin,
        "x-csrf-token": lia.csrf,
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      },
    });
    const answered = once(sending, "response");
    sending.write(body.slice(0, 10));
    await vi.waitFor(async () => {
      const { rows } = await db.pool.query(
        "SELECT 1 FROM sessions WHERE expires_at > now() + interval '14 minutes'",
      );
      expect(rows).toHaveLength(1);
    });
    await db.pool.query("UPDATE sessions SET revoked_at = now()");
    sending.end(body.slice(10));
    const [response] = await answered;
    expect(response.statusCode).toBe(401);
    expect(await json(response)).toEqual({ code: "UNAUTHENTICATED" });
    expect([await count("notes"), await count("commands")]).toEqual([0, 0]);
  });

  test("Diário pagina do mais recente ao mais antigo sem repetir nem pular", async () => {
    const { browser: lia } = signedIn("lia");
    const { browser: beto } = signedIn("beto");
    const instants = ["2026-06-08T10:00:00.001Z", "2026-06-08T10:00:00.002Z"];
    for (let index = 0; index < 23; index++) {
      await lia.addNote(`Nota ${index}`, randomUUID(), instants[index % 2]);
    }
    const all = (await lia.search({ limit: 50 })).json<NotePage>();
    expect(all).toMatchObject({ total: 23, nextCursor: null });
    const order = all.items.map((note) => `${note.occurredAt} ${note.id}`);
    expect(order).toEqual([...order].sort().reverse());
    const first = (await lia.search()).json<NotePage>();
    expect(first.items).toHaveLength(20);
    await lia.addNote("Chegou no meio", randomUUID(), "2026-06-09T10:00:00Z");
    const second = (await lia.search({ cursor: first.nextCursor })).json<NotePage>();
    expect(second).toMatchObject({ total: 24, nextCursor: null });
    expect([...first.items, ...second.items]).toEqual(all.items);
    const [payload, signature] = String(first.nextCursor).split(".");
    for (const [reader, body] of [
      [beto, { cursor: first.nextCursor }],
      [lia, { cursor: `${payload}x.${signature}` }],
      [lia, { cursor: "x" }],
      [lia, { cursor: "" }],
      [lia, { limit: 0 }],
      [lia, { limit: 51 }],
      [lia, { limit: "20" }],
      [lia, { word: "x".repeat(101) }],
      [lia, { day: "2026-02-30" }],
    ] as const) {
      const refused = await reader.search(body);
      expect([body, refused.statusCode]).toEqual([body, 400]);
      expect(refused.json()).toEqual({ code: "INVALID_INPUT" });
    }
  });

  test("conexão interrompida no meio desfaz tudo e não derruba o processo", async () => {
    const { session } = signedIn("lia");
    const broken = transaction(db.pool, async (client) => {
      await client.query(
        "INSERT INTO notes (id, author_id, occurred_at, text) VALUES ($1, $2, now(), 'x')",
        [randomUUID(), session.person.id],
      );
      const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
      await db.pool.query("SELECT pg_terminate_backend($1)", [rows[0]?.pid]);
      await new Promise((done) => setTimeout(done, 100));
      await client.query("SELECT 1");
    });
    await expect(broken).rejects.toSatisfy(isUnavailable);
    expect(await count("notes")).toBe(0);
    await expect(
      transaction(db.pool, async () => {
        throw new Error("motivo original");
      }),
    ).rejects.toThrow("motivo original");
    expect(db.pool.idleCount).toBe(db.pool.totalCount);
  });
});
